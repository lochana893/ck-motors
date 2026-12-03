import { Link } from "react-router-dom";
import {
  AlertTriangle, Banknote, Boxes, CarFront, CheckCircle2, Clock, LayoutDashboard, Receipt, RefreshCw, TrendingDown, TrendingUp, Wallet, Wrench,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, fmtTime, money, num } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { allParts } from "@/lib/api";
import { PAY_METHOD_LABEL, type Expense, type Payment, type Sale } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, PageHeader, Spinner, StatCard } from "@/components/ui/Display";
import { BarChart } from "@/components/charts/BarChart";
import { SaleStatusBadge } from "../sales/SaleActions";

interface Summary {
  today: string;
  financials_visible: boolean;
  today_sales: number;
  today_sales_count: number;
  today_income: number;
  today_expenses: number | null;
  today_profit_estimate: number | null;
  month_sales: number;
  month_income: number;
  month_expenses: number | null;
  outstanding_balance: number;
  outstanding_count: number;
  workshop_in_progress: number;
  workshop_pending: number;
  workshop_ready: number;
  workshop_completed_month: number;
  low_stock_count: number;
  open_registers: { session_id: string; register_name: string; opened_at: string; expected_cash: number }[];
  sales_by_day: { day: string; total: number }[];
  income_vs_expense: { month: string; income: number; expense: number }[] | null;
}

export function DashboardPage() {
  const { can } = useAuth();
  const summary = useAsync(async () => throwIfError(await supabase.rpc("pos_dashboard_summary")) as Summary, []);
  const recent = useAsync(async () => {
    const [sales, payments, expenses, parts] = await Promise.all([
      supabase.from("pos_sales").select("*").order("created_at", { ascending: false }).limit(7),
      supabase.from("pos_payments").select("*, sale:pos_sales(invoice_number)").order("created_at", { ascending: false }).limit(7),
      can("view_expenses") ? supabase.from("pos_expenses").select("*").neq("status", "voided").order("created_at", { ascending: false }).limit(6) : Promise.resolve({ data: [], error: null }),
      allParts(false),
    ]);
    return {
      sales: throwIfError(sales) as Sale[],
      payments: throwIfError(payments) as (Payment & { sale: { invoice_number: string } | null })[],
      expenses: (expenses.data ?? []) as Expense[],
      lowStock: parts
        .filter((p) => p.quantity_in_stock <= p.minimum_stock_level)
        .sort((a, b) => a.quantity_in_stock - a.minimum_stock_level - (b.quantity_in_stock - b.minimum_stock_level))
        .slice(0, 8),
    };
  }, []);

  const s = summary.data;
  const reload = () => { summary.reload(); recent.reload(); };

  return (
    <div className="p-6">
      <PageHeader
        title="Dashboard"
        subtitle={s ? `Live figures for ${fmtDate(s.today)} · Asia/Colombo` : "Live business figures"}
        icon={<LayoutDashboard className="size-5" />}
        actions={<Button icon={<RefreshCw className="size-4" />} onClick={reload}>Refresh</Button>}
      />
      {summary.error && <ErrorBanner message={summary.error} onRetry={summary.reload} />}
      {summary.loading && !s ? <Spinner /> : s && (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard label="Today's sales" value={money(s.today_sales)} hint={`${s.today_sales_count} invoice${s.today_sales_count === 1 ? "" : "s"}`} icon={<TrendingUp className="size-4" />} tone="brand" />
            <StatCard label="Today's income" value={money(s.today_income)} hint="Payments received (net of refunds)" icon={<Wallet className="size-4" />} tone="ok" />
            {s.financials_visible ? (
              <>
                <StatCard label="Today's expenses" value={money(s.today_expenses)} hint="Recorded with today's date" icon={<TrendingDown className="size-4" />} tone="bad" />
                <StatCard label="Today's profit" value={money(s.today_profit_estimate)} hint="Sales − part costs − expenses" icon={<Receipt className="size-4" />} tone="info" estimate />
              </>
            ) : (
              <>
                <StatCard label="Month sales" value={money(s.month_sales)} icon={<TrendingUp className="size-4" />} />
                <StatCard label="Outstanding" value={money(s.outstanding_balance)} hint={`${s.outstanding_count} invoices`} icon={<AlertTriangle className="size-4" />} tone="warn" />
              </>
            )}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
            {s.financials_visible && <StatCard label="Month sales" value={money(s.month_sales)} hint={`Income ${money(s.month_income)}`} />}
            {s.financials_visible && <StatCard label="Month expenses" value={money(s.month_expenses)} />}
            {s.financials_visible && <StatCard label="Outstanding balances" value={money(s.outstanding_balance)} hint={`${s.outstanding_count} unpaid / partly paid`} tone="warn" icon={<AlertTriangle className="size-4" />} />}
            <StatCard label="Low-stock parts" value={String(s.low_stock_count)} hint={<Link to="/inventory?filter=low" className="underline">View parts</Link>} tone={s.low_stock_count ? "warn" : "ok"} icon={<Boxes className="size-4" />} />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard label="In workshop" value={String(s.workshop_in_progress)} hint="Checked in → quality check" icon={<CarFront className="size-4" />} tone="info" />
            <StatCard label="Pending jobs" value={String(s.workshop_pending)} hint="Draft / booked" icon={<Clock className="size-4" />} />
            <StatCard label="Ready for delivery" value={String(s.workshop_ready)} icon={<CheckCircle2 className="size-4" />} tone="ok" />
            <StatCard label="Delivered this month" value={String(s.workshop_completed_month)} icon={<Wrench className="size-4" />} />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Card title="Sales — last 14 days" subtitle="Invoice totals, voided sales excluded">
              {s.sales_by_day.every((d) => num(d.total) === 0) ? (
                <EmptyState title="No sales in the last 14 days" />
              ) : (
                <BarChart
                  series={[{ name: "Sales", color: "var(--ck-chart-1)" }]}
                  data={s.sales_by_day.map((d) => ({ label: d.day.slice(8, 10), detail: fmtDate(d.day), values: [num(d.total)] }))}
                />
              )}
            </Card>
            {s.income_vs_expense ? (
              <Card title="Income vs expenses — 6 months" subtitle="Payments received vs recorded expenses">
                {s.income_vs_expense.every((m) => !num(m.income) && !num(m.expense)) ? (
                  <EmptyState title="No income or expenses recorded yet" />
                ) : (
                  <BarChart
                    series={[{ name: "Income", color: "var(--ck-chart-1)" }, { name: "Expenses", color: "var(--ck-chart-2)" }]}
                    data={s.income_vs_expense.map((m) => ({
                      label: new Date(m.month + "-01T00:00:00").toLocaleDateString("en-GB", { month: "short" }),
                      detail: new Date(m.month + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
                      values: [num(m.income), num(m.expense)],
                    }))}
                  />
                )}
              </Card>
            ) : (
              <Card title="Cash register">
                <RegisterStatus s={s} />
              </Card>
            )}
          </div>
        </>
      )}

      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Card title="Recent sales" actions={<Link to="/sales" className="text-xs text-info underline">All sales</Link>} padded={false}>
          {recent.loading ? <Spinner /> : recent.error ? <div className="p-4"><ErrorBanner message={recent.error} /></div> : !recent.data?.sales.length ? <EmptyState title="No sales yet" /> : (
            <ul>
              {recent.data.sales.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 border-b border-line px-5 py-2.5 text-sm last:border-0">
                  <div><div className="font-medium">{x.invoice_number}</div><div className="text-xs text-muted">{x.customer_name || x.vehicle_registration || "Sale"} · {fmtTime(x.created_at)}</div></div>
                  <div className="text-right"><div className="tabular font-medium">{money(x.total)}</div><SaleStatusBadge status={x.status} /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent payments" padded={false}>
          {recent.loading ? <Spinner /> : !recent.data?.payments.length ? <EmptyState title="No payments yet" /> : (
            <ul>
              {recent.data.payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 border-b border-line px-5 py-2.5 text-sm last:border-0">
                  <div><div className="font-medium">{p.sale?.invoice_number}</div><div className="text-xs text-muted">{PAY_METHOD_LABEL[p.method]} · {fmtDateTime(p.created_at)}</div></div>
                  <span className={"tabular font-medium " + (num(p.amount) < 0 ? "text-bad" : "")}>{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="flex flex-col gap-5">
          {s && s.income_vs_expense && <Card title="Cash register"><RegisterStatus s={s} /></Card>}
          <Card title="Low stock" actions={<Link to="/inventory?filter=low" className="text-xs text-info underline">Inventory</Link>} padded={false}>
            {recent.loading ? <Spinner /> : !recent.data?.lowStock.length ? <EmptyState title="Stock levels are healthy" icon={<CheckCircle2 className="size-6" />} /> : (
              <ul>
                {recent.data.lowStock.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 border-b border-line px-5 py-2 text-sm last:border-0">
                    <div className="min-w-0"><div className="truncate font-medium">{p.part_name}</div><div className="text-xs text-muted">{p.part_number} · min {p.minimum_stock_level}</div></div>
                    <Badge tone={p.quantity_in_stock <= 0 ? "bad" : "warn"}>{p.quantity_in_stock} {p.unit}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {can("view_expenses") && (
            <Card title="Recent expenses" padded={false}>
              {recent.loading ? <Spinner /> : !recent.data?.expenses.length ? <EmptyState title="No expenses recorded" /> : (
                <ul>
                  {recent.data.expenses.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-3 border-b border-line px-5 py-2 text-sm last:border-0">
                      <div className="min-w-0"><div className="truncate font-medium">{e.description}</div><div className="text-xs text-muted">{fmtDate(e.expense_date)}</div></div>
                      <div className="text-right"><div className="tabular">{money(e.amount)}</div><Badge tone={e.status === "paid" ? "ok" : "warn"}>{e.status}</Badge></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function RegisterStatus({ s }: { s: Summary }) {
  if (!s.open_registers.length) {
    return (
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-warn"><AlertTriangle className="size-4" /> No register is open</div>
        <Link to="/register"><Button size="sm" variant="primary" icon={<Banknote className="size-4" />}>Open register</Button></Link>
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {s.open_registers.map((r) => (
        <li key={r.session_id} className="flex items-center justify-between text-sm">
          <div><div className="font-medium">{r.register_name}</div><div className="text-xs text-muted">Open since {fmtDateTime(r.opened_at)}</div></div>
          <div className="text-right"><div className="text-xs text-muted">Expected cash</div><div className="tabular font-semibold">{money(r.expected_cash)}</div></div>
        </li>
      ))}
    </ul>
  );
}
