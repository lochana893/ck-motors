-- =====================================================================================
-- CK Motors POS — 3/4 Stock adjustments, purchase orders, goods receiving,
--                       supplier payments, expenses
-- REVIEW ONLY. Requires 1/4 and 2/4.
--
-- Depends on existing: public.suppliers (id, name or supplier_name, is_active),
--   public.technicians (id), public.inventory_parts, public.stock_movements.
-- Existing website tables are only read or updated in the same way the website already
-- does (inventory quantity + a stock_movements row). Historical expenses do not exist in
-- the database today, so nothing is back-filled or marked paid.
-- =====================================================================================

-- ---------------------------------------------------------------------------
-- Stock adjustment (replaces client-side quantity edits for the desktop app)
-- ---------------------------------------------------------------------------
create or replace function public.pos_adjust_stock(
  p_part_id uuid, p_movement_type text, p_quantity integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_part record;
  v_after integer;
begin
  perform public.pos_require('adjust_stock');
  if p_movement_type not in ('stock_in', 'manual_stock_out', 'adjustment', 'return') then
    raise exception 'Invalid movement type %', p_movement_type;
  end if;
  if coalesce(length(btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required for stock adjustments';
  end if;

  select * into v_part from public.inventory_parts where id = p_part_id for update;
  if not found then
    raise exception 'Spare part not found';
  end if;

  -- adjustment: p_quantity is the counted (new) quantity. Others: p_quantity is the change.
  if p_movement_type = 'adjustment' then
    if p_quantity is null or p_quantity < 0 then
      raise exception 'Counted quantity must be zero or more';
    end if;
    v_after := p_quantity;
  else
    if p_quantity is null or p_quantity <= 0 then
      raise exception 'Quantity must be greater than zero';
    end if;
    v_after := case when p_movement_type = 'manual_stock_out'
                    then v_part.quantity_in_stock - p_quantity
                    else v_part.quantity_in_stock + p_quantity end;
  end if;

  if v_after < 0 then
    raise exception 'Stock cannot go below zero (available %)', v_part.quantity_in_stock;
  end if;
  if v_after = v_part.quantity_in_stock then
    raise exception 'Quantity is unchanged';
  end if;

  update public.inventory_parts set quantity_in_stock = v_after, updated_at = now() where id = p_part_id;

  insert into public.stock_movements (
    inventory_part_id, movement_type, quantity, quantity_before, quantity_after, notes, created_by)
  values (
    p_part_id, p_movement_type, abs(v_after - v_part.quantity_in_stock), v_part.quantity_in_stock,
    v_after, btrim(p_reason), auth.uid());

  return jsonb_build_object('quantity_before', v_part.quantity_in_stock, 'quantity_after', v_after);
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchase orders
-- ---------------------------------------------------------------------------
create table if not exists public.pos_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null unique,
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'ordered', 'partially_received', 'received', 'cancelled')),
  order_date date not null default ((now() at time zone 'Asia/Colombo')::date),
  expected_date date,
  notes text,
  total numeric(14,2) not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pos_purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.pos_purchase_orders(id) on delete cascade,
  inventory_part_id uuid not null references public.inventory_parts(id) on delete restrict,
  description text not null,
  quantity_ordered integer not null check (quantity_ordered > 0),
  quantity_received integer not null default 0 check (quantity_received >= 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0)
);

create table if not exists public.pos_goods_receipts (
  id uuid primary key default gen_random_uuid(),
  grn_number text not null unique,
  purchase_order_id uuid not null references public.pos_purchase_orders(id) on delete restrict,
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  idempotency_key uuid not null unique,
  total numeric(14,2) not null default 0,
  notes text,
  received_by uuid not null references auth.users(id) on delete restrict,
  received_at timestamptz not null default now()
);

create table if not exists public.pos_goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  goods_receipt_id uuid not null references public.pos_goods_receipts(id) on delete restrict,
  purchase_order_item_id uuid not null references public.pos_purchase_order_items(id) on delete restrict,
  inventory_part_id uuid not null references public.inventory_parts(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0)
);

create table if not exists public.pos_supplier_payments (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  purchase_order_id uuid references public.pos_purchase_orders(id) on delete set null,
  amount numeric(14,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'card', 'bank_transfer')),
  account_id uuid references public.pos_accounts(id) on delete set null,
  register_session_id uuid references public.pos_register_sessions(id) on delete set null,
  reference text,
  notes text,
  idempotency_key uuid not null unique,
  paid_by uuid not null references auth.users(id) on delete restrict,
  paid_at timestamptz not null default now()
);

create index if not exists pos_purchase_orders_supplier_idx on public.pos_purchase_orders (supplier_id, created_at desc);
create index if not exists pos_goods_receipts_supplier_idx on public.pos_goods_receipts (supplier_id);
create index if not exists pos_supplier_payments_supplier_idx on public.pos_supplier_payments (supplier_id);

alter table public.pos_purchase_orders enable row level security;
alter table public.pos_purchase_order_items enable row level security;
alter table public.pos_goods_receipts enable row level security;
alter table public.pos_goods_receipt_items enable row level security;
alter table public.pos_supplier_payments enable row level security;

drop policy if exists "Active staff read purchase orders" on public.pos_purchase_orders;
create policy "Active staff read purchase orders" on public.pos_purchase_orders
  for select to authenticated using (public.is_active_staff());
drop policy if exists "Active staff read purchase order items" on public.pos_purchase_order_items;
create policy "Active staff read purchase order items" on public.pos_purchase_order_items
  for select to authenticated using (public.is_active_staff());
drop policy if exists "Active staff read goods receipts" on public.pos_goods_receipts;
create policy "Active staff read goods receipts" on public.pos_goods_receipts
  for select to authenticated using (public.is_active_staff());
drop policy if exists "Active staff read goods receipt items" on public.pos_goods_receipt_items;
create policy "Active staff read goods receipt items" on public.pos_goods_receipt_items
  for select to authenticated using (public.is_active_staff());
drop policy if exists "Purchase managers read supplier payments" on public.pos_supplier_payments;
create policy "Purchase managers read supplier payments" on public.pos_supplier_payments
  for select to authenticated
  using (public.pos_has_permission('manage_purchases') or public.pos_has_permission('view_financials'));

create or replace function public.pos_save_purchase_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(payload->>'id', '')::uuid;
  v_number text;
  v_item jsonb;
  v_part record;
  v_qty integer;
  v_cost numeric(14,2);
  v_total numeric(14,2) := 0;
  v_supplier uuid := nullif(payload->>'supplier_id', '')::uuid;
begin
  perform public.pos_require('manage_purchases');
  if not exists (select 1 from public.suppliers where id = v_supplier) then
    raise exception 'Supplier not found';
  end if;
  if jsonb_typeof(payload->'items') <> 'array' or jsonb_array_length(payload->'items') = 0 then
    raise exception 'Add at least one part to the purchase order';
  end if;

  if v_id is null then
    v_id := gen_random_uuid();
    v_number := public.pos_next_number('PO');
    insert into public.pos_purchase_orders (id, po_number, supplier_id, created_by)
    values (v_id, v_number, v_supplier, auth.uid());
  else
    select po_number into v_number from public.pos_purchase_orders
    where id = v_id and status = 'draft' for update;
    if not found then
      raise exception 'Only draft purchase orders can be edited';
    end if;
    delete from public.pos_purchase_order_items where purchase_order_id = v_id;
  end if;

  for v_item in select * from jsonb_array_elements(payload->'items') loop
    select * into v_part from public.inventory_parts where id = nullif(v_item->>'inventory_part_id', '')::uuid;
    if not found then
      raise exception 'Spare part not found in purchase order';
    end if;
    v_qty := nullif(v_item->>'quantity', '')::integer;
    v_cost := round(coalesce(nullif(v_item->>'unit_cost', '')::numeric, v_part.purchase_price, 0), 2);
    if v_qty is null or v_qty <= 0 or v_cost < 0 then
      raise exception 'Invalid quantity or cost for %', v_part.part_name;
    end if;
    insert into public.pos_purchase_order_items (purchase_order_id, inventory_part_id, description, quantity_ordered, unit_cost)
    values (v_id, v_part.id, v_part.part_name, v_qty, v_cost);
    v_total := v_total + v_qty * v_cost;
  end loop;

  update public.pos_purchase_orders
  set supplier_id = v_supplier,
      expected_date = nullif(payload->>'expected_date', '')::date,
      notes = nullif(btrim(payload->>'notes'), ''),
      total = v_total,
      updated_at = now()
  where id = v_id;

  return jsonb_build_object('id', v_id, 'po_number', v_number);
end;
$$;

create or replace function public.pos_set_purchase_order_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
begin
  perform public.pos_require('manage_purchases');
  select status into v_current from public.pos_purchase_orders where id = p_id for update;
  if not found then
    raise exception 'Purchase order not found';
  end if;
  if p_status = 'ordered' and v_current = 'draft' then
    null;
  elsif p_status = 'cancelled' and v_current in ('draft', 'ordered') then
    null;
  else
    raise exception 'Cannot change purchase order from % to %', v_current, p_status;
  end if;
  update public.pos_purchase_orders set status = p_status, updated_at = now() where id = p_id;
end;
$$;

-- items = [{ purchase_order_item_id, quantity, unit_cost? }]
create or replace function public.pos_receive_goods(
  p_purchase_order_id uuid, p_items jsonb, p_notes text, p_idempotency_key uuid,
  p_update_purchase_price boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po record;
  v_existing record;
  v_grn_id uuid := gen_random_uuid();
  v_grn text;
  v_item jsonb;
  v_line record;
  v_part record;
  v_qty integer;
  v_cost numeric(14,2);
  v_total numeric(14,2) := 0;
  v_count integer := 0;
begin
  perform public.pos_require('manage_purchases');
  if p_idempotency_key is null then
    raise exception 'idempotency_key is required';
  end if;
  select id, grn_number into v_existing from public.pos_goods_receipts where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('id', v_existing.id, 'grn_number', v_existing.grn_number, 'duplicate', true);
  end if;

  select * into v_po from public.pos_purchase_orders where id = p_purchase_order_id for update;
  if not found then
    raise exception 'Purchase order not found';
  end if;
  if v_po.status not in ('ordered', 'partially_received') then
    raise exception 'Goods can only be received against an ordered purchase order (current status: %)', v_po.status;
  end if;

  v_grn := public.pos_next_number('GRN');
  insert into public.pos_goods_receipts (id, grn_number, purchase_order_id, supplier_id, idempotency_key, notes, received_by)
  values (v_grn_id, v_grn, v_po.id, v_po.supplier_id, p_idempotency_key, nullif(btrim(p_notes), ''), auth.uid());

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_qty := coalesce(nullif(v_item->>'quantity', '')::integer, 0);
    if v_qty = 0 then
      continue;
    end if;
    if v_qty < 0 then
      raise exception 'Received quantity cannot be negative';
    end if;

    select * into v_line from public.pos_purchase_order_items
    where id = nullif(v_item->>'purchase_order_item_id', '')::uuid and purchase_order_id = v_po.id
    for update;
    if not found then
      raise exception 'Purchase order line not found';
    end if;
    if v_line.quantity_received + v_qty > v_line.quantity_ordered then
      raise exception 'Receiving % of % would exceed the ordered quantity (% already received of %)',
        v_qty, v_line.description, v_line.quantity_received, v_line.quantity_ordered;
    end if;
    v_cost := round(coalesce(nullif(v_item->>'unit_cost', '')::numeric, v_line.unit_cost), 2);

    select * into v_part from public.inventory_parts where id = v_line.inventory_part_id for update;
    update public.inventory_parts
    set quantity_in_stock = quantity_in_stock + v_qty,
        purchase_price = case when p_update_purchase_price then v_cost else purchase_price end,
        updated_at = now()
    where id = v_part.id;

    insert into public.stock_movements (
      inventory_part_id, movement_type, quantity, quantity_before, quantity_after, notes, created_by)
    values (
      v_part.id, 'stock_in', v_qty, v_part.quantity_in_stock, v_part.quantity_in_stock + v_qty,
      v_grn || ' against ' || v_po.po_number, auth.uid());

    update public.pos_purchase_order_items set quantity_received = quantity_received + v_qty where id = v_line.id;
    insert into public.pos_goods_receipt_items (goods_receipt_id, purchase_order_item_id, inventory_part_id, quantity, unit_cost)
    values (v_grn_id, v_line.id, v_part.id, v_qty, v_cost);

    v_total := v_total + v_qty * v_cost;
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'Enter a received quantity for at least one line';
  end if;

  update public.pos_goods_receipts set total = v_total where id = v_grn_id;
  update public.pos_purchase_orders
  set status = case
        when not exists (select 1 from public.pos_purchase_order_items
                         where purchase_order_id = v_po.id and quantity_received < quantity_ordered)
        then 'received' else 'partially_received' end,
      updated_at = now()
  where id = v_po.id;

  return jsonb_build_object('id', v_grn_id, 'grn_number', v_grn, 'total', v_total, 'duplicate', false);
end;
$$;

create or replace function public.pos_pay_supplier(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key uuid := nullif(payload->>'idempotency_key', '')::uuid;
  v_existing uuid;
  v_id uuid;
  v_supplier uuid := nullif(payload->>'supplier_id', '')::uuid;
  v_method text := payload->>'method';
  v_amount numeric(14,2) := round(nullif(payload->>'amount', '')::numeric, 2);
  v_session uuid := nullif(payload->>'register_session_id', '')::uuid;
  v_account uuid := coalesce(nullif(payload->>'account_id', '')::uuid, public.pos_account_for_method(payload->>'method'));
  v_name text;
begin
  perform public.pos_require('manage_purchases');
  if v_key is null then
    raise exception 'idempotency_key is required';
  end if;
  select id into v_existing from public.pos_supplier_payments where idempotency_key = v_key;
  if found then
    return jsonb_build_object('id', v_existing, 'duplicate', true);
  end if;
  -- Website schema uses suppliers.name; repo migration uses supplier_name.
  select coalesce(to_jsonb(s)->>'name', to_jsonb(s)->>'supplier_name') into v_name
  from public.suppliers s where s.id = v_supplier;
  if not found then
    raise exception 'Supplier not found';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if v_method not in ('cash', 'card', 'bank_transfer') then
    raise exception 'Invalid payment method';
  end if;
  if v_method = 'cash' and coalesce((payload->>'from_register')::boolean, true) then
    perform public.pos_assert_open_session(v_session);
  else
    v_session := null;
  end if;

  insert into public.pos_supplier_payments (
    supplier_id, purchase_order_id, amount, method, account_id, register_session_id, reference, notes,
    idempotency_key, paid_by)
  values (
    v_supplier, nullif(payload->>'purchase_order_id', '')::uuid, v_amount, v_method, v_account, v_session,
    nullif(btrim(payload->>'reference'), ''), nullif(btrim(payload->>'notes'), ''), v_key, auth.uid())
  returning id into v_id;

  if v_account is not null then
    insert into public.pos_account_transactions (account_id, amount, txn_type, memo, supplier_payment_id, created_by)
    values (v_account, -v_amount, 'supplier_payment', 'Payment to ' || v_name, v_id, auth.uid());
  end if;
  if v_session is not null then
    insert into public.pos_cash_movements (session_id, movement_type, amount, reason, supplier_payment_id, created_by)
    values (v_session, 'supplier_payment', -v_amount, 'Payment to ' || v_name, v_id, auth.uid());
  end if;

  return jsonb_build_object('id', v_id, 'duplicate', false);
end;
$$;

-- Supplier balance = value of goods received − payments made (POS records only).
create or replace view public.pos_supplier_balances
with (security_invoker = true) as
select
  s.id as supplier_id,
  coalesce(to_jsonb(s)->>'name', to_jsonb(s)->>'supplier_name') as supplier_name,
  coalesce(r.received, 0)::numeric(14,2) as total_received,
  coalesce(p.paid, 0)::numeric(14,2) as total_paid,
  (coalesce(r.received, 0) - coalesce(p.paid, 0))::numeric(14,2) as balance
from public.suppliers s
left join (select supplier_id, sum(total) as received from public.pos_goods_receipts group by supplier_id) r
  on r.supplier_id = s.id
left join (select supplier_id, sum(amount) as paid from public.pos_supplier_payments group by supplier_id) p
  on p.supplier_id = s.id;

-- ---------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------
create table if not exists public.pos_expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.pos_expense_categories (name) values
  ('Rent'), ('Electricity'), ('Water'), ('Telephone & Internet'), ('Staff Salaries'),
  ('Staff Advances'), ('Tools & Equipment'), ('Workshop Consumables'), ('Transport'),
  ('Repairs & Maintenance'), ('Marketing'), ('Bank Charges'), ('Other')
on conflict (name) do nothing;

create table if not exists public.pos_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_number text not null unique,
  category_id uuid not null references public.pos_expense_categories(id) on delete restrict,
  expense_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  description text not null,
  payee text,
  supplier_id uuid references public.suppliers(id) on delete set null,
  staff_profile_id uuid references public.profiles(id) on delete set null,
  technician_id uuid references public.technicians(id) on delete set null,
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'voided')),
  payment_method text check (payment_method in ('cash', 'card', 'bank_transfer')),
  account_id uuid references public.pos_accounts(id) on delete set null,
  register_session_id uuid references public.pos_register_sessions(id) on delete set null,
  paid_at timestamptz,
  paid_by uuid references auth.users(id) on delete set null,
  is_recurring boolean not null default false,
  recurrence text check (recurrence in ('weekly', 'monthly', 'yearly')),
  notes text,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text
);

create index if not exists pos_expenses_date_idx on public.pos_expenses (expense_date desc);

alter table public.pos_expense_categories enable row level security;
alter table public.pos_expenses enable row level security;

drop policy if exists "Active staff read expense categories" on public.pos_expense_categories;
create policy "Active staff read expense categories" on public.pos_expense_categories
  for select to authenticated using (public.is_active_staff());
drop policy if exists "Expense viewers read expenses" on public.pos_expenses;
create policy "Expense viewers read expenses" on public.pos_expenses
  for select to authenticated using (public.pos_has_permission('view_expenses'));

create or replace function public.pos_save_expense_category(p_id uuid, p_name text, p_is_active boolean)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
begin
  perform public.pos_require('create_expenses');
  if coalesce(btrim(p_name), '') = '' then
    raise exception 'Category name is required';
  end if;
  if v_id is null then
    insert into public.pos_expense_categories (name) values (btrim(p_name)) returning id into v_id;
  else
    update public.pos_expense_categories set name = btrim(p_name), is_active = coalesce(p_is_active, is_active)
    where id = v_id;
  end if;
  return v_id;
end;
$$;

-- Internal: pay an expense row (ledger + optional cash drawer).
create or replace function public.pos_post_expense_payment(
  p_expense_id uuid, p_method text, p_account_id uuid, p_session_id uuid, p_from_register boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exp record;
  v_account uuid := coalesce(p_account_id, public.pos_account_for_method(p_method));
  v_session uuid := p_session_id;
begin
  select * into v_exp from public.pos_expenses where id = p_expense_id for update;
  if v_exp.status <> 'unpaid' then
    raise exception 'Only unpaid expenses can be paid';
  end if;
  if p_method not in ('cash', 'card', 'bank_transfer') then
    raise exception 'Invalid payment method';
  end if;
  if p_method = 'cash' and coalesce(p_from_register, true) then
    perform public.pos_assert_open_session(v_session);
  else
    v_session := null;
  end if;

  update public.pos_expenses
  set status = 'paid', payment_method = p_method, account_id = v_account, register_session_id = v_session,
      paid_at = now(), paid_by = auth.uid()
  where id = p_expense_id;

  if v_account is not null then
    insert into public.pos_account_transactions (account_id, amount, txn_type, memo, expense_id, created_by)
    values (v_account, -v_exp.amount, 'expense', v_exp.expense_number || ' ' || v_exp.description, p_expense_id, auth.uid());
  end if;
  if v_session is not null then
    insert into public.pos_cash_movements (session_id, movement_type, amount, reason, expense_id, created_by)
    values (v_session, 'expense', -v_exp.amount, v_exp.expense_number || ' ' || v_exp.description, p_expense_id, auth.uid());
  end if;
end;
$$;

-- payload = { category_id, expense_date, amount, description, payee?, supplier_id?,
--             staff_profile_id?, technician_id?, is_recurring?, recurrence?, notes?,
--             pay_now?: boolean, payment_method?, account_id?, register_session_id?, from_register? }
create or replace function public.pos_create_expense(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_number text;
  v_amount numeric(14,2) := round(nullif(payload->>'amount', '')::numeric, 2);
begin
  perform public.pos_require('create_expenses');
  if v_amount is null or v_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if coalesce(btrim(payload->>'description'), '') = '' then
    raise exception 'Description is required';
  end if;
  if not exists (select 1 from public.pos_expense_categories where id = nullif(payload->>'category_id', '')::uuid) then
    raise exception 'Choose an expense category';
  end if;

  v_number := public.pos_next_number('EXP');
  insert into public.pos_expenses (
    expense_number, category_id, expense_date, amount, description, payee, supplier_id,
    staff_profile_id, technician_id, is_recurring, recurrence, notes, created_by)
  values (
    v_number, (payload->>'category_id')::uuid,
    coalesce(nullif(payload->>'expense_date', '')::date, (now() at time zone 'Asia/Colombo')::date),
    v_amount, btrim(payload->>'description'), nullif(btrim(payload->>'payee'), ''),
    nullif(payload->>'supplier_id', '')::uuid, nullif(payload->>'staff_profile_id', '')::uuid,
    nullif(payload->>'technician_id', '')::uuid, coalesce((payload->>'is_recurring')::boolean, false),
    nullif(payload->>'recurrence', ''), nullif(btrim(payload->>'notes'), ''), auth.uid())
  returning id into v_id;

  if coalesce((payload->>'pay_now')::boolean, false) then
    perform public.pos_post_expense_payment(
      v_id, payload->>'payment_method', nullif(payload->>'account_id', '')::uuid,
      nullif(payload->>'register_session_id', '')::uuid,
      coalesce((payload->>'from_register')::boolean, true));
  end if;

  return jsonb_build_object('id', v_id, 'expense_number', v_number);
end;
$$;

create or replace function public.pos_pay_expense(
  p_expense_id uuid, p_method text, p_account_id uuid, p_register_session_id uuid, p_from_register boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.pos_require('create_expenses');
  if not exists (select 1 from public.pos_expenses where id = p_expense_id) then
    raise exception 'Expense not found';
  end if;
  perform public.pos_post_expense_payment(p_expense_id, p_method, p_account_id, p_register_session_id, p_from_register);
end;
$$;

-- Voiding a paid expense posts a reversing ledger entry; nothing is deleted.
create or replace function public.pos_void_expense(p_expense_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exp record;
begin
  perform public.pos_require('manage_finance');
  if coalesce(length(btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required';
  end if;
  select * into v_exp from public.pos_expenses where id = p_expense_id for update;
  if not found or v_exp.status = 'voided' then
    raise exception 'Expense not found or already voided';
  end if;
  if v_exp.status = 'paid' and v_exp.account_id is not null then
    insert into public.pos_account_transactions (account_id, amount, txn_type, memo, expense_id, created_by)
    values (v_exp.account_id, v_exp.amount, 'adjustment',
            'Reversal of ' || v_exp.expense_number || ': ' || btrim(p_reason), p_expense_id, auth.uid());
  end if;
  update public.pos_expenses
  set status = 'voided', voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason)
  where id = p_expense_id;
end;
$$;
