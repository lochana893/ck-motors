-- =====================================================================================
-- CK Motors POS — 1/4 Foundation
-- REVIEW ONLY. Do not apply to production without review and a staging test.
--
-- Additive only: creates new pos_* objects. Does NOT alter, drop or truncate any existing
-- table, policy, trigger or function used by the website.
--
-- Depends on existing objects (verified in repo migrations):
--   public.profiles (id, role, status)      public.is_active_staff()
--   public.write_audit_log()                public.audit_logs
-- =====================================================================================

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
create table if not exists public.pos_user_permissions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  permission text not null check (permission in (
    'view_dashboard', 'create_sales', 'apply_discounts', 'change_prices', 'custom_lines',
    'record_payments', 'void_sales', 'open_register', 'close_register', 'cash_movements',
    'view_expenses', 'create_expenses', 'manage_finance', 'view_financials',
    'manage_inventory', 'adjust_stock', 'manage_suppliers', 'manage_purchases',
    'manage_workshop', 'manage_quotations', 'view_reports', 'manage_users',
    'manage_settings', 'view_audit_logs'
  )),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission)
);

alter table public.pos_user_permissions enable row level security;

-- Active admin: every POS permission. Active staff: only permissions granted to them.
create or replace function public.pos_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and status = 'active'
  );
$$;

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
        and p.role = 'staff'
        and p.status = 'active'
        and up.permission = p_permission
    );
$$;

create or replace function public.pos_require(p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not public.pos_has_permission(p_permission) then
    raise exception 'Permission denied: %', p_permission using errcode = '42501';
  end if;
end;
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

drop policy if exists "POS users read own permissions" on public.pos_user_permissions;
create policy "POS users read own permissions"
  on public.pos_user_permissions for select to authenticated
  using (user_id = auth.uid() or public.pos_is_admin());

create or replace function public.pos_set_user_permissions(p_user_id uuid, p_permissions text[])
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  target record;
begin
  if not public.pos_is_admin() then
    raise exception 'Only an active admin can change staff permissions' using errcode = '42501';
  end if;

  select id, role, status into target from public.profiles where id = p_user_id;
  if not found then
    raise exception 'User not found';
  end if;
  if target.role <> 'staff' then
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

-- ---------------------------------------------------------------------------
-- Settings (business info, invoice/receipt text). Never stores credentials.
-- ---------------------------------------------------------------------------
create table if not exists public.pos_settings (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.pos_settings enable row level security;

drop policy if exists "Active staff read POS settings" on public.pos_settings;
create policy "Active staff read POS settings"
  on public.pos_settings for select to authenticated
  using (public.is_active_staff());

insert into public.pos_settings (key, value) values
  ('business', jsonb_build_object(
    'name', 'CK Motors',
    'tagline', 'Drive With Confidence',
    'address', 'Imbulgoda, Akuressa, Sri Lanka',
    'phone', '',
    'email', '',
    'registration_no', '')),
  ('invoice', jsonb_build_object(
    'footer', 'Thank you for choosing CK Motors.',
    'terms', 'Goods once sold are not returnable without the original invoice.',
    'show_signature', true)),
  ('receipt', jsonb_build_object(
    'footer', 'Thank you! Drive with confidence.',
    'paper_width_mm', 80))
on conflict (key) do nothing;

create or replace function public.pos_save_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.pos_require('manage_settings');
  if p_key not in ('business', 'invoice', 'receipt') then
    raise exception 'Unknown settings key %', p_key;
  end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'Settings value must be a JSON object';
  end if;
  insert into public.pos_settings (key, value, updated_by, updated_at)
  values (p_key, p_value, auth.uid(), now())
  on conflict (key) do update
    set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- Document numbering: INV-2612-00001, PO-2612-00001, ... (gap-free per prefix/month)
-- ---------------------------------------------------------------------------
create table if not exists public.pos_number_sequences (
  prefix text not null,
  period text not null,
  last_value integer not null default 0,
  primary key (prefix, period)
);

alter table public.pos_number_sequences enable row level security;
-- No policies: only reachable through security definer functions.

create or replace function public.pos_next_number(p_prefix text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text := to_char(now() at time zone 'Asia/Colombo', 'YYMM');
  v_value integer;
begin
  insert into public.pos_number_sequences as s (prefix, period, last_value)
  values (p_prefix, v_period, 1)
  on conflict (prefix, period) do update set last_value = s.last_value + 1
  returning last_value into v_value;
  return p_prefix || '-' || v_period || '-' || lpad(v_value::text, 5, '0');
end;
$$;

-- ---------------------------------------------------------------------------
-- Financial accounts and their ledger
-- ---------------------------------------------------------------------------
create table if not exists public.pos_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  account_type text not null check (account_type in ('cash', 'bank', 'card', 'mobile', 'other')),
  opening_balance numeric(14,2) not null default 0,
  default_for_method text unique check (default_for_method in ('cash', 'card', 'bank_transfer')),
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

alter table public.pos_accounts enable row level security;

insert into public.pos_accounts (name, account_type, default_for_method) values
  ('Cash Drawer', 'cash', 'cash'),
  ('Card Settlements', 'card', 'card'),
  ('Bank Account', 'bank', 'bank_transfer')
on conflict (name) do nothing;

create table if not exists public.pos_account_transactions (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.pos_accounts(id) on delete restrict,
  amount numeric(14,2) not null check (amount <> 0),
  txn_type text not null check (txn_type in (
    'sale_payment', 'refund', 'expense', 'supplier_payment', 'transfer',
    'cash_in', 'cash_out', 'adjustment')),
  memo text,
  sale_id uuid,
  payment_id uuid,
  expense_id uuid,
  supplier_payment_id uuid,
  transfer_group uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists pos_account_transactions_account_idx
  on public.pos_account_transactions (account_id, created_at desc);

alter table public.pos_account_transactions enable row level security;

drop policy if exists "Finance viewers read accounts" on public.pos_accounts;
create policy "Finance viewers read accounts"
  on public.pos_accounts for select to authenticated
  using (public.is_active_staff());

drop policy if exists "Finance viewers read account transactions" on public.pos_account_transactions;
create policy "Finance viewers read account transactions"
  on public.pos_account_transactions for select to authenticated
  using (public.pos_has_permission('view_financials'));

create or replace function public.pos_account_for_method(p_method text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.pos_accounts
  where default_for_method = p_method and is_active
  limit 1;
$$;

create or replace function public.pos_save_account(p_account jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p_account->>'id', '')::uuid;
begin
  perform public.pos_require('manage_finance');
  if coalesce(btrim(p_account->>'name'), '') = '' then
    raise exception 'Account name is required';
  end if;

  if v_id is null then
    insert into public.pos_accounts (name, account_type, opening_balance, notes)
    values (
      btrim(p_account->>'name'),
      coalesce(p_account->>'account_type', 'other'),
      coalesce((p_account->>'opening_balance')::numeric, 0),
      nullif(p_account->>'notes', ''))
    returning id into v_id;
  else
    -- Opening balance is fixed after creation; use a transfer or adjustment instead.
    update public.pos_accounts
    set name = btrim(p_account->>'name'),
        account_type = coalesce(p_account->>'account_type', account_type),
        is_active = coalesce((p_account->>'is_active')::boolean, is_active),
        notes = coalesce(nullif(p_account->>'notes', ''), notes)
    where id = v_id;
    if not found then
      raise exception 'Account not found';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.pos_transfer_funds(
  p_from_account uuid, p_to_account uuid, p_amount numeric, p_memo text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group uuid := gen_random_uuid();
begin
  perform public.pos_require('manage_finance');
  if p_amount is null or p_amount <= 0 then
    raise exception 'Transfer amount must be greater than zero';
  end if;
  if p_from_account = p_to_account then
    raise exception 'Choose two different accounts';
  end if;
  if not exists (select 1 from public.pos_accounts where id = p_from_account and is_active)
     or not exists (select 1 from public.pos_accounts where id = p_to_account and is_active) then
    raise exception 'Both accounts must exist and be active';
  end if;

  insert into public.pos_account_transactions (account_id, amount, txn_type, memo, transfer_group, created_by)
  values
    (p_from_account, -round(p_amount, 2), 'transfer', nullif(btrim(p_memo), ''), v_group, auth.uid()),
    (p_to_account, round(p_amount, 2), 'transfer', nullif(btrim(p_memo), ''), v_group, auth.uid());
  return v_group;
end;
$$;

create or replace view public.pos_account_balances
with (security_invoker = true) as
select
  a.id,
  a.name,
  a.account_type,
  a.is_active,
  a.opening_balance,
  a.opening_balance + coalesce(sum(t.amount), 0) as balance
from public.pos_accounts a
left join public.pos_account_transactions t on t.account_id = a.id
group by a.id;

-- ---------------------------------------------------------------------------
-- Cash registers
-- ---------------------------------------------------------------------------
create table if not exists public.pos_registers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.pos_registers enable row level security;

insert into public.pos_registers (name) values ('Main Counter') on conflict (name) do nothing;

create table if not exists public.pos_register_sessions (
  id uuid primary key default gen_random_uuid(),
  register_id uuid not null references public.pos_registers(id) on delete restrict,
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_by uuid not null references auth.users(id) on delete restrict,
  opened_at timestamptz not null default now(),
  opening_float numeric(14,2) not null check (opening_float >= 0),
  closed_by uuid references auth.users(id) on delete restrict,
  closed_at timestamptz,
  expected_cash numeric(14,2),
  counted_cash numeric(14,2) check (counted_cash is null or counted_cash >= 0),
  variance numeric(14,2),
  closing_notes text
);

create unique index if not exists pos_register_sessions_one_open_idx
  on public.pos_register_sessions (register_id) where status = 'open';
create index if not exists pos_register_sessions_opened_idx
  on public.pos_register_sessions (opened_at desc);

alter table public.pos_register_sessions enable row level security;

create table if not exists public.pos_cash_movements (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.pos_register_sessions(id) on delete restrict,
  movement_type text not null check (movement_type in (
    'opening_float', 'sale_payment', 'refund', 'cash_in', 'cash_out', 'expense', 'supplier_payment')),
  amount numeric(14,2) not null,
  reason text,
  sale_id uuid,
  payment_id uuid,
  expense_id uuid,
  supplier_payment_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists pos_cash_movements_session_idx
  on public.pos_cash_movements (session_id, created_at);

alter table public.pos_cash_movements enable row level security;

drop policy if exists "Active staff read registers" on public.pos_registers;
create policy "Active staff read registers"
  on public.pos_registers for select to authenticated using (public.is_active_staff());

drop policy if exists "Active staff read register sessions" on public.pos_register_sessions;
create policy "Active staff read register sessions"
  on public.pos_register_sessions for select to authenticated using (public.is_active_staff());

drop policy if exists "Active staff read cash movements" on public.pos_cash_movements;
create policy "Active staff read cash movements"
  on public.pos_cash_movements for select to authenticated using (public.is_active_staff());

create or replace function public.pos_save_register(p_id uuid, p_name text, p_is_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
begin
  perform public.pos_require('manage_settings');
  if coalesce(btrim(p_name), '') = '' then
    raise exception 'Register name is required';
  end if;
  if v_id is null then
    insert into public.pos_registers (name, is_active) values (btrim(p_name), coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.pos_registers set name = btrim(p_name), is_active = coalesce(p_is_active, is_active)
    where id = v_id;
  end if;
  return v_id;
end;
$$;

-- Returns the open session id or raises a clear error. Used by money-moving functions.
create or replace function public.pos_assert_open_session(p_session_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_session_id is null then
    raise exception 'Open the cash register before taking or paying out cash';
  end if;
  if not exists (select 1 from public.pos_register_sessions where id = p_session_id and status = 'open') then
    raise exception 'The selected cash register session is not open';
  end if;
end;
$$;

create or replace function public.pos_open_register(p_register_id uuid, p_opening_float numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.pos_require('open_register');
  if p_opening_float is null or p_opening_float < 0 then
    raise exception 'Opening cash must be zero or more';
  end if;
  if not exists (select 1 from public.pos_registers where id = p_register_id and is_active) then
    raise exception 'Register not found or inactive';
  end if;
  if exists (select 1 from public.pos_register_sessions where register_id = p_register_id and status = 'open') then
    raise exception 'This register is already open';
  end if;

  insert into public.pos_register_sessions (register_id, opened_by, opening_float)
  values (p_register_id, auth.uid(), round(p_opening_float, 2))
  returning id into v_id;

  insert into public.pos_cash_movements (session_id, movement_type, amount, reason, created_by)
  values (v_id, 'opening_float', round(p_opening_float, 2), 'Opening cash', auth.uid());
  return v_id;
end;
$$;

create or replace function public.pos_register_cash_movement(
  p_session_id uuid, p_type text, p_amount numeric, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_signed numeric(14,2);
  v_cash_account uuid := public.pos_account_for_method('cash');
begin
  perform public.pos_require('cash_movements');
  perform public.pos_assert_open_session(p_session_id);
  if p_type not in ('cash_in', 'cash_out') then
    raise exception 'Movement type must be cash_in or cash_out';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'A reason is required for cash in / cash out';
  end if;

  v_signed := case when p_type = 'cash_in' then round(p_amount, 2) else -round(p_amount, 2) end;

  insert into public.pos_cash_movements (session_id, movement_type, amount, reason, created_by)
  values (p_session_id, p_type, v_signed, btrim(p_reason), auth.uid())
  returning id into v_id;

  if v_cash_account is not null then
    insert into public.pos_account_transactions (account_id, amount, txn_type, memo, created_by)
    values (v_cash_account, v_signed, p_type, btrim(p_reason), auth.uid());
  end if;
  return v_id;
end;
$$;

create or replace function public.pos_register_expected_cash(p_session_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(amount), 0)::numeric(14,2)
  from public.pos_cash_movements where session_id = p_session_id;
$$;

create or replace function public.pos_close_register(
  p_session_id uuid, p_counted_cash numeric, p_notes text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expected numeric(14,2);
begin
  perform public.pos_require('close_register');
  if p_counted_cash is null or p_counted_cash < 0 then
    raise exception 'Counted cash must be zero or more';
  end if;

  perform 1 from public.pos_register_sessions where id = p_session_id and status = 'open' for update;
  if not found then
    raise exception 'Register session is not open';
  end if;

  v_expected := public.pos_register_expected_cash(p_session_id);

  update public.pos_register_sessions
  set status = 'closed',
      closed_by = auth.uid(),
      closed_at = now(),
      expected_cash = v_expected,
      counted_cash = round(p_counted_cash, 2),
      variance = round(p_counted_cash, 2) - v_expected,
      closing_notes = nullif(btrim(p_notes), '')
  where id = p_session_id;

  return public.pos_register_summary(p_session_id);
end;
$$;
