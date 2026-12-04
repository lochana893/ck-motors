-- =====================================================================================
-- CK Motors POS — limited administrator tests (file 5). LOCAL / STAGING ONLY.
-- Run AFTER pos_rpc_tests.sql, in the same database (it reuses its test helpers and users).
-- =====================================================================================
\set QUIET on
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a2', 'admin2@test.local'),
  ('00000000-0000-0000-0000-0000000000a3', 'admin3@test.local');
insert into public.profiles (id, full_name, email, phone, role, status) values
  ('00000000-0000-0000-0000-0000000000a2', 'Second Admin', 'admin2@test.local', '0770000011', 'admin', 'active'),
  ('00000000-0000-0000-0000-0000000000a3', 'Third Admin', 'admin3@test.local', '0770000012', 'admin', 'active');

set role authenticated;
-- a1 = full admin, a2 = admin to be limited, a3 = another full admin
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
select test.ok(public.pos_is_admin(), 'second admin starts with full access');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a2', true, array['create_sales'])$$,
  'cannot limit your own account', 'admin cannot limit themselves');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.fails($$select public.pos_set_user_permissions('00000000-0000-0000-0000-0000000000a2', array['create_sales'])$$,
  'Limit the account first', 'cannot set permissions on a full admin');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000b1', true, array[]::text[])$$,
  'Only administrator accounts', 'cannot "limit" a staff account');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000c1', true, array[]::text[])$$,
  'Only administrator accounts', 'cannot "limit" a customer');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a2', true, array['fly_to_moon'])$$,
  'violates check constraint', 'unknown permission rejected');
select test.ok(not exists (select 1 from public.pos_admin_limits where user_id = '00000000-0000-0000-0000-0000000000a2'),
  'failed call left the admin unlimited');
select test.ok(public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a2', true, array['create_sales', 'view_dashboard']),
  'full admin limits second admin');
select test.ok((select count(*) from public.audit_logs where entity = 'pos_admin_limits' and action = 'insert') = 1,
  'limiting is written to the audit log');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
select test.ok(not public.pos_is_admin(), 'limited admin is not a full admin');
select test.ok(public.pos_my_permissions() = array['create_sales', 'view_dashboard'], 'limited admin has only granted permissions');
select test.ok(public.pos_has_permission('create_sales'), 'limited admin keeps a granted permission');
select test.ok(not public.pos_has_permission('void_sales'), 'limited admin lacks an ungranted permission');
select test.ok(public.pos_dashboard_summary()->>'today_expenses' is null, 'limited admin without view_financials does not see money totals');
select test.ok((select count(*) from public.pos_expenses) = 0, 'limited admin cannot read expenses (RLS)');
select test.ok((select count(*) from public.pos_account_transactions) = 0, 'limited admin cannot read ledger (RLS)');
select test.fails($$select public.pos_void_sale(current_setting('test.sale1')::uuid, 'test', null)$$,
  'Permission denied: void_sales', 'limited admin cannot void a sale');
select test.fails($$select public.pos_save_setting('business', '{}'::jsonb)$$,
  'Permission denied', 'limited admin cannot change settings');
select test.fails($$select public.pos_set_user_permissions('00000000-0000-0000-0000-0000000000a2', array['manage_finance'])$$,
  'Only an active admin', 'limited admin cannot grant themselves permissions');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a1', true, array[]::text[])$$,
  'Only a full administrator', 'limited admin cannot limit a full admin');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a2', false)$$,
  'Only a full administrator', 'limited admin cannot restore their own full access');
select test.fails($$delete from public.pos_admin_limits where user_id = auth.uid()$$,
  'permission denied', 'limited admin cannot delete their limit row directly');
select test.ok((select count(*) from public.pos_admin_limits) = 1, 'limited admin sees only their own limit row');
select test.ok((select count(*) from public.pos_user_permissions) = 2, 'limited admin sees only their own permissions');

-- full admin changes permissions of a limited admin
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.ok(public.pos_set_user_permissions('00000000-0000-0000-0000-0000000000a2', array['void_sales']) = array['void_sales'],
  'full admin edits limited admin permissions');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
select test.ok(public.pos_has_permission('void_sales') and not public.pos_has_permission('create_sales'), 'new permissions take effect');

-- inactive limited admin has nothing
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.profiles set status = 'inactive' where id = '00000000-0000-0000-0000-0000000000a2';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
set role authenticated;
select test.ok(cardinality(public.pos_my_permissions()) = 0 and not public.pos_has_permission('void_sales'), 'inactive limited admin has no permissions');
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.profiles set status = 'active' where id = '00000000-0000-0000-0000-0000000000a2';
set role authenticated;

-- restore
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.ok(not public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a2', false), 'full admin restores full access');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
select test.ok(public.pos_is_admin() and 'manage_users' = any(public.pos_my_permissions()), 'restored admin has every permission again');

-- never leave zero full admins: a3 limits a1, then a1 (now limited) cannot act; a3 cannot limit itself
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', false);
select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a1', true, array[]::text[]);
select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a2', true, array[]::text[]);
select test.ok(public.pos_is_admin(), 'the admin who limited others keeps full access');
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a3', true, array[]::text[])$$,
  'cannot limit your own account', 'last full admin cannot limit themselves');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select test.fails($$select public.pos_set_admin_limited('00000000-0000-0000-0000-0000000000a3', true, array[]::text[])$$,
  'Only a full administrator', 'limited admin cannot limit the last full admin');
-- deactivate-path guard: if the only full admin were inactive, limiting would leave no full admin
reset role;
select test.ok((select count(*) from public.profiles p where p.role = 'admin' and p.status = 'active'
  and not exists (select 1 from public.pos_admin_limits l where l.user_id = p.id)) = 1, 'exactly one full admin remains');
-- website data untouched: limited admins are still role admin in profiles
select test.ok((select count(*) from public.profiles where role = 'admin') = 3, 'profiles roles unchanged');
select 'ALL LIMITED ADMIN TESTS PASSED' as result;
