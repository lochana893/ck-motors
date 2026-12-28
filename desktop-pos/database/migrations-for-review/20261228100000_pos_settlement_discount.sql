-- =====================================================================================
-- CK Motors POS — file 6: discount given when an unpaid invoice is settled. FOR REVIEW.
--
-- Additive only:
--   * new table public.pos_sale_discounts (append-only record of each later discount)
--   * new function public.pos_settle_sale (discount and/or payment in one transaction)
-- Nothing existing is dropped or replaced. pos_add_payment, pos_void_sale and every
-- website table, policy and function are untouched. No existing row is changed by
-- applying this file.
--
-- What a settlement discount does to an invoice (only when someone uses it):
--   discount_total goes up and total goes down by the discount; subtotal and the item
--   lines stay as they were, so the printed invoice shows
--   Subtotal − Discount = Total, and the balance falls by the same amount.
--   The discount itself is kept as its own row (who, when, how much, why) and in
--   audit_logs. It is never edited or deleted; voiding the invoice works as before.
-- =====================================================================================

create table if not exists public.pos_sale_discounts (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  reason text not null check (length(btrim(reason)) >= 3),
  idempotency_key uuid not null unique,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists pos_sale_discounts_sale_idx on public.pos_sale_discounts (sale_id);

alter table public.pos_sale_discounts enable row level security;

drop policy if exists "Active staff read POS sale discounts" on public.pos_sale_discounts;
create policy "Active staff read POS sale discounts"
  on public.pos_sale_discounts for select to authenticated using (public.is_active_staff());
-- No insert/update/delete policies: rows are written only by pos_settle_sale below.

revoke all on table public.pos_sale_discounts from anon;
grant select on table public.pos_sale_discounts to authenticated;

-- ---------------------------------------------------------------------------
-- Settle an outstanding invoice: optional discount (needs apply_discounts) and
-- optional payment (needs record_payments), both or neither applied.
-- ---------------------------------------------------------------------------
create or replace function public.pos_settle_sale(
  p_sale_id uuid, p_discount numeric, p_discount_reason text,
  p_method text, p_amount numeric, p_reference text,
  p_register_session_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale record;
  v_discount numeric(14,2) := round(coalesce(p_discount, 0), 2);
  v_amount numeric(14,2) := round(coalesce(p_amount, 0), 2);
  v_existing uuid;
  v_payment jsonb;
begin
  if p_idempotency_key is null then
    raise exception 'idempotency_key is required';
  end if;
  if v_discount < 0 then
    raise exception 'Discount cannot be negative';
  end if;
  if v_amount < 0 then
    raise exception 'Amount cannot be negative';
  end if;
  if v_discount = 0 and v_amount = 0 then
    raise exception 'Enter a payment amount or a discount';
  end if;
  if v_discount > 0 then
    perform public.pos_require('apply_discounts');
    if coalesce(length(btrim(p_discount_reason)), 0) < 3 then
      raise exception 'A reason is required for the discount';
    end if;
  end if;
  if v_amount > 0 then
    perform public.pos_require('record_payments');
  end if;

  -- Same request sent twice (double click, retry after a lost reply): do nothing again.
  select id into v_existing from public.pos_sale_discounts where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('discount_id', v_existing, 'duplicate', true);
  end if;
  if v_discount = 0 then
    return public.pos_add_payment(p_sale_id, p_method, v_amount, p_reference,
                                  p_register_session_id, p_idempotency_key);
  end if;

  select * into v_sale from public.pos_sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;
  if v_sale.status = 'voided' then
    raise exception 'Cannot change a voided sale';
  end if;
  if v_discount + v_amount > v_sale.balance then
    raise exception 'Discount (%) plus payment (%) is more than the outstanding balance (%)',
      v_discount, v_amount, v_sale.balance;
  end if;

  insert into public.pos_sale_discounts (sale_id, amount, reason, idempotency_key, created_by)
  values (p_sale_id, v_discount, btrim(p_discount_reason), p_idempotency_key, auth.uid())
  returning id into v_existing;

  update public.pos_sales
  set discount_total = discount_total + v_discount,
      total = total - v_discount,
      status = public.pos_sale_status(total - v_discount, paid_total)
  where id = p_sale_id;

  if v_amount > 0 then
    v_payment := public.pos_add_payment(p_sale_id, p_method, v_amount, p_reference,
                                        p_register_session_id, p_idempotency_key);
  end if;

  return jsonb_build_object('discount_id', v_existing, 'payment_id', v_payment->>'payment_id',
                            'duplicate', false);
end;
$$;

revoke all on function public.pos_settle_sale(uuid, numeric, text, text, numeric, text, uuid, uuid) from public, anon;
grant execute on function public.pos_settle_sale(uuid, numeric, text, text, numeric, text, uuid, uuid) to authenticated;

-- Audit (reuses the website's existing write_audit_log trigger function).
drop trigger if exists pos_sale_discounts_audit_log on public.pos_sale_discounts;
create trigger pos_sale_discounts_audit_log
  after insert or update or delete on public.pos_sale_discounts
  for each row execute function public.write_audit_log();
