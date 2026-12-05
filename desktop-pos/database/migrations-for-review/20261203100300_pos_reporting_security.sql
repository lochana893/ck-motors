-- =====================================================================================
-- CK Motors POS — 4/4 Reporting functions, audit triggers, grants
-- REVIEW ONLY. Requires 1/4, 2/4 and 3/4.
-- =====================================================================================

-- ---------------------------------------------------------------------------
-- Register (Z report) summary
-- Non-cash payments are attributed to a session by time window (single-counter setup).
-- ---------------------------------------------------------------------------
create or replace function public.pos_register_summary(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_s record;
  v_result jsonb;
begin
  if not public.is_active_staff() then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  select rs.*, r.name as register_name,
         po.full_name as opened_by_name, pc.full_name as closed_by_name
  into v_s
  from public.pos_register_sessions rs
  join public.pos_registers r on r.id = rs.register_id
  left join public.profiles po on po.id = rs.opened_by
  left join public.profiles pc on pc.id = rs.closed_by
  where rs.id = p_session_id;
  if not found then
    raise exception 'Register session not found';
  end if;

  select jsonb_build_object(
    'session_id', v_s.id,
    'register_name', v_s.register_name,
    'status', v_s.status,
    'opened_at', v_s.opened_at,
    'opened_by_name', v_s.opened_by_name,
    'closed_at', v_s.closed_at,
    'closed_by_name', v_s.closed_by_name,
    'opening_float', v_s.opening_float,
    'expected_cash', coalesce(v_s.expected_cash, public.pos_register_expected_cash(v_s.id)),
    'counted_cash', v_s.counted_cash,
    'variance', v_s.variance,
    'closing_notes', v_s.closing_notes,
    'cash_by_type', coalesce((
      select jsonb_object_agg(movement_type, total) from (
        select movement_type, sum(amount) as total from public.pos_cash_movements
        where session_id = v_s.id group by movement_type) x), '{}'::jsonb),
    'payments_by_method', coalesce((
      select jsonb_object_agg(method, total) from (
        select method, sum(amount) as total from public.pos_payments
        where created_at >= v_s.opened_at and created_at <= coalesce(v_s.closed_at, now())
          and (method <> 'cash' or register_session_id = v_s.id)
        group by method) y), '{}'::jsonb),
    'sales_count', (select count(*) from public.pos_sales
                    where register_session_id = v_s.id and status <> 'voided'),
    'sales_total', (select coalesce(sum(total), 0) from public.pos_sales
                    where register_session_id = v_s.id and status <> 'voided'),
    'voided_count', (select count(*) from public.pos_sales
                     where register_session_id = v_s.id and status = 'voided'),
    'discount_total', (select coalesce(sum(discount_total), 0) from public.pos_sales
                       where register_session_id = v_s.id and status <> 'voided')
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard summary (all figures from real rows; Asia/Colombo dates)
-- Expense / profit figures are returned only to users with view_financials.
-- ---------------------------------------------------------------------------
create or replace function public.pos_dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Colombo')::date;
  v_month_start date := date_trunc('month', (now() at time zone 'Asia/Colombo'))::date;
  v_fin boolean := public.pos_has_permission('view_financials');
  v_today_sales numeric; v_today_count integer; v_today_income numeric; v_today_cogs numeric;
  v_today_exp numeric; v_month_sales numeric; v_month_exp numeric; v_month_income numeric;
begin
  perform public.pos_require('view_dashboard');

  select coalesce(sum(total), 0), count(*) into v_today_sales, v_today_count
  from public.pos_sales
  where status <> 'voided' and (created_at at time zone 'Asia/Colombo')::date = v_today;

  select coalesce(sum(amount), 0) into v_today_income from public.pos_payments
  where (created_at at time zone 'Asia/Colombo')::date = v_today;

  select coalesce(sum(i.quantity * coalesce(i.unit_cost, 0)), 0) into v_today_cogs
  from public.pos_sale_items i join public.pos_sales s on s.id = i.sale_id
  where s.status <> 'voided' and (s.created_at at time zone 'Asia/Colombo')::date = v_today;

  select coalesce(sum(amount), 0) into v_today_exp from public.pos_expenses
  where status <> 'voided' and expense_date = v_today;

  select coalesce(sum(total), 0) into v_month_sales from public.pos_sales
  where status <> 'voided' and (created_at at time zone 'Asia/Colombo')::date >= v_month_start;

  select coalesce(sum(amount), 0) into v_month_income from public.pos_payments
  where (created_at at time zone 'Asia/Colombo')::date >= v_month_start;

  select coalesce(sum(amount), 0) into v_month_exp from public.pos_expenses
  where status <> 'voided' and expense_date >= v_month_start;

  return jsonb_build_object(
    'as_of', now(),
    'today', v_today,
    'financials_visible', v_fin,
    'today_sales', v_today_sales,
    'today_sales_count', v_today_count,
    'today_income', v_today_income,
    'today_expenses', case when v_fin then v_today_exp end,
    'today_profit_estimate', case when v_fin then v_today_sales - v_today_cogs - v_today_exp end,
    'month_sales', v_month_sales,
    'month_income', v_month_income,
    'month_expenses', case when v_fin then v_month_exp end,
    'outstanding_balance', (select coalesce(sum(balance), 0) from public.pos_sales where status in ('partial', 'unpaid')),
    'outstanding_count', (select count(*) from public.pos_sales where status in ('partial', 'unpaid')),
    'workshop_in_progress', (select count(*) from public.job_cards
       where status in ('checked_in', 'inspection', 'diagnosing', 'waiting_approval', 'repairing', 'cleaning', 'quality_check')),
    'workshop_pending', (select count(*) from public.job_cards where status in ('draft', 'booked')),
    'workshop_ready', (select count(*) from public.job_cards where status = 'ready'),
    'workshop_completed_month', (select count(*) from public.job_cards
       where status = 'delivered' and (updated_at at time zone 'Asia/Colombo')::date >= v_month_start),
    'low_stock_count', (select count(*) from public.inventory_parts
       where is_active and quantity_in_stock <= minimum_stock_level),
    'open_registers', (select coalesce(jsonb_agg(jsonb_build_object(
         'session_id', rs.id, 'register_name', r.name, 'opened_at', rs.opened_at,
         'expected_cash', public.pos_register_expected_cash(rs.id))), '[]'::jsonb)
       from public.pos_register_sessions rs join public.pos_registers r on r.id = rs.register_id
       where rs.status = 'open'),
    'sales_by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'total', coalesce(x.total, 0)) order by d.day), '[]'::jsonb)
       from generate_series(v_today - 13, v_today, interval '1 day') as d(day)
       left join (select (created_at at time zone 'Asia/Colombo')::date as day, sum(total) as total
                  from public.pos_sales where status <> 'voided'
                    and (created_at at time zone 'Asia/Colombo')::date >= v_today - 13
                  group by 1) x on x.day = d.day::date),
    'income_vs_expense', case when v_fin then (
       select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'),
                'income', coalesce(i.total, 0), 'expense', coalesce(e.total, 0)) order by m.month), '[]'::jsonb)
       from generate_series(date_trunc('month', v_month_start - interval '5 months'), v_month_start, interval '1 month') as m(month)
       left join (select date_trunc('month', created_at at time zone 'Asia/Colombo') as month, sum(amount) as total
                  from public.pos_payments group by 1) i on i.month = m.month
       left join (select date_trunc('month', expense_date) as month, sum(amount) as total
                  from public.pos_expenses where status <> 'voided' group by 1) e on e.month = m.month)
       end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit (reuses the website's existing write_audit_log trigger function)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'pos_sales', 'pos_payments', 'pos_register_sessions', 'pos_expenses', 'pos_expense_categories',
    'pos_purchase_orders', 'pos_goods_receipts', 'pos_supplier_payments', 'pos_user_permissions',
    'pos_settings', 'pos_accounts', 'pos_registers', 'pos_quotations']
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit_log', t);
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.write_audit_log()',
      t || '_audit_log', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: tables are read-only to the app (RLS decides which rows); all writes go
-- through the functions above. Internal helpers are not callable by clients.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'pos_user_permissions', 'pos_settings', 'pos_number_sequences', 'pos_accounts',
    'pos_account_transactions', 'pos_registers', 'pos_register_sessions', 'pos_cash_movements',
    'pos_sales', 'pos_sale_items', 'pos_payments', 'pos_quotations', 'pos_quotation_items',
    'pos_purchase_orders', 'pos_purchase_order_items', 'pos_goods_receipts', 'pos_goods_receipt_items',
    'pos_supplier_payments', 'pos_expense_categories', 'pos_expenses']
  loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    if t <> 'pos_number_sequences' then
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;
end;
$$;

revoke all on public.pos_account_balances, public.pos_supplier_balances from anon, authenticated;
grant select on public.pos_account_balances, public.pos_supplier_balances to authenticated;

-- Internal helpers: no client access at all.
revoke all on function public.pos_next_number(text) from public, anon, authenticated;
revoke all on function public.pos_post_payment(uuid, text, text, text, numeric, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.pos_post_expense_payment(uuid, text, uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.pos_assert_open_session(uuid) from public, anon, authenticated;
revoke all on function public.pos_account_for_method(text) from public, anon, authenticated;
revoke all on function public.pos_require(text) from public, anon, authenticated;

-- Client-callable functions: signed-in users only (each checks permissions itself).
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.pos_is_admin()',
    'public.pos_has_permission(text)',
    'public.pos_my_permissions()',
    'public.pos_set_user_permissions(uuid, text[])',
    'public.pos_save_setting(text, jsonb)',
    'public.pos_save_account(jsonb)',
    'public.pos_transfer_funds(uuid, uuid, numeric, text)',
    'public.pos_save_register(uuid, text, boolean)',
    'public.pos_open_register(uuid, numeric)',
    'public.pos_register_cash_movement(uuid, text, numeric, text)',
    'public.pos_register_expected_cash(uuid)',
    'public.pos_close_register(uuid, numeric, text)',
    'public.pos_register_summary(uuid)',
    'public.pos_sale_status(numeric, numeric)',
    'public.pos_create_sale(jsonb)',
    'public.pos_add_payment(uuid, text, numeric, text, uuid, uuid)',
    'public.pos_void_sale(uuid, text, uuid)',
    'public.pos_save_quotation(jsonb)',
    'public.pos_set_quotation_status(uuid, text)',
    'public.pos_adjust_stock(uuid, text, integer, text)',
    'public.pos_save_purchase_order(jsonb)',
    'public.pos_set_purchase_order_status(uuid, text)',
    'public.pos_receive_goods(uuid, jsonb, text, uuid, boolean)',
    'public.pos_pay_supplier(jsonb)',
    'public.pos_save_expense_category(uuid, text, boolean)',
    'public.pos_create_expense(jsonb)',
    'public.pos_pay_expense(uuid, text, uuid, uuid, boolean)',
    'public.pos_void_expense(uuid, text)',
    'public.pos_dashboard_summary()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
