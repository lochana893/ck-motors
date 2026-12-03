-- =====================================================================================
-- CK Motors POS — database tests. LOCAL / STAGING ONLY. Never run against production:
-- it inserts test users, parts and sales.
--
-- Run:  psql -v ON_ERROR_STOP=1 -d <local_test_db> -f pos_rpc_tests.sql
-- Every assertion raises an exception on failure, so a clean run = all tests passed.
-- =====================================================================================
\set QUIET on
reset role;
create schema if not exists test;

create or replace function test.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'FAILED: %', label;
  end if;
  raise notice 'pass: %', label;
end $$;

create or replace function test.fails(sql text, pattern text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if sqlerrm ilike '%' || pattern || '%' then
      raise notice 'pass: % (error: %)', label, sqlerrm;
      return;
    end if;
    raise exception 'FAILED: % — wrong error: %', label, sqlerrm;
  end;
  raise exception 'FAILED: % — expected an error matching "%"', label, pattern;
end $$;

grant usage on schema test to anon, authenticated;
grant execute on all functions in schema test to anon, authenticated;

-- ---------------------------------------------------------------- seed (as postgres)
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'cashier@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'noperm@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'inactive@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'customer@test.local');
insert into public.profiles (id, full_name, email, phone, role, status) values
  ('00000000-0000-0000-0000-0000000000a1', 'Test Admin', 'admin@test.local', '0770000001', 'admin', 'active'),
  ('00000000-0000-0000-0000-0000000000b1', 'Test Cashier', 'cashier@test.local', '0770000002', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000000b2', 'No Perm Staff', 'noperm@test.local', '0770000003', 'staff', 'active'),
  ('00000000-0000-0000-0000-0000000000b3', 'Inactive Staff', 'inactive@test.local', '0770000004', 'staff', 'inactive'),
  ('00000000-0000-0000-0000-0000000000c1', 'Test Customer', 'customer@test.local', '0770000005', 'customer', 'active');
insert into public.pos_user_permissions (user_id, permission) values
  ('00000000-0000-0000-0000-0000000000b1', 'create_sales'),
  ('00000000-0000-0000-0000-0000000000b1', 'record_payments'),
  ('00000000-0000-0000-0000-0000000000b3', 'create_sales'),
  ('00000000-0000-0000-0000-0000000000b3', 'view_dashboard');
insert into public.vehicles (id, user_id, registration_number, brand, model) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000c1', 'WP CAB-1234', 'Toyota', 'Aqua');
insert into public.suppliers (id, supplier_name) values ('00000000-0000-0000-0000-00000000e001', 'Lanka Auto Parts');
insert into public.inventory_parts (id, part_name, part_number, selling_price, purchase_price, quantity_in_stock, minimum_stock_level) values
  ('00000000-0000-0000-0000-00000000f001', 'Oil Filter', 'OF-100', 1500, 1000, 10, 3),
  ('00000000-0000-0000-0000-00000000f002', 'Brake Pad Set', 'BP-200', 6500, 4800, 2, 2);

-- ---------------------------------------------------------------- anon / customer
set role anon;
select test.fails($$select * from public.pos_sales$$, 'permission denied', 'anon cannot read pos_sales');
select test.fails($$select public.pos_create_sale('{}'::jsonb)$$, 'permission denied', 'anon cannot call pos_create_sale');

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid()))$$,
  'Permission denied: create_sales', 'customer cannot create sales');
select test.ok((select count(*) from public.pos_sales) = 0, 'customer sees no POS sales (RLS)');
select test.fails($$insert into public.pos_sales (invoice_number, idempotency_key, subtotal, total, status, cashier_id)
  values ('X', gen_random_uuid(), 0, 0, 'paid', auth.uid())$$, 'permission denied', 'direct insert into pos_sales blocked');
select test.fails($$select public.pos_post_payment(gen_random_uuid(), 'X', 'payment', 'cash', 1, null, null, null)$$,
  'permission denied', 'internal pos_post_payment not callable');
select test.fails($$select public.pos_next_number('INV')$$, 'permission denied', 'internal pos_next_number not callable');
-- RLS makes a customer's inventory update a silent no-op; verified below.
update public.inventory_parts set quantity_in_stock = 999;
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 10, 'customer update of inventory had no effect');

-- ---------------------------------------------------------------- inactive / no-permission staff
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b3', false);
select test.fails($$select public.pos_dashboard_summary()$$, 'Permission denied', 'inactive staff denied even with grants');
select test.ok(cardinality(public.pos_my_permissions()) = 0, 'inactive staff has no effective permissions');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
select test.fails($$select public.pos_dashboard_summary()$$, 'Permission denied: view_dashboard', 'staff without view_dashboard denied');
select test.fails($$select public.pos_set_user_permissions('00000000-0000-0000-0000-0000000000b2', array['manage_users'])$$,
  'Only an active admin', 'staff cannot grant themselves permissions');

-- ---------------------------------------------------------------- admin opens register
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.ok('manage_users' = any(public.pos_my_permissions()), 'admin has all permissions');
select set_config('test.session', public.pos_open_register((select id from public.pos_registers where name = 'Main Counter'), 5000)::text, false);
select test.fails($$select public.pos_open_register((select id from public.pos_registers where name = 'Main Counter'), 100)$$,
  'already open', 'cannot open the same register twice');
select test.ok(public.pos_register_expected_cash(current_setting('test.session')::uuid) = 5000, 'expected cash = opening float');

-- ---------------------------------------------------------------- cashier sale
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select set_config('test.key1', gen_random_uuid()::text, false);
select set_config('test.sale1', (public.pos_create_sale(jsonb_build_object(
  'idempotency_key', current_setting('test.key1'),
  'customer_id', '00000000-0000-0000-0000-0000000000c1',
  'vehicle_id', '00000000-0000-0000-0000-00000000d001',
  'register_session_id', current_setting('test.session'),
  'items', jsonb_build_array(
     jsonb_build_object('line_type', 'part', 'inventory_part_id', '00000000-0000-0000-0000-00000000f001', 'quantity', 2),
     jsonb_build_object('line_type', 'service', 'description', 'Oil change labour', 'quantity', 1, 'unit_price', 2000)),
  'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 5000))))->>'sale_id'), false);

select test.ok((select total from public.pos_sales where id = current_setting('test.sale1')::uuid) = 5000, 'sale total computed server-side = 5000');
select test.ok((select status from public.pos_sales where id = current_setting('test.sale1')::uuid) = 'paid', 'sale status paid');
select test.ok((select invoice_number from public.pos_sales where id = current_setting('test.sale1')::uuid) ~ '^INV-\d{4}-00001$', 'invoice number generated by database');
select test.ok((select vehicle_registration from public.pos_sales where id = current_setting('test.sale1')::uuid) = 'WP CAB-1234', 'vehicle registration copied from vehicle');
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 8, 'stock deducted 10 -> 8');
select test.ok((select count(*) from public.stock_movements where notes like 'POS sale INV-%' and movement_type = 'manual_stock_out') = 1, 'stock movement written');
select test.ok((select unit_cost from public.pos_sale_items where sale_id = current_setting('test.sale1')::uuid and line_type = 'part') = 1000, 'cost snapshot stored for profit');
select test.ok(public.pos_register_expected_cash(current_setting('test.session')::uuid) = 10000, 'cash drawer expected = 5000 + 5000');
select test.ok((select count(*) from public.audit_logs where entity = 'pos_sales') >= 1, 'audit log written for sale');

-- idempotency
set role authenticated;
select test.ok((public.pos_create_sale(jsonb_build_object(
  'idempotency_key', current_setting('test.key1'),
  'items', jsonb_build_array(jsonb_build_object('line_type', 'part', 'inventory_part_id', '00000000-0000-0000-0000-00000000f001', 'quantity', 5))
))->>'duplicate')::boolean, 'same idempotency key returns the original sale');
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 8, 'duplicate submit did not change stock');
select test.ok((select count(*) from public.pos_sales) = 1, 'duplicate submit did not create a second sale');

-- permission-gated line edits
set role authenticated;
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',1,'unit_price',100))))$$,
  'Permission denied: change_prices', 'cashier cannot change price');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(), 'order_discount', 100,
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',1))))$$,
  'Permission denied: apply_discounts', 'cashier cannot discount');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'items', jsonb_build_array(jsonb_build_object('line_type','custom','description','Misc','quantity',1,'unit_price',10))))$$,
  'Permission denied: custom_lines', 'cashier cannot add custom line');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'customer_id', '00000000-0000-0000-0000-0000000000c1',
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f002','quantity',3))))$$,
  'Insufficient stock', 'cannot oversell stock');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',1.5))))$$,
  'whole numbers', 'fractional part quantity rejected');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(), 'register_session_id', current_setting('test.session'),
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',1)),
  'payments', jsonb_build_array(jsonb_build_object('method','cash','amount',2000))))$$,
  'exceed the sale total', 'overpayment rejected');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',1)),
  'payments', jsonb_build_array(jsonb_build_object('method','cash','amount',1500))))$$,
  'Open the cash register', 'cash sale without open register rejected');
select test.fails($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(), 'customer_name', 'Walk in',
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',1))))$$,
  'walk-in name and phone', 'credit sale needs identifiable customer');
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 8, 'failed sales rolled back stock');

-- partial walk-in sale + later payment
set role authenticated;
select set_config('test.sale2', (public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'customer_name', 'Nimal Perera', 'customer_phone', '0711234567', 'vehicle_registration', 'sp bbc-5678',
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f002','quantity',1)),
  'payments', jsonb_build_array(jsonb_build_object('method','card','amount',2000,'reference','AUTH123'))))->>'sale_id'), false);
select test.ok((select status = 'partial' and balance = 4500 and vehicle_registration = 'SP BBC-5678' from public.pos_sales where id = current_setting('test.sale2')::uuid), 'partial sale balance 4500');
select test.fails(format($$select public.pos_add_payment(%L, 'card', 5000, null, null, gen_random_uuid())$$, current_setting('test.sale2')),
  'more than the outstanding balance', 'cannot overpay balance');
select set_config('test.pkey', gen_random_uuid()::text, false);
select public.pos_add_payment(current_setting('test.sale2')::uuid, 'bank_transfer', 4500, 'TT-99', null, current_setting('test.pkey')::uuid);
select test.ok((public.pos_add_payment(current_setting('test.sale2')::uuid, 'bank_transfer', 4500, 'TT-99', null, current_setting('test.pkey')::uuid)->>'duplicate')::boolean, 'payment idempotent');
select test.ok((select status = 'paid' and balance = 0 from public.pos_sales where id = current_setting('test.sale2')::uuid), 'sale fully paid after payment');

-- void
select test.fails(format($$select public.pos_void_sale(%L, 'customer changed mind', %L)$$, current_setting('test.sale1'), current_setting('test.session')),
  'Permission denied: void_sales', 'cashier cannot void');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.fails(format($$select public.pos_void_sale(%L, '', %L)$$, current_setting('test.sale1'), current_setting('test.session')),
  'reason is required', 'void requires reason');
select public.pos_void_sale(current_setting('test.sale1')::uuid, 'Wrong vehicle billed', current_setting('test.session')::uuid);
select test.ok((select status = 'voided' and paid_total = 0 from public.pos_sales where id = current_setting('test.sale1')::uuid), 'sale voided');
select test.fails(format($$select public.pos_void_sale(%L, 'again please', %L)$$, current_setting('test.sale1'), current_setting('test.session')),
  'already voided', 'cannot void twice');
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 10, 'void restored stock 8 -> 10');
select test.ok((select count(*) from public.pos_payments where sale_id = current_setting('test.sale1')::uuid and payment_kind = 'refund' and amount = -5000) = 1, 'refund row recorded (original kept)');
select test.ok(public.pos_register_expected_cash(current_setting('test.session')::uuid) = 5000, 'cash refund reduced drawer to 5000');

-- ---------------------------------------------------------------- workshop billing via existing RPC
set role authenticated;
select set_config('test.sr', (select id::text from public.create_service_record_with_parts(
  jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000c1', 'vehicle_id', '00000000-0000-0000-0000-00000000d001',
                     'services_performed', 'Full service', 'labour_cost', 3000, 'additional_cost', 500, 'discount', 200),
  jsonb_build_array(jsonb_build_object('inventory_part_id', '00000000-0000-0000-0000-00000000f001', 'part_name', 'Oil Filter', 'quantity', 1, 'unit_price', 1500)))), false);
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 9, 'website RPC deducted service part 10 -> 9');
set role authenticated;
select set_config('test.sale3', (public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'service_record_id', current_setting('test.sr'), 'register_session_id', current_setting('test.session'),
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f001','quantity',5)),
  'payments', jsonb_build_array(jsonb_build_object('method','cash','amount',4800))))->>'sale_id'), false);
select test.ok((select total = 4800 and status = 'paid' and customer_id = '00000000-0000-0000-0000-0000000000c1' from public.pos_sales where id = current_setting('test.sale3')::uuid),
  'workshop invoice total = service record total (3000+1500+500-200)');
select test.ok((select bool_and(line_type = 'service_record') and count(*) = 3 from public.pos_sale_items where sale_id = current_setting('test.sale3')::uuid), 'client items ignored; lines built from service record');
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'OF-100') = 9, 'workshop billing did NOT deduct stock again');
set role authenticated;
select test.fails(format($$select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(), 'service_record_id', %L))$$, current_setting('test.sr')),
  'already been billed', 'service record cannot be billed twice');

-- ---------------------------------------------------------------- register cash in/out + close
select public.pos_register_cash_movement(current_setting('test.session')::uuid, 'cash_out', 1000, 'Bought tea and lunch');
select test.fails(format($$select public.pos_register_cash_movement(%L, 'cash_in', 100, '')$$, current_setting('test.session')),
  'reason is required', 'cash movement needs reason');
select test.ok(public.pos_register_expected_cash(current_setting('test.session')::uuid) = 8800, 'expected = 5000 + 4800 - 1000');
select test.ok((public.pos_close_register(current_setting('test.session')::uuid, 8700, 'Short 100')->>'variance')::numeric = -100, 'close register variance -100');
select test.fails(format($$select public.pos_register_cash_movement(%L, 'cash_in', 100, 'late')$$, current_setting('test.session')),
  'not open', 'closed session rejects cash movements');
select test.ok((public.pos_register_summary(current_setting('test.session')::uuid)->>'sales_count')::int = 1, 'Z report counts non-voided session sales');

-- ---------------------------------------------------------------- stock adjustment
select test.fails($$select public.pos_adjust_stock('00000000-0000-0000-0000-00000000f002', 'manual_stock_out', 5, 'damaged')$$,
  'below zero', 'stock cannot go negative');
select public.pos_adjust_stock('00000000-0000-0000-0000-00000000f002', 'adjustment', 4, 'Stock count');
reset role;
select test.ok((select quantity_in_stock from public.inventory_parts where part_number = 'BP-200') = 4, 'adjustment set counted stock');

-- ---------------------------------------------------------------- purchase order → GRN → supplier payment
set role authenticated;
select set_config('test.po', (public.pos_save_purchase_order(jsonb_build_object('supplier_id', '00000000-0000-0000-0000-00000000e001',
  'items', jsonb_build_array(jsonb_build_object('inventory_part_id', '00000000-0000-0000-0000-00000000f002', 'quantity', 10, 'unit_cost', 4700)))))->>'id', false);
select test.fails(format($$select public.pos_receive_goods(%L, '[]', null, gen_random_uuid())$$, current_setting('test.po')),
  'ordered purchase order', 'cannot receive against a draft PO');
select public.pos_set_purchase_order_status(current_setting('test.po')::uuid, 'ordered');
select set_config('test.poi', (select id::text from public.pos_purchase_order_items where purchase_order_id = current_setting('test.po')::uuid), false);
select public.pos_receive_goods(current_setting('test.po')::uuid, jsonb_build_array(jsonb_build_object('purchase_order_item_id', current_setting('test.poi'), 'quantity', 6)), null, gen_random_uuid(), true);
select test.ok((select status from public.pos_purchase_orders where id = current_setting('test.po')::uuid) = 'partially_received', 'PO partially received');
select test.fails(format($$select public.pos_receive_goods(%L, jsonb_build_array(jsonb_build_object('purchase_order_item_id', %L, 'quantity', 5)), null, gen_random_uuid())$$,
  current_setting('test.po'), current_setting('test.poi')), 'exceed the ordered quantity', 'cannot over-receive');
select public.pos_receive_goods(current_setting('test.po')::uuid, jsonb_build_array(jsonb_build_object('purchase_order_item_id', current_setting('test.poi'), 'quantity', 4)), null, gen_random_uuid(), false);
select test.ok((select status from public.pos_purchase_orders where id = current_setting('test.po')::uuid) = 'received', 'PO fully received');
reset role;
select test.ok((select quantity_in_stock = 14 and purchase_price = 4700 from public.inventory_parts where part_number = 'BP-200'), 'stock 4 + 10 = 14, cost updated');
set role authenticated;
select public.pos_pay_supplier(jsonb_build_object('idempotency_key', gen_random_uuid(), 'supplier_id', '00000000-0000-0000-0000-00000000e001',
  'amount', 20000, 'method', 'bank_transfer', 'reference', 'BOC-1'));
select test.ok((select balance from public.pos_supplier_balances where supplier_id = '00000000-0000-0000-0000-00000000e001') = 27000, 'supplier balance 47000 - 20000');

-- ---------------------------------------------------------------- expenses + accounts
select set_config('test.exp', (public.pos_create_expense(jsonb_build_object(
  'category_id', (select id from public.pos_expense_categories where name = 'Electricity'),
  'amount', 12500, 'description', 'CEB bill November')))->>'id', false);
select test.ok((select status from public.pos_expenses where id = current_setting('test.exp')::uuid) = 'unpaid', 'new expense defaults to unpaid');
select test.fails(format($$select public.pos_pay_expense(%L, 'cash', null, null, true)$$, current_setting('test.exp')),
  'Open the cash register', 'cash expense from register needs open session');
select public.pos_pay_expense(current_setting('test.exp')::uuid, 'bank_transfer', null, null, false);
select public.pos_void_expense(current_setting('test.exp')::uuid, 'Entered twice');
select test.ok((select balance from public.pos_account_balances where name = 'Bank Account') = 4500 - 20000 - 12500 + 12500,
  'bank balance: +4500 sale, -20000 supplier, -12500 expense, +12500 reversal');
select public.pos_transfer_funds((select id from public.pos_accounts where name = 'Cash Drawer'), (select id from public.pos_accounts where name = 'Bank Account'), 3000, 'Bank deposit');
select test.ok((select balance from public.pos_account_balances where name = 'Bank Account') = -12500, 'transfer reflected in balance');

-- ---------------------------------------------------------------- quotation → sale
select set_config('test.qt', (public.pos_save_quotation(jsonb_build_object('customer_id', '00000000-0000-0000-0000-0000000000c1',
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f002','quantity',1)))))->>'id', false);
select public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(), 'quotation_id', current_setting('test.qt'),
  'customer_id', '00000000-0000-0000-0000-0000000000c1',
  'items', jsonb_build_array(jsonb_build_object('line_type','part','inventory_part_id','00000000-0000-0000-0000-00000000f002','quantity',1))));
select test.ok((select status from public.pos_quotations where id = current_setting('test.qt')::uuid) = 'converted', 'quotation marked converted');

-- ---------------------------------------------------------------- dashboard + permissions admin
select test.ok((public.pos_dashboard_summary()->>'financials_visible')::boolean, 'admin dashboard shows financials');
select test.ok((public.pos_dashboard_summary()->>'outstanding_count')::int = 1, 'dashboard outstanding count');
select test.ok(jsonb_array_length(public.pos_dashboard_summary()->'sales_by_day') = 14, 'dashboard 14-day series');
select public.pos_set_user_permissions('00000000-0000-0000-0000-0000000000b2', array['view_dashboard']);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
select test.ok(public.pos_dashboard_summary()->>'today_expenses' is null, 'staff without view_financials does not see expenses');
select test.ok((select count(*) from public.pos_expenses) = 0, 'staff without view_expenses cannot read expenses (RLS)');
select test.ok((select count(*) from public.pos_account_transactions) = 0, 'staff without view_financials cannot read ledger (RLS)');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.fails($$select public.pos_set_user_permissions('00000000-0000-0000-0000-0000000000c1', array['view_dashboard'])$$,
  'only be assigned to staff', 'cannot grant POS permissions to customers');
reset role;
select 'ALL POS DATABASE TESTS PASSED' as result;
