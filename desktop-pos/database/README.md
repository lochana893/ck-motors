# CK Motors POS — database changes (FOR REVIEW)

The desktop POS needs new database objects. **None of them have been applied to any
Supabase project.** They live here, outside `supabase/migrations/`, on purpose so that
`supabase db push` cannot pick them up by accident.

## What the files do

Apply in this order. Every file is additive: `create table if not exists`, new `pos_*`
functions and views, and new policies on the new tables only. No existing table,
column, policy, trigger or function used by the website is altered, dropped or
truncated, and no existing row is changed.

| Order | File | Contents |
|---|---|---|
| 1 | `20261203100000_pos_foundation.sql` | Permissions (`pos_user_permissions`, `pos_has_permission`, `pos_require`), settings, document numbering (`pos_next_number`), financial accounts and the account ledger, cash registers and sessions, audit triggers on the new tables |
| 2 | `20261203100100_pos_sales.sql` | Sales, sale items, payments, refunds/voids, quotations. `pos_create_sale` (idempotency key, server-side prices, stock check, stock movement and ledger posting in one transaction), `pos_add_payment`, `pos_void_sale`, `pos_save_quotation` |
| 3 | `20261203100200_pos_purchasing_expenses.sql` | Purchase orders and goods receipts (`pos_receive_goods`), supplier payments, expenses and expense categories (`pos_create_expense`, `pos_pay_expense`, `pos_void_expense`), stock adjustments (`pos_adjust_stock`), fund transfers, `pos_supplier_balances` view |
| 4 | `20261203100300_pos_reporting_security.sql` | `pos_dashboard_summary`, `pos_register_summary`, `pos_my_permissions`, `pos_set_user_permissions`, grants (`execute` to `authenticated` only, revoked from `anon` and `public`) |
| 5 | `20261204100000_pos_limited_admins.sql` | Limited administrators: new table `pos_admin_limits` and function `pos_set_admin_limited`; replaces `pos_is_admin`, `pos_has_permission`, `pos_my_permissions` and `pos_set_user_permissions` (same signatures) so a limited admin gets only the permissions ticked for them |
| 6 | `20261228100000_pos_settlement_discount.sql` | Discount when an unpaid invoice is settled: new append-only table `pos_sale_discounts` and new function `pos_settle_sale` (discount and/or payment in one transaction). Nothing existing is replaced |

### Limited administrators (file 5)

A full admin can limit another admin in **Staff & Permissions → Limit access**. The database enforces:
- only a full admin can limit or unlimit an admin, or change a limited admin's permissions;
- nobody can limit their own account, so the admin doing it always stays a full admin;
- changes are serialised with a lock, and the function refuses any change that would leave
  no active full admin;
- every change is written to `audit_logs`.

**What it does not restrict:** a limited admin still has `role = 'admin'` in `profiles`, so the
website's own RLS (customers, bookings, job cards, inventory, audit logs, the website admin panel,
`/api/admin/users`) still treats them as an admin. The POS hides screens they have no permission
for, and every `pos_*` money and stock function refuses them. To keep someone out of the website
admin area as well, give them the **staff** role instead. Restricting admins on the website would
mean changing website RLS, which has not been done.

### Discount when settling an unpaid invoice (file 6)

In **Sales History → invoice → Record payment**, someone with the *Apply discounts* permission can
enter a discount and a reason. `pos_settle_sale` then, in one transaction:
- checks the discount plus the payment is not more than the balance, and that a reason is given;
- writes one row to `pos_sale_discounts` (amount, reason, who, when) and to `audit_logs`;
- raises the invoice's `discount_total` and lowers its `total` by the discount (item lines and
  `subtotal` stay as they were, so the invoice prints Subtotal − Discount = Total);
- takes the payment through the existing `pos_add_payment` (if any part fails, nothing is saved).

Discount rows can't be changed or deleted from the app; voiding the invoice still works as before.
Until file 6 is applied the app keeps working: Record payment without a discount is unchanged, and
a discount shows "needs POS database file 6". Tests: `tests/pos_settlement_discount_tests.sql`
(run after `tests/pos_rpc_tests.sql`, staging only).

File 5 can be applied later than 1–4. Until it is applied, every admin keeps full access and the
POS shows "To limit what an administrator can do, apply POS database file 5".

All money and stock writes go through `SECURITY DEFINER` functions that:
- check the caller is an **active** admin or staff member with the right POS permission;
- take a row lock on each part before checking and decrementing stock (stock never goes negative);
- write financial rows as append-only. Corrections are voids or reversals, never updates or deletes;
- record who did what in `audit_logs` via the existing `write_audit_log()` trigger function.

The renderer never writes to `pos_sales`, `pos_account_ledger`, `stock_movements` or
`inventory_parts.quantity` directly. The new tables have **no** insert, update or delete policies.

## How to apply (when you approve)

1. **Back up first.** In the Supabase dashboard go to Database → Backups, or run
   `pg_dump` with a direct connection.
2. **Use a staging project first.** Create a branch or a copy of the production schema,
   then apply the files in order with
   `psql "$STAGING_DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <file>`
   (`--single-transaction` makes a failing file roll back completely; the files do not
   contain their own BEGIN/COMMIT).
   In the Supabase SQL editor, add `begin;` at the top and `commit;` at the end.
3. Run the tests on **staging only** (see below).
4. Install the POS on one computer, connect it to staging, and run one sale, one void
   and one register close end-to-end.
5. Only then apply the same files to production, in the same order, the same way (one transaction per file).
6. In the POS, sign in as an admin and grant permissions to staff (Staff & Permissions).
   Until then, non-admin staff see only what the website already lets them see.

### Verification queries (after applying)

```sql
-- New objects exist
select count(*) from pg_proc where proname like 'pos\_%';               -- 36 (35 before file 5)
select table_name from information_schema.tables where table_name like 'pos\_%' order by 1;
-- RLS is on for every new table
select relname, relrowsecurity from pg_class where relname like 'pos\_%' and relkind = 'r';
-- anon cannot execute POS functions
select has_function_privilege('anon', 'public.pos_create_sale(jsonb)', 'execute');   -- false
-- No existing website table was touched: compare with your pre-migration dump
```

## Tests

`tests/pos_rpc_tests.sql` contains 77 assertions. `tests/pos_limited_admin_tests.sql` adds 34 more for
file 5 (run it right after `pos_rpc_tests.sql`, in the same database, after applying the files). It covers sales, idempotent retries,
stock locking and the no-negative-stock rule, voids and refunds, register open, cash
movements and close, purchase receiving, expenses, transfers, permission denials and
the inactive-staff block.
**It inserts test users and data, so never run it against production.**

```bash
psql "$LOCAL_OR_STAGING_DB_URL" -v ON_ERROR_STOP=1 -f desktop-pos/database/tests/pos_rpc_tests.sql
```

```bash
psql "$LOCAL_OR_STAGING_DB_URL" -v ON_ERROR_STOP=1 -f desktop-pos/database/tests/pos_limited_admin_tests.sql
```

A clean run prints `ALL POS DATABASE TESTS PASSED`. It passed on two local Postgres 16
schemas:
1. the repo's `supabase/migrations` plus stubs for dashboard-created tables;
2. the same schema reshaped to match the **live website code**, with `inventory_parts.sku`,
   `category_id`, `notes` and `suppliers.name` (see the next section).

## Schema drift found during inspection (please check)

The repo migration defines `inventory_parts.part_number`, `inventory_parts.category`
and `suppliers.supplier_name`. The website code, however, reads and writes
`inventory_parts.sku`, `inventory_parts.category_id` (linked to `inventory_categories`),
`inventory_parts.notes` and `suppliers.name`, so production was probably changed in the
dashboard. The POS handles both shapes:
- the app detects at sign-in which columns exist (`src/lib/schema.ts`);
- the SQL reads either name via `to_jsonb(row)->>'sku'` / `'part_number'`.

Running `\d inventory_parts` and `\d suppliers` on production before applying would confirm this.

## Existing security observations (NOT changed — for your decision)

I found these while inspecting. The POS does not rely on them, and per your
instructions I did not change any website policy:

1. `create_service_record_with_parts` is not `SECURITY DEFINER`. It runs as the
   caller, so it depends on table policies. That is fine today, but keep it in mind
   when tightening RLS.
2. The `service_records` insert policy allows `user_id = auth.uid()`. A signed-in
   customer may be able to insert service records for themselves.
3. Several staff policies check `role in ('admin','staff')` but not `status = 'active'`,
   so a deactivated staff account could still read or write. (The POS functions do check `status`.)
4. The `suppliers` and `inventory_parts` policies allow every staff member full write
   access. The POS adds its own `manage_inventory` / `manage_suppliers` checks in the
   UI, but the database still allows writes from the website or the API.

## Accounting notes

- Financial accounts (Cash drawer, Bank, etc.) start with the opening balance you enter
  once when you create each account. No balance is guessed.
- **Existing website payments are not linked to the new POS ledger.** You asked that
  this not happen automatically. The POS ledger starts from the day you start using it.
- Existing expenses (if any) are never marked as paid automatically.
