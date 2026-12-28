-- =====================================================================================
-- CK Motors POS — tests for file 6 (settlement discount). LOCAL / STAGING ONLY.
-- Run after pos_rpc_tests.sql on the same test database (it reuses its test users,
-- and the test.ok / test.fails helpers; it opens its own register).
-- =====================================================================================
\set QUIET on
reset role;
set role authenticated;

-- admin bills 41,000 on credit (like INV-2612-00007)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select public.pos_save_register(null, 'Discount Test Counter', true);
select set_config('test.session', public.pos_open_register((select id from public.pos_registers where name = 'Discount Test Counter'), 1000)::text, false);
select set_config('test.dsale', (public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'customer_id', '00000000-0000-0000-0000-0000000000c1',
  'items', jsonb_build_array(jsonb_build_object('line_type','service','description','Engine repair','quantity',1,'unit_price',41000)))))->>'sale_id', false);
select test.ok((select status = 'unpaid' and total = 41000 and balance = 41000 from public.pos_sales where id = current_setting('test.dsale')::uuid), 'credit sale 41000 unpaid');

-- permissions: cashier (b1) has record_payments but not apply_discounts
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select test.fails(format($$select public.pos_settle_sale(%L, 1000, 'regular customer', 'cash', 40000, null, %L, gen_random_uuid())$$,
  current_setting('test.dsale'), current_setting('test.session')), 'Permission denied: apply_discounts', 'cashier cannot give a settlement discount');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
select test.fails(format($$select public.pos_settle_sale(%L, 1000, 'regular customer', 'cash', 0, null, null, gen_random_uuid())$$,
  current_setting('test.dsale')), 'Permission denied', 'customer cannot give a discount');
reset role;
set role anon;
select test.fails(format($$select public.pos_settle_sale(%L, 1000, 'x', 'cash', 0, null, null, gen_random_uuid())$$,
  current_setting('test.dsale')), 'permission denied', 'anon cannot call pos_settle_sale');
select test.fails($$select * from public.pos_sale_discounts$$, 'permission denied', 'anon cannot read pos_sale_discounts');
reset role;
set role authenticated;

-- validation (admin)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.fails(format($$select public.pos_settle_sale(%L, 1000, '', 'cash', 40000, null, %L, gen_random_uuid())$$,
  current_setting('test.dsale'), current_setting('test.session')), 'reason is required', 'discount needs a reason');
select test.fails(format($$select public.pos_settle_sale(%L, -5, 'oops', 'cash', 100, null, %L, gen_random_uuid())$$,
  current_setting('test.dsale'), current_setting('test.session')), 'cannot be negative', 'negative discount refused');
select test.fails(format($$select public.pos_settle_sale(%L, 0, null, 'cash', 0, null, %L, gen_random_uuid())$$,
  current_setting('test.dsale'), current_setting('test.session')), 'payment amount or a discount', 'nothing to do refused');
select test.fails(format($$select public.pos_settle_sale(%L, 2000, 'too much', 'cash', 40000, null, %L, gen_random_uuid())$$,
  current_setting('test.dsale'), current_setting('test.session')), 'more than the outstanding balance', 'discount + payment over balance refused');
select test.fails(format($$select public.pos_settle_sale(%L, null, null, 'cash', 41001, null, %L, gen_random_uuid())$$,
  current_setting('test.dsale'), current_setting('test.session')), 'more than the outstanding balance', 'payment alone over balance refused');
select test.fails(format($$select public.pos_settle_sale(%L, 1000, 'no key', 'cash', 40000, null, %L, null)$$,
  current_setting('test.dsale'), current_setting('test.session')), 'idempotency_key is required', 'idempotency key required');
reset role;
select test.ok((select count(*) from public.pos_sale_discounts where sale_id = current_setting('test.dsale')::uuid) = 0, 'refused calls wrote no discount');
select test.ok((select total = 41000 and discount_total = 0 from public.pos_sales where id = current_setting('test.dsale')::uuid), 'refused calls left the invoice unchanged');

-- a failing payment rolls the discount back too (cash without an open register session)
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select set_config('test.cash_before', public.pos_register_expected_cash(current_setting('test.session')::uuid)::text, false);
do $$
begin
  perform public.pos_settle_sale(current_setting('test.dsale')::uuid, 1000, 'should roll back', 'cash', 40000, null, null, gen_random_uuid());
exception when others then
  raise notice 'pass: cash payment without a register session refused (error: %)', sqlerrm;
end $$;
reset role;
select test.ok((select total = 41000 and discount_total = 0 and paid_total = 0 from public.pos_sales where id = current_setting('test.dsale')::uuid)
  and (select count(*) from public.pos_sale_discounts where sale_id = current_setting('test.dsale')::uuid) = 0, 'discount rolled back with the failed payment');

-- the real case: 1,000 discount + 40,000 cash => paid
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select set_config('test.dkey', gen_random_uuid()::text, false);
select public.pos_settle_sale(current_setting('test.dsale')::uuid, 1000, 'Regular customer', 'cash', 40000, null,
  current_setting('test.session')::uuid, current_setting('test.dkey')::uuid);
select test.ok((public.pos_settle_sale(current_setting('test.dsale')::uuid, 1000, 'Regular customer', 'cash', 40000, null,
  current_setting('test.session')::uuid, current_setting('test.dkey')::uuid)->>'duplicate')::boolean, 'settlement is idempotent');
reset role;
select test.ok((select subtotal = 41000 and discount_total = 1000 and total = 40000 and paid_total = 40000 and balance = 0 and status = 'paid'
  from public.pos_sales where id = current_setting('test.dsale')::uuid), 'invoice paid: subtotal 41000 - discount 1000 = total 40000');
select test.ok((select count(*) = 1 and sum(amount) = 1000 and min(reason) = 'Regular customer' and min(created_by::text) = '00000000-0000-0000-0000-0000000000a1'
  from public.pos_sale_discounts where sale_id = current_setting('test.dsale')::uuid), 'one discount row with who and why');
select test.ok((select count(*) = 1 and sum(amount) = 40000 from public.pos_payments where sale_id = current_setting('test.dsale')::uuid), 'one payment of 40000 (no duplicate)');
select test.ok(public.pos_register_expected_cash(current_setting('test.session')::uuid) = current_setting('test.cash_before')::numeric + 40000, 'drawer went up by 40000 only');
select test.ok((select count(*) >= 1 from public.audit_logs where entity = 'pos_sale_discounts'), 'discount written to audit_logs');
select test.ok((select sum(line_total) = 41000 from public.pos_sale_items where sale_id = current_setting('test.dsale')::uuid), 'item lines still total 41000');

-- nothing more can be taken on a paid invoice
set role authenticated;
select test.fails(format($$select public.pos_settle_sale(%L, 1, 'again', 'cash', 0, null, null, gen_random_uuid())$$,
  current_setting('test.dsale')), 'more than the outstanding balance', 'no discount on a paid invoice');

-- discount only (no payment) on another credit sale; then pay the rest
select set_config('test.dsale2', (public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'customer_id', '00000000-0000-0000-0000-0000000000c1',
  'items', jsonb_build_array(jsonb_build_object('line_type','service','description','Wash','quantity',1,'unit_price',5000)))))->>'sale_id', false);
select public.pos_settle_sale(current_setting('test.dsale2')::uuid, 500, 'Promotion', null, 0, null, null, gen_random_uuid());
reset role;
select test.ok((select total = 4500 and balance = 4500 and status = 'unpaid' from public.pos_sales where id = current_setting('test.dsale2')::uuid), 'discount only: still unpaid, balance 4500');
set role authenticated;
select public.pos_settle_sale(current_setting('test.dsale2')::uuid, 0, null, 'bank_transfer', 4500, 'TT-7', null, gen_random_uuid());
reset role;
select test.ok((select status = 'paid' and balance = 0 from public.pos_sales where id = current_setting('test.dsale2')::uuid), 'payment-only path settles the rest');

-- full discount (write-off) makes it paid with nothing taken
set role authenticated;
select set_config('test.dsale3', (public.pos_create_sale(jsonb_build_object('idempotency_key', gen_random_uuid(),
  'customer_id', '00000000-0000-0000-0000-0000000000c1',
  'items', jsonb_build_array(jsonb_build_object('line_type','service','description','Check','quantity',1,'unit_price',800)))))->>'sale_id', false);
select public.pos_settle_sale(current_setting('test.dsale3')::uuid, 800, 'Free check for loyal customer', null, 0, null, null, gen_random_uuid());
reset role;
select test.ok((select status = 'paid' and total = 0 and balance = 0 from public.pos_sales where id = current_setting('test.dsale3')::uuid), 'full discount: paid with total 0');

-- void after a discount still works and refunds what was paid
set role authenticated;
select public.pos_void_sale(current_setting('test.dsale2')::uuid, 'Billed to wrong customer', current_setting('test.session')::uuid);
reset role;
select test.ok((select status = 'voided' from public.pos_sales where id = current_setting('test.dsale2')::uuid)
  and (select count(*) = 1 from public.pos_sale_discounts where sale_id = current_setting('test.dsale2')::uuid), 'void after discount works; discount row kept');

-- rows can't be edited or deleted from the app
set role authenticated;
do $$ begin update public.pos_sale_discounts set amount = 1; exception when others then raise notice 'pass: update blocked (error: %)', sqlerrm; end $$;
do $$ begin delete from public.pos_sale_discounts; exception when others then raise notice 'pass: delete blocked (error: %)', sqlerrm; end $$;
reset role;
select test.ok((select count(*) = 3 and min(amount) = 500 from public.pos_sale_discounts), 'discount rows cannot be changed or deleted by clients');
