-- =====================================================================================
-- CK Motors POS — 5/5 Limited administrators
-- REVIEW ONLY. Do not apply to production without review and a staging test.
-- Apply AFTER files 1–4.
--
-- Until now every active admin had every POS permission. This file lets a FULL admin mark
-- another admin as "limited". A limited admin gets only the POS permissions ticked for them,
-- exactly like a staff member.
--
-- Additive only: creates one new table and one new function, and replaces four POS functions
-- created in file 1 (pos_is_admin, pos_has_permission, pos_my_permissions,
-- pos_set_user_permissions) with the same signatures. It does NOT alter, drop or truncate any
-- website table, policy, trigger or function.
--
-- Safety rules enforced by the database:
--   * Only a full admin can limit or unlimit an admin, or change a limited admin's permissions.
--   * Nobody can limit their own account, so the admin doing it always stays a full admin.
--   * Changes are serialised with a lock and re-checked, so two admins cannot limit each other
--     at the same moment and leave the business with no full admin.
--   * Every change is written to audit_logs.
--
-- What this does NOT restrict (website rules are unchanged):
--   A limited admin still has role = 'admin' in profiles. Website RLS that checks for an admin
--   (customers, bookings, job cards, inventory, audit logs, the website admin panel and
--   /api/admin/users) still treats them as an admin. The POS hides the screens they have no
--   permission for, and every pos_* money / stock function refuses them, but on the website
--   they keep full admin access. Use the "staff" role if someone must not have website admin access.
-- =====================================================================================

create table if not exists public.pos_admin_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  limited_by uuid references auth.users(id) on delete set null,
  limited_at timestamptz not null default now()
);

alter table public.pos_admin_limits enable row level security;
revoke all on public.pos_admin_limits from anon, authenticated;
grant select on public.pos_admin_limits to authenticated;

-- Full admin = active admin who is not limited.
create or replace function public.pos_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin' and p.status = 'active'
      and not exists (select 1 from public.pos_admin_limits l where l.user_id = p.id)
  );
$$;

drop policy if exists "POS admin limits readable by self and full admins" on public.pos_admin_limits;
create policy "POS admin limits readable by self and full admins"
  on public.pos_admin_limits for select to authenticated
  using (user_id = auth.uid() or public.pos_is_admin());

-- Full admin: everything. Active staff, or an active limited admin: only granted permissions.
create or replace function public.pos_has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.pos_is_admin()
    or exists (
      select 1
      from public.profiles p
      join public.pos_user_permissions up on up.user_id = p.id
      where p.id = auth.uid()
        and p.status = 'active'
        and (p.role = 'staff'
             or (p.role = 'admin' and exists (select 1 from public.pos_admin_limits l where l.user_id = p.id)))
        and up.permission = p_permission
    );
$$;

create or replace function public.pos_my_permissions()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.pos_is_admin() then array[
      'view_dashboard', 'create_sales', 'apply_discounts', 'change_prices', 'custom_lines',
      'record_payments', 'void_sales', 'open_register', 'close_register', 'cash_movements',
      'view_expenses', 'create_expenses', 'manage_finance', 'view_financials',
      'manage_inventory', 'adjust_stock', 'manage_suppliers', 'manage_purchases',
      'manage_workshop', 'manage_quotations', 'view_reports', 'manage_users',
      'manage_settings', 'view_audit_logs']
    when public.is_active_staff() then coalesce(
      (select array_agg(permission order by permission)
       from public.pos_user_permissions where user_id = auth.uid()),
      array[]::text[])
    else array[]::text[]
  end;
$$;

create or replace function public.pos_set_user_permissions(p_user_id uuid, p_permissions text[])
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  target record;
begin
  perform pg_advisory_xact_lock(hashtext('pos_admin_limits'));
  if not public.pos_is_admin() then
    raise exception 'Only an active admin with full access can change permissions' using errcode = '42501';
  end if;

  select id, role, status into target from public.profiles where id = p_user_id;
  if not found then
    raise exception 'User not found';
  end if;
  if target.role = 'admin' then
    if not exists (select 1 from public.pos_admin_limits where user_id = p_user_id) then
      raise exception 'This administrator has full access. Limit the account first, then choose permissions.';
    end if;
  elsif target.role <> 'staff' then
    raise exception 'Permissions can only be assigned to staff accounts (admins already have all permissions)';
  end if;

  delete from public.pos_user_permissions
  where user_id = p_user_id
    and permission <> all (coalesce(p_permissions, array[]::text[]));

  insert into public.pos_user_permissions (user_id, permission, granted_by)
  select p_user_id, perm, auth.uid()
  from unnest(coalesce(p_permissions, array[]::text[])) as perm
  on conflict (user_id, permission) do nothing;

  return (select coalesce(array_agg(permission order by permission), array[]::text[])
          from public.pos_user_permissions where user_id = p_user_id);
end;
$$;

-- Limit (p_limited = true) or restore full access (false) for another administrator.
-- When limiting, p_permissions replaces the admin's POS permissions in the same transaction.
create or replace function public.pos_set_admin_limited(p_user_id uuid, p_limited boolean, p_permissions text[] default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  target record;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  -- Serialise every limit change, then check the caller again with the latest committed data.
  perform pg_advisory_xact_lock(hashtext('pos_admin_limits'));
  if not public.pos_is_admin() then
    raise exception 'Only a full administrator can limit or unlimit administrators' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot limit your own account';
  end if;
  if p_limited is null then
    raise exception 'Choose limited or full access';
  end if;

  select id, role, status into target from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found';
  end if;
  if target.role <> 'admin' then
    raise exception 'Only administrator accounts can be limited. Staff permissions are set directly.';
  end if;

  if p_limited then
    insert into public.pos_admin_limits (user_id, limited_by)
    values (p_user_id, auth.uid())
    on conflict (user_id) do nothing;

    delete from public.pos_user_permissions
    where user_id = p_user_id
      and permission <> all (coalesce(p_permissions, array[]::text[]));
    insert into public.pos_user_permissions (user_id, permission, granted_by)
    select p_user_id, perm, auth.uid()
    from unnest(coalesce(p_permissions, array[]::text[])) as perm
    on conflict (user_id, permission) do nothing;
  else
    delete from public.pos_admin_limits where user_id = p_user_id;
  end if;

  -- Belt and braces: there must always be at least one active full administrator.
  if not exists (
    select 1 from public.profiles p
    where p.role = 'admin' and p.status = 'active'
      and not exists (select 1 from public.pos_admin_limits l where l.user_id = p.id)
  ) then
    raise exception 'At least one active administrator must keep full access';
  end if;

  return p_limited;
end;
$$;

-- Audit (reuses the website's existing write_audit_log trigger function).
drop trigger if exists pos_admin_limits_audit_log on public.pos_admin_limits;
create trigger pos_admin_limits_audit_log
  after insert or update or delete on public.pos_admin_limits
  for each row execute function public.write_audit_log();

revoke all on function public.pos_set_admin_limited(uuid, boolean, text[]) from public, anon;
grant execute on function public.pos_set_admin_limited(uuid, boolean, text[]) to authenticated;
revoke all on function public.pos_is_admin() from public, anon;
grant execute on function public.pos_is_admin() to authenticated;
revoke all on function public.pos_has_permission(text) from public, anon;
grant execute on function public.pos_has_permission(text) to authenticated;
revoke all on function public.pos_my_permissions() from public, anon;
grant execute on function public.pos_my_permissions() to authenticated;
revoke all on function public.pos_set_user_permissions(uuid, text[]) from public, anon;
grant execute on function public.pos_set_user_permissions(uuid, text[]) to authenticated;
