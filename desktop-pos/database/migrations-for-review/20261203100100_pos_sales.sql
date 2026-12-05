-- =====================================================================================
-- CK Motors POS — 2/4 Sales, payments, voids, quotations
-- REVIEW ONLY. Requires 20261203100000_pos_foundation.sql.
--
-- Depends on existing objects (verified in repo migrations / website code):
--   public.inventory_parts (id, part_name, sku or part_number, selling_price, purchase_price,
--                           quantity_in_stock, is_active)
--   public.stock_movements (inventory_part_id, movement_type, quantity, quantity_before,
--                           quantity_after, notes, created_by)
--     movement_type values used here: 'manual_stock_out' (sale), 'return' (void)
--     — the same values the website's InventoryManager already writes.
--   public.service_records (id, user_id, vehicle_id, labour_cost, additional_cost, discount,
--                           total_cost, services_performed, job_card_id)
--   public.service_parts (service_record_id, part_name, part_number, quantity, unit_price)
--   public.profiles, public.vehicles (id, registration_number), public.job_cards
--
-- Workshop billing: a POS sale can collect payment for an existing website service record.
-- Its parts were already deducted from stock by create_service_record_with_parts, so such
-- lines are stored as 'service_record' lines and never touch stock again.
-- =====================================================================================

create table if not exists public.pos_sales (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  idempotency_key uuid not null unique,
  customer_id uuid references public.profiles(id) on delete set null,
  customer_name text,
  customer_phone text,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  vehicle_registration text,
  job_card_id uuid references public.job_cards(id) on delete set null,
  service_record_id uuid references public.service_records(id) on delete set null,
  quotation_id uuid,
  register_session_id uuid references public.pos_register_sessions(id) on delete set null,
  subtotal numeric(14,2) not null check (subtotal >= 0),
  discount_total numeric(14,2) not null default 0 check (discount_total >= 0),
  total numeric(14,2) not null check (total >= 0),
  paid_total numeric(14,2) not null default 0,
  balance numeric(14,2) generated always as (total - paid_total) stored,
  status text not null check (status in ('paid', 'partial', 'unpaid', 'voided')),
  notes text,
  cashier_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete restrict,
  void_reason text,
  constraint pos_sales_paid_not_over_total check (status = 'voided' or paid_total <= total)
);

create index if not exists pos_sales_created_idx on public.pos_sales (created_at desc);
create index if not exists pos_sales_customer_idx on public.pos_sales (customer_id, created_at desc);
create index if not exists pos_sales_vehicle_idx on public.pos_sales (vehicle_id, created_at desc);
create index if not exists pos_sales_status_idx on public.pos_sales (status);
create unique index if not exists pos_sales_service_record_once_idx
  on public.pos_sales (service_record_id) where service_record_id is not null and status <> 'voided';

create table if not exists public.pos_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  line_no integer not null,
  line_type text not null check (line_type in ('part', 'service', 'labour', 'custom', 'service_record')),
  inventory_part_id uuid references public.inventory_parts(id) on delete set null,
  description text not null,
  part_number text,
  quantity numeric(12,3) not null check (quantity > 0),
  list_price numeric(14,2),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_discount numeric(14,2) not null default 0 check (line_discount >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  unit_cost numeric(14,2),
  unique (sale_id, line_no)
);

create index if not exists pos_sale_items_part_idx on public.pos_sale_items (inventory_part_id);

create table if not exists public.pos_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales(id) on delete restrict,
  payment_kind text not null default 'payment' check (payment_kind in ('payment', 'refund')),
  method text not null check (method in ('cash', 'card', 'bank_transfer')),
  amount numeric(14,2) not null check (amount <> 0),
  reference text,
  register_session_id uuid references public.pos_register_sessions(id) on delete set null,
  account_id uuid references public.pos_accounts(id) on delete set null,
  idempotency_key uuid unique,
  received_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint pos_payments_sign check (
    (payment_kind = 'payment' and amount > 0) or (payment_kind = 'refund' and amount < 0))
);

create index if not exists pos_payments_sale_idx on public.pos_payments (sale_id);
create index if not exists pos_payments_created_idx on public.pos_payments (created_at desc);

alter table public.pos_sales enable row level security;
alter table public.pos_sale_items enable row level security;
alter table public.pos_payments enable row level security;

drop policy if exists "Active staff read POS sales" on public.pos_sales;
create policy "Active staff read POS sales"
  on public.pos_sales for select to authenticated using (public.is_active_staff());

drop policy if exists "Active staff read POS sale items" on public.pos_sale_items;
create policy "Active staff read POS sale items"
  on public.pos_sale_items for select to authenticated using (public.is_active_staff());

drop policy if exists "Active staff read POS payments" on public.pos_payments;
create policy "Active staff read POS payments"
  on public.pos_payments for select to authenticated using (public.is_active_staff());

-- No insert/update/delete policies: sales and payments change only through the functions
-- below, and are never deleted.

-- ---------------------------------------------------------------------------
-- Internal: record one payment (ledger + cash drawer). Caller validates permissions.
-- ---------------------------------------------------------------------------
create or replace function public.pos_post_payment(
  p_sale_id uuid, p_invoice text, p_kind text, p_method text, p_amount numeric,
  p_reference text, p_session_id uuid, p_idempotency_key uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment_id uuid;
  v_account uuid := public.pos_account_for_method(p_method);
begin
  if p_method not in ('cash', 'card', 'bank_transfer') then
    raise exception 'Unsupported payment method %', p_method;
  end if;
  if p_method = 'cash' then
    perform public.pos_assert_open_session(p_session_id);
  end if;

  insert into public.pos_payments (
    sale_id, payment_kind, method, amount, reference, register_session_id, account_id,
    idempotency_key, received_by)
  values (
    p_sale_id, p_kind, p_method, round(p_amount, 2), nullif(btrim(p_reference), ''),
    case when p_method = 'cash' then p_session_id else null end,
    v_account, p_idempotency_key, auth.uid())
  returning id into v_payment_id;

  if v_account is not null then
    insert into public.pos_account_transactions (account_id, amount, txn_type, memo, sale_id, payment_id, created_by)
    values (v_account, round(p_amount, 2),
            case when p_kind = 'refund' then 'refund' else 'sale_payment' end,
            initcap(p_kind) || ' ' || p_invoice, p_sale_id, v_payment_id, auth.uid());
  end if;

  if p_method = 'cash' then
    insert into public.pos_cash_movements (session_id, movement_type, amount, reason, sale_id, payment_id, created_by)
    values (p_session_id,
            case when p_kind = 'refund' then 'refund' else 'sale_payment' end,
            round(p_amount, 2), initcap(p_kind) || ' ' || p_invoice, p_sale_id, v_payment_id, auth.uid());
  end if;

  return v_payment_id;
end;
$$;

create or replace function public.pos_sale_status(p_total numeric, p_paid numeric)
returns text
language sql
immutable
as $$
  select case
    when p_paid >= p_total then 'paid'
    when p_paid > 0 then 'partial'
    else 'unpaid'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Create a sale. Totals are computed here; client totals are never trusted.
--
-- payload = {
--   idempotency_key: uuid (required),
--   customer_id?, customer_name?, customer_phone?, vehicle_id?, vehicle_registration?,
--   job_card_id?, service_record_id?, quotation_id?, register_session_id?, notes?,
--   order_discount?: number,
--   items: [{ line_type: part|service|labour|custom, inventory_part_id?, description?,
--             quantity, unit_price?, line_discount? }],
--   payments: [{ method: cash|card|bank_transfer, amount, reference? }]
-- }
-- ---------------------------------------------------------------------------
create or replace function public.pos_create_sale(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key uuid := nullif(payload->>'idempotency_key', '')::uuid;
  v_existing record;
  v_sale_id uuid := gen_random_uuid();
  v_invoice text;
  v_customer_id uuid := nullif(payload->>'customer_id', '')::uuid;
  v_customer_name text := nullif(btrim(payload->>'customer_name'), '');
  v_customer_phone text := nullif(btrim(payload->>'customer_phone'), '');
  v_vehicle_id uuid := nullif(payload->>'vehicle_id', '')::uuid;
  v_vehicle_reg text := nullif(upper(btrim(payload->>'vehicle_registration')), '');
  v_job_card_id uuid := nullif(payload->>'job_card_id', '')::uuid;
  v_service_record_id uuid := nullif(payload->>'service_record_id', '')::uuid;
  v_quotation_id uuid := nullif(payload->>'quotation_id', '')::uuid;
  v_session_id uuid := nullif(payload->>'register_session_id', '')::uuid;
  v_order_discount numeric(14,2) := round(coalesce(nullif(payload->>'order_discount', '')::numeric, 0), 2);
  v_item jsonb;
  v_payment jsonb;
  v_line_no integer := 0;
  v_part record;
  v_sr record;
  v_sp record;
  v_type text;
  v_qty numeric(12,3);
  v_unit_price numeric(14,2);
  v_line_discount numeric(14,2);
  v_line_total numeric(14,2);
  v_description text;
  v_subtotal numeric(14,2) := 0;
  v_line_discounts numeric(14,2) := 0;
  v_total numeric(14,2);
  v_paid numeric(14,2) := 0;
  v_amount numeric(14,2);
  v_lines jsonb := '[]'::jsonb;
  v_part_id uuid;
  v_part_number text;
  v_list_price numeric(14,2);
  v_unit_cost numeric(14,2);
begin
  perform public.pos_require('create_sales');

  if v_key is null then
    raise exception 'idempotency_key is required';
  end if;

  -- Idempotency: the same key always returns the original sale and never double-charges.
  select id, invoice_number into v_existing from public.pos_sales where idempotency_key = v_key;
  if found then
    return jsonb_build_object('sale_id', v_existing.id, 'invoice_number', v_existing.invoice_number, 'duplicate', true);
  end if;
  perform pg_advisory_xact_lock(hashtext('pos_sale:' || v_key::text));
  select id, invoice_number into v_existing from public.pos_sales where idempotency_key = v_key;
  if found then
    return jsonb_build_object('sale_id', v_existing.id, 'invoice_number', v_existing.invoice_number, 'duplicate', true);
  end if;

  if v_order_discount < 0 then
    raise exception 'Discount cannot be negative';
  end if;

  if v_customer_id is not null and not exists (select 1 from public.profiles where id = v_customer_id) then
    raise exception 'Customer not found';
  end if;
  if v_vehicle_id is not null then
    select registration_number into v_vehicle_reg from public.vehicles where id = v_vehicle_id;
    if not found then
      raise exception 'Vehicle not found';
    end if;
  end if;

  -- -------------------------------------------------------------------------
  -- Build lines: either from a workshop service record, or from the cart.
  -- -------------------------------------------------------------------------
  if v_service_record_id is not null then
    select * into v_sr from public.service_records where id = v_service_record_id for update;
    if not found then
      raise exception 'Service record not found';
    end if;
    if exists (select 1 from public.pos_sales where service_record_id = v_service_record_id and status <> 'voided') then
      raise exception 'This service record has already been billed';
    end if;

    v_customer_id := v_sr.user_id;
    v_vehicle_id := v_sr.vehicle_id;
    v_job_card_id := coalesce(v_job_card_id, v_sr.job_card_id);
    select registration_number into v_vehicle_reg from public.vehicles where id = v_vehicle_id;

    if coalesce(v_sr.labour_cost, 0) > 0 then
      v_lines := v_lines || jsonb_build_object(
        'line_type', 'service_record', 'description', 'Labour — ' || left(coalesce(v_sr.services_performed, 'Service'), 180),
        'quantity', 1, 'unit_price', v_sr.labour_cost, 'line_discount', 0);
    end if;
    for v_sp in select * from public.service_parts where service_record_id = v_service_record_id order by created_at loop
      v_lines := v_lines || jsonb_build_object(
        'line_type', 'service_record', 'description', v_sp.part_name, 'part_number', v_sp.part_number,
        'quantity', v_sp.quantity, 'unit_price', v_sp.unit_price, 'line_discount', 0);
    end loop;
    if coalesce(v_sr.additional_cost, 0) > 0 then
      v_lines := v_lines || jsonb_build_object(
        'line_type', 'service_record', 'description', 'Additional charges',
        'quantity', 1, 'unit_price', v_sr.additional_cost, 'line_discount', 0);
    end if;
    -- Discount already agreed on the service record (not a new POS discount).
    v_order_discount := coalesce(v_sr.discount, 0);
    if jsonb_array_length(v_lines) = 0 then
      raise exception 'Service record has no billable amounts';
    end if;
  else
    if jsonb_typeof(payload->'items') <> 'array' or jsonb_array_length(payload->'items') = 0 then
      raise exception 'Add at least one item to the sale';
    end if;
    v_lines := payload->'items';
    if v_order_discount > 0 then
      perform public.pos_require('apply_discounts');
    end if;
  end if;

  v_invoice := public.pos_next_number('INV');

  -- Insert the header first (totals updated below) so items can reference it.
  insert into public.pos_sales (
    id, invoice_number, idempotency_key, customer_id, customer_name, customer_phone,
    vehicle_id, vehicle_registration, job_card_id, service_record_id, quotation_id,
    register_session_id, subtotal, discount_total, total, paid_total, status, notes, cashier_id)
  values (
    v_sale_id, v_invoice, v_key, v_customer_id, v_customer_name, v_customer_phone,
    v_vehicle_id, v_vehicle_reg, v_job_card_id, v_service_record_id, v_quotation_id,
    v_session_id, 0, 0, 0, 0, 'unpaid', nullif(btrim(payload->>'notes'), ''), auth.uid());

  for v_item in select * from jsonb_array_elements(v_lines) loop
    v_line_no := v_line_no + 1;
    v_type := coalesce(v_item->>'line_type', 'part');
    v_qty := nullif(v_item->>'quantity', '')::numeric;
    v_line_discount := round(coalesce(nullif(v_item->>'line_discount', '')::numeric, 0), 2);

    if v_type not in ('part', 'service', 'labour', 'custom', 'service_record') then
      raise exception 'Invalid line type %', v_type;
    end if;
    if v_type = 'service_record' and v_service_record_id is null then
      raise exception 'service_record lines are created by the server only';
    end if;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Quantity must be greater than zero (line %)', v_line_no;
    end if;
    if v_line_discount < 0 then
      raise exception 'Line discount cannot be negative (line %)', v_line_no;
    end if;
    if v_line_discount > 0 and v_service_record_id is null then
      perform public.pos_require('apply_discounts');
    end if;

    if v_type = 'part' then
      if v_qty <> trunc(v_qty) then
        raise exception 'Part quantities must be whole numbers (line %)', v_line_no;
      end if;
      select * into v_part from public.inventory_parts
      where id = nullif(v_item->>'inventory_part_id', '')::uuid
      for update;
      if not found then
        raise exception 'Spare part not found (line %)', v_line_no;
      end if;
      if not v_part.is_active then
        raise exception '% is inactive and cannot be sold', v_part.part_name;
      end if;
      if v_part.quantity_in_stock < v_qty then
        raise exception 'Insufficient stock for % (available %, requested %)',
          v_part.part_name, v_part.quantity_in_stock, v_qty::integer;
      end if;

      v_unit_price := round(coalesce(nullif(v_item->>'unit_price', '')::numeric, v_part.selling_price, 0), 2);
      if v_unit_price <> round(coalesce(v_part.selling_price, 0), 2) then
        perform public.pos_require('change_prices');
      end if;
      v_description := v_part.part_name;
      v_part_id := v_part.id;
      -- Website schema uses sku; repo migration uses part_number. Read whichever exists.
      v_part_number := coalesce(to_jsonb(v_part)->>'sku', to_jsonb(v_part)->>'part_number');
      v_list_price := v_part.selling_price;
      v_unit_cost := v_part.purchase_price;

      update public.inventory_parts
      set quantity_in_stock = quantity_in_stock - v_qty::integer, updated_at = now()
      where id = v_part.id;

      insert into public.stock_movements (
        inventory_part_id, movement_type, quantity, quantity_before, quantity_after, notes, created_by)
      values (
        v_part.id, 'manual_stock_out', v_qty::integer, v_part.quantity_in_stock,
        v_part.quantity_in_stock - v_qty::integer, 'POS sale ' || v_invoice, auth.uid());
    else
      if v_type = 'custom' then
        perform public.pos_require('custom_lines');
      end if;
      v_part_id := null;
      v_part_number := nullif(btrim(v_item->>'part_number'), '');
      v_list_price := null;
      v_unit_cost := null;
      v_description := nullif(btrim(v_item->>'description'), '');
      if v_description is null then
        raise exception 'Description is required (line %)', v_line_no;
      end if;
      v_unit_price := round(nullif(v_item->>'unit_price', '')::numeric, 2);
      if v_unit_price is null or v_unit_price < 0 then
        raise exception 'Price must be zero or more (line %)', v_line_no;
      end if;
    end if;

    v_line_total := round(v_qty * v_unit_price, 2) - v_line_discount;
    if v_line_total < 0 then
      raise exception 'Line discount is larger than the line amount (line %)', v_line_no;
    end if;

    insert into public.pos_sale_items (
      sale_id, line_no, line_type, inventory_part_id, description, part_number, quantity,
      list_price, unit_price, line_discount, line_total, unit_cost)
    values (
      v_sale_id, v_line_no, v_type, v_part_id, left(v_description, 300),
      v_part_number, v_qty, v_list_price, v_unit_price, v_line_discount, v_line_total, v_unit_cost);

    v_subtotal := v_subtotal + round(v_qty * v_unit_price, 2);
    v_line_discounts := v_line_discounts + v_line_discount;
  end loop;

  if v_order_discount > v_subtotal - v_line_discounts then
    raise exception 'Discount is larger than the sale amount';
  end if;
  v_total := v_subtotal - v_line_discounts - v_order_discount;

  -- Payments
  if payload ? 'payments' and jsonb_typeof(payload->'payments') = 'array' then
    for v_payment in select * from jsonb_array_elements(payload->'payments') loop
      v_amount := round(nullif(v_payment->>'amount', '')::numeric, 2);
      if v_amount is null or v_amount <= 0 then
        raise exception 'Payment amounts must be greater than zero';
      end if;
      v_paid := v_paid + v_amount;
      if v_paid > v_total then
        raise exception 'Payments (%) exceed the sale total (%). Record only the amount applied; give change separately.', v_paid, v_total;
      end if;
      perform public.pos_post_payment(
        v_sale_id, v_invoice, 'payment', v_payment->>'method', v_amount,
        v_payment->>'reference', v_session_id, null);
    end loop;
  end if;

  if v_paid < v_total and v_customer_id is null and (v_customer_name is null or v_customer_phone is null) then
    raise exception 'Credit / partial sales need a registered customer or a walk-in name and phone number';
  end if;

  update public.pos_sales
  set subtotal = v_subtotal,
      discount_total = v_line_discounts + v_order_discount,
      total = v_total,
      paid_total = v_paid,
      status = public.pos_sale_status(v_total, v_paid)
  where id = v_sale_id;

  if v_quotation_id is not null then
    update public.pos_quotations
    set status = 'converted', converted_sale_id = v_sale_id, updated_at = now()
    where id = v_quotation_id and status in ('draft', 'sent', 'accepted');
  end if;

  return jsonb_build_object('sale_id', v_sale_id, 'invoice_number', v_invoice, 'total', v_total,
                            'paid_total', v_paid, 'balance', v_total - v_paid, 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Additional payment against an outstanding sale.
-- ---------------------------------------------------------------------------
create or replace function public.pos_add_payment(
  p_sale_id uuid, p_method text, p_amount numeric, p_reference text,
  p_register_session_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale record;
  v_existing uuid;
  v_payment_id uuid;
begin
  perform public.pos_require('record_payments');
  if p_idempotency_key is null then
    raise exception 'idempotency_key is required';
  end if;
  select id into v_existing from public.pos_payments where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('payment_id', v_existing, 'duplicate', true);
  end if;

  select * into v_sale from public.pos_sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;
  if v_sale.status = 'voided' then
    raise exception 'Cannot take payment on a voided sale';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if round(p_amount, 2) > v_sale.balance then
    raise exception 'Amount (%) is more than the outstanding balance (%)', round(p_amount, 2), v_sale.balance;
  end if;

  v_payment_id := public.pos_post_payment(
    p_sale_id, v_sale.invoice_number, 'payment', p_method, p_amount, p_reference,
    p_register_session_id, p_idempotency_key);

  update public.pos_sales
  set paid_total = paid_total + round(p_amount, 2),
      status = public.pos_sale_status(total, paid_total + round(p_amount, 2))
  where id = p_sale_id;

  return jsonb_build_object('payment_id', v_payment_id, 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Void a sale: restores stock, refunds every payment by method, keeps all history.
-- Cash refunds need an open register session.
-- ---------------------------------------------------------------------------
create or replace function public.pos_void_sale(p_sale_id uuid, p_reason text, p_register_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale record;
  v_item record;
  v_part record;
  v_refund record;
begin
  perform public.pos_require('void_sales');
  if coalesce(length(btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required to void a sale';
  end if;

  select * into v_sale from public.pos_sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;
  if v_sale.status = 'voided' then
    raise exception 'Sale is already voided';
  end if;

  -- Restore stock for inventory lines (service_record lines belong to the website workflow).
  for v_item in select * from public.pos_sale_items where sale_id = p_sale_id and line_type = 'part' and inventory_part_id is not null loop
    select * into v_part from public.inventory_parts where id = v_item.inventory_part_id for update;
    if found then
      update public.inventory_parts
      set quantity_in_stock = quantity_in_stock + v_item.quantity::integer, updated_at = now()
      where id = v_part.id;
      insert into public.stock_movements (
        inventory_part_id, movement_type, quantity, quantity_before, quantity_after, notes, created_by)
      values (
        v_part.id, 'return', v_item.quantity::integer, v_part.quantity_in_stock,
        v_part.quantity_in_stock + v_item.quantity::integer,
        'Void of POS sale ' || v_sale.invoice_number, auth.uid());
    end if;
  end loop;

  -- Refund net amount per method.
  for v_refund in
    select method, sum(amount) as net from public.pos_payments
    where sale_id = p_sale_id group by method having sum(amount) > 0
  loop
    perform public.pos_post_payment(
      p_sale_id, v_sale.invoice_number, 'refund', v_refund.method, -v_refund.net,
      'Void: ' || btrim(p_reason), p_register_session_id, null);
  end loop;

  update public.pos_sales
  set status = 'voided', paid_total = 0, voided_at = now(), voided_by = auth.uid(),
      void_reason = btrim(p_reason)
  where id = p_sale_id;

  return jsonb_build_object('sale_id', p_sale_id, 'invoice_number', v_sale.invoice_number, 'voided', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Quotations (no stock or money impact)
-- ---------------------------------------------------------------------------
create table if not exists public.pos_quotations (
  id uuid primary key default gen_random_uuid(),
  quotation_number text not null unique,
  customer_id uuid references public.profiles(id) on delete set null,
  customer_name text,
  customer_phone text,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  vehicle_registration text,
  valid_until date,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'accepted', 'rejected', 'expired', 'converted')),
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  notes text,
  converted_sale_id uuid references public.pos_sales(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pos_quotation_items (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.pos_quotations(id) on delete cascade,
  line_no integer not null,
  line_type text not null check (line_type in ('part', 'service', 'labour', 'custom')),
  inventory_part_id uuid references public.inventory_parts(id) on delete set null,
  description text not null,
  part_number text,
  quantity numeric(12,3) not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_discount numeric(14,2) not null default 0 check (line_discount >= 0),
  line_total numeric(14,2) not null
);

alter table public.pos_quotations enable row level security;
alter table public.pos_quotation_items enable row level security;

drop policy if exists "Active staff read quotations" on public.pos_quotations;
create policy "Active staff read quotations"
  on public.pos_quotations for select to authenticated using (public.is_active_staff());
drop policy if exists "Active staff read quotation items" on public.pos_quotation_items;
create policy "Active staff read quotation items"
  on public.pos_quotation_items for select to authenticated using (public.is_active_staff());

create or replace function public.pos_save_quotation(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(payload->>'id', '')::uuid;
  v_number text;
  v_item jsonb;
  v_line_no integer := 0;
  v_part record;
  v_qty numeric(12,3);
  v_price numeric(14,2);
  v_disc numeric(14,2);
  v_desc text;
  v_part_id uuid;
  v_part_number text;
  v_subtotal numeric(14,2) := 0;
  v_discounts numeric(14,2) := 0;
  v_order_discount numeric(14,2) := round(coalesce(nullif(payload->>'order_discount', '')::numeric, 0), 2);
begin
  perform public.pos_require('manage_quotations');
  if jsonb_typeof(payload->'items') <> 'array' or jsonb_array_length(payload->'items') = 0 then
    raise exception 'Add at least one item to the quotation';
  end if;

  if v_id is null then
    v_id := gen_random_uuid();
    v_number := public.pos_next_number('QT');
    insert into public.pos_quotations (id, quotation_number, created_by) values (v_id, v_number, auth.uid());
  else
    select quotation_number into v_number from public.pos_quotations
    where id = v_id and status in ('draft', 'sent') for update;
    if not found then
      raise exception 'Only draft or sent quotations can be edited';
    end if;
    delete from public.pos_quotation_items where quotation_id = v_id;
  end if;

  for v_item in select * from jsonb_array_elements(payload->'items') loop
    v_line_no := v_line_no + 1;
    v_qty := nullif(v_item->>'quantity', '')::numeric;
    v_disc := round(coalesce(nullif(v_item->>'line_discount', '')::numeric, 0), 2);
    if v_qty is null or v_qty <= 0 then
      raise exception 'Quantity must be greater than zero (line %)', v_line_no;
    end if;
    v_part_id := null;
    v_part_number := nullif(btrim(v_item->>'part_number'), '');
    if coalesce(v_item->>'line_type', 'part') = 'part' then
      select * into v_part from public.inventory_parts where id = nullif(v_item->>'inventory_part_id', '')::uuid;
      if not found then
        raise exception 'Spare part not found (line %)', v_line_no;
      end if;
      v_part_id := v_part.id;
      v_part_number := coalesce(to_jsonb(v_part)->>'sku', to_jsonb(v_part)->>'part_number');
      v_desc := v_part.part_name;
      v_price := round(coalesce(nullif(v_item->>'unit_price', '')::numeric, v_part.selling_price, 0), 2);
    else
      v_desc := nullif(btrim(v_item->>'description'), '');
      v_price := round(nullif(v_item->>'unit_price', '')::numeric, 2);
      if v_desc is null or v_price is null or v_price < 0 then
        raise exception 'Description and a valid price are required (line %)', v_line_no;
      end if;
    end if;
    if v_disc < 0 or v_disc > round(v_qty * v_price, 2) then
      raise exception 'Invalid line discount (line %)', v_line_no;
    end if;

    insert into public.pos_quotation_items (
      quotation_id, line_no, line_type, inventory_part_id, description, part_number, quantity,
      unit_price, line_discount, line_total)
    values (
      v_id, v_line_no, coalesce(v_item->>'line_type', 'part'), v_part_id, left(v_desc, 300),
      v_part_number, v_qty, v_price, v_disc,
      round(v_qty * v_price, 2) - v_disc);
    v_subtotal := v_subtotal + round(v_qty * v_price, 2);
    v_discounts := v_discounts + v_disc;
  end loop;

  if v_order_discount < 0 or v_order_discount > v_subtotal - v_discounts then
    raise exception 'Invalid discount';
  end if;

  update public.pos_quotations
  set customer_id = nullif(payload->>'customer_id', '')::uuid,
      customer_name = nullif(btrim(payload->>'customer_name'), ''),
      customer_phone = nullif(btrim(payload->>'customer_phone'), ''),
      vehicle_id = nullif(payload->>'vehicle_id', '')::uuid,
      vehicle_registration = nullif(upper(btrim(payload->>'vehicle_registration')), ''),
      valid_until = nullif(payload->>'valid_until', '')::date,
      notes = nullif(btrim(payload->>'notes'), ''),
      subtotal = v_subtotal,
      discount_total = v_discounts + v_order_discount,
      total = v_subtotal - v_discounts - v_order_discount,
      updated_at = now()
  where id = v_id;

  return jsonb_build_object('id', v_id, 'quotation_number', v_number);
end;
$$;

create or replace function public.pos_set_quotation_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.pos_require('manage_quotations');
  if p_status not in ('draft', 'sent', 'accepted', 'rejected', 'expired') then
    raise exception 'Invalid quotation status %', p_status;
  end if;
  update public.pos_quotations set status = p_status, updated_at = now()
  where id = p_id and status <> 'converted';
  if not found then
    raise exception 'Quotation not found or already converted';
  end if;
end;
$$;
