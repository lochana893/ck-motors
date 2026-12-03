import { useMemo, useState } from "react";
import clsx from "clsx";
import { BarChart3, Download, FileDown, Printer } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { allParts, listExpenseCategories, listSuppliers, listTechnicians, partsByIds, profilesByIds } from "@/lib/api";
import { toCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, lkDateOf, lkRangeToUtc, money, num, round2, titleCase } from "@/lib/format";
import type { Permission } from "@/lib/permissions";
import { supabase } from "@/lib/supabase";
import { PAY_METHOD_LABEL, type Expense, type JobCard, type Payment, type PayMethod, type RegisterSession, type Sale, type SaleItem } from "@/lib/types";
import { tableReportHtml } from "@/print/documents";
import { usePrint } from "@/print/usePrint";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, Notice, PageHeader, Spinner } from "@/components/ui/Display";
import { DateRangePicker, presetRange, type DateRange } from "@/components/ui/Toolbar";

type Cell = string | number | null;
interface Col { header: string; kind?: "money" | "num" | "text" | "pct" }
interface Result { columns: Col[]; rows: Cell[][]; totals?: Cell[]; note?: string; estimate?: boolean }
interface ReportDef { key: string; group: string; title: string; description: string; perm?: Permission; range: boolean; run: (r: DateRange) => Promise<Result> }

// ---------------------------------------------------------------- data helpers

/** Pages through PostgREST's 1000-row limit. */
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, max = 50000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const res = await build(from, from + 999);
    if (res.error) throw new Error(res.error.message);
    const rows = (res.data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

function salesIn(r: DateRange) {
  const { gte, lt } = lkRangeToUtc(r.from, r.to);
  return fetchAll<Sale>((a, b) => supabase.from("pos_sales").select("*").gte("created_at", gte).lt("created_at", lt).order("created_at").range(a, b));
}
async function itemsFor(saleIds: string[]): Promise<SaleItem[]> {
  const out: SaleItem[] = [];
  for (let i = 0; i < saleIds.length; i += 200) {
    out.push(...(throwIfError(await supabase.from("pos_sale_items").select("*").in("sale_id", saleIds.slice(i, i + 200))) as SaleItem[]));
  }
  return out;
}
const sum = <T,>(rows: T[], f: (r: T) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
const live = (s: Sale) => s.status !== "voided";

function salesGrouped(keyOf: (s: Sale) => string, label: string) {
  return async (r: DateRange): Promise<Result> => {
    const sales = await salesIn(r);
    const groups = new Map<string, Sale[]>();
    for (const s of sales) {
      const k = keyOf(s);
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    const rows = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, g]) => {
      const l = g.filter(live);
      return [k, l.length, sum(l, (s) => num(s.subtotal)), sum(l, (s) => num(s.discount_total)), sum(l, (s) => num(s.total)), sum(l, (s) => num(s.paid_total)), sum(l, (s) => num(s.balance)), g.length - l.length];
    });
    const l = sales.filter(live);
    return {
      columns: [{ header: label }, { header: "Invoices", kind: "num" }, { header: "Gross", kind: "money" }, { header: "Discounts", kind: "money" }, { header: "Net sales", kind: "money" }, { header: "Paid", kind: "money" }, { header: "Outstanding", kind: "money" }, { header: "Voided", kind: "num" }],
      rows,
      totals: ["Total", l.length, sum(l, (s) => num(s.subtotal)), sum(l, (s) => num(s.discount_total)), sum(l, (s) => num(s.total)), sum(l, (s) => num(s.paid_total)), sum(l, (s) => num(s.balance)), sales.length - l.length],
      note: "Voided invoices are excluded from the amounts. Outstanding is the balance still unpaid today on invoices issued in the period.",
    };
  };
}

// ---------------------------------------------------------------- report definitions

const REPORTS: ReportDef[] = [
  { key: "sales_daily", group: "Sales", title: "Daily sales", description: "Invoices, discounts, net sales and collections per day.", perm: "view_reports", range: true, run: salesGrouped((s) => lkDateOf(s.created_at), "Date") },
  { key: "sales_monthly", group: "Sales", title: "Monthly sales", description: "Sales summary per month (use “This year” for an annual view).", perm: "view_reports", range: true, run: salesGrouped((s) => lkDateOf(s.created_at).slice(0, 7), "Month") },
  {
    key: "sales_items", group: "Sales", title: "Sales by item", description: "Quantities and revenue for each part and service sold.", perm: "view_reports", range: true,
    run: async (r) => {
      const sales = (await salesIn(r)).filter(live);
      const items = await itemsFor(sales.map((s) => s.id));
      const g = new Map<string, { name: string; type: string; qty: number; revenue: number; cost: number | null }>();
      for (const i of items) {
        const k = i.inventory_part_id ?? `${i.line_type}:${i.description.toLowerCase()}`;
        const cur = g.get(k) ?? { name: i.description, type: i.line_type, qty: 0, revenue: 0, cost: 0 };
        cur.qty += num(i.quantity);
        cur.revenue = round2(cur.revenue + num(i.line_total));
        cur.cost = cur.cost === null || i.unit_cost === null ? (i.line_type === "part" ? null : cur.cost) : round2(cur.cost + num(i.unit_cost) * num(i.quantity));
        g.set(k, cur);
      }
      const rows = [...g.values()].sort((a, b) => b.revenue - a.revenue).map((x) => [x.name, titleCase(x.type), x.qty, x.revenue, x.cost, x.cost !== null && x.revenue > 0 ? round2(((x.revenue - x.cost) / x.revenue) * 100) : null]);
      return {
        columns: [{ header: "Item" }, { header: "Type" }, { header: "Qty", kind: "num" }, { header: "Revenue", kind: "money" }, { header: "Cost", kind: "money" }, { header: "Margin %", kind: "pct" }],
        rows, totals: ["Total", "", "", sum([...g.values()], (x) => x.revenue), "", ""],
        note: "Revenue is after line discounts (invoice-level discounts are not split across items). Cost is the part cost price recorded at the time of sale.",
      };
    },
  },
  {
    key: "payment_methods", group: "Sales", title: "Payment methods", description: "Money received and refunded by cash, card and bank transfer.", perm: "view_reports", range: true,
    run: async (r) => {
      const { gte, lt } = lkRangeToUtc(r.from, r.to);
      const pays = await fetchAll<Payment>((a, b) => supabase.from("pos_payments").select("*").gte("created_at", gte).lt("created_at", lt).range(a, b));
      const rows = (["cash", "card", "bank_transfer"] as PayMethod[]).map((m) => {
        const p = pays.filter((x) => x.method === m);
        const rec = p.filter((x) => x.payment_kind === "payment");
        const ref = p.filter((x) => x.payment_kind === "refund");
        return [PAY_METHOD_LABEL[m], rec.length, sum(rec, (x) => num(x.amount)), sum(ref, (x) => -num(x.amount)), sum(p, (x) => num(x.amount))];
      });
      return { columns: [{ header: "Method" }, { header: "Payments", kind: "num" }, { header: "Received", kind: "money" }, { header: "Refunded", kind: "money" }, { header: "Net", kind: "money" }], rows, totals: ["Total", pays.filter((x) => x.payment_kind === "payment").length, sum(rows, (x) => x[2] as number), sum(rows, (x) => x[3] as number), sum(rows, (x) => x[4] as number)] };
    },
  },
  {
    key: "register", group: "Sales", title: "Cash register sessions", description: "Opening float, expected and counted cash, and variances.", perm: "view_reports", range: true,
    run: async (r) => {
      const { gte, lt } = lkRangeToUtc(r.from, r.to);
      const sessions = throwIfError(await supabase.from("pos_register_sessions").select("*, register:pos_registers(name)").gte("opened_at", gte).lt("opened_at", lt).order("opened_at")) as (RegisterSession & { register: { name: string } | null })[];
      const people = await profilesByIds(sessions.flatMap((s) => [s.opened_by, s.closed_by ?? ""]));
      return {
        columns: [{ header: "Register" }, { header: "Opened" }, { header: "Opened by" }, { header: "Closed" }, { header: "Float", kind: "money" }, { header: "Expected", kind: "money" }, { header: "Counted", kind: "money" }, { header: "Variance", kind: "money" }],
        rows: sessions.map((s) => [s.register?.name ?? "—", fmtDateTime(s.opened_at), people.get(s.opened_by)?.full_name ?? "—", s.closed_at ? fmtDateTime(s.closed_at) : "Open", num(s.opening_float), s.expected_cash, s.counted_cash, s.variance]),
        totals: ["Total", "", "", "", "", "", "", sum(sessions, (s) => num(s.variance))],
      };
    },
  },
  {
    key: "outstanding", group: "Customers", title: "Outstanding invoices (aging)", description: "Unpaid balances grouped by age.", perm: "view_reports", range: false,
    run: async () => {
      const sales = throwIfError(await supabase.from("pos_sales").select("*").in("status", ["unpaid", "partial"]).gt("balance", 0).order("created_at")) as Sale[];
      const people = await profilesByIds(sales.map((s) => s.customer_id ?? ""));
      const age = (s: Sale) => Math.floor((Date.now() - new Date(s.created_at).getTime()) / 86_400_000);
      const bucket = (d: number) => (d <= 7 ? "0–7 days" : d <= 30 ? "8–30 days" : d <= 60 ? "31–60 days" : "Over 60 days");
      return {
        columns: [{ header: "Invoice" }, { header: "Date" }, { header: "Customer" }, { header: "Phone" }, { header: "Age" }, { header: "Total", kind: "money" }, { header: "Balance", kind: "money" }],
        rows: sales.map((s) => [s.invoice_number, fmtDate(s.created_at), (s.customer_id ? people.get(s.customer_id)?.full_name : s.customer_name) ?? "—", (s.customer_id ? people.get(s.customer_id)?.phone : s.customer_phone) ?? "", bucket(age(s)), num(s.total), num(s.balance)]),
        totals: ["Total", "", "", "", "", "", sum(sales, (s) => num(s.balance))],
      };
    },
  },
  {
    key: "customers", group: "Customers", title: "Customer sales", description: "Sales, payments and balances per customer.", perm: "view_reports", range: true,
    run: async (r) => {
      const sales = (await salesIn(r)).filter(live);
      const people = await profilesByIds(sales.map((s) => s.customer_id ?? ""));
      const g = new Map<string, { name: string; phone: string; n: number; total: number; paid: number; bal: number }>();
      for (const s of sales) {
        const k = s.customer_id ?? `walkin:${(s.customer_phone ?? s.customer_name ?? "walk-in").toLowerCase()}`;
        const cur = g.get(k) ?? { name: (s.customer_id ? people.get(s.customer_id)?.full_name : s.customer_name) || "Walk-in", phone: (s.customer_id ? people.get(s.customer_id)?.phone : s.customer_phone) ?? "", n: 0, total: 0, paid: 0, bal: 0 };
        cur.n += 1; cur.total = round2(cur.total + num(s.total)); cur.paid = round2(cur.paid + num(s.paid_total)); cur.bal = round2(cur.bal + num(s.balance));
        g.set(k, cur);
      }
      const rows = [...g.values()].sort((a, b) => b.total - a.total);
      return { columns: [{ header: "Customer" }, { header: "Phone" }, { header: "Invoices", kind: "num" }, { header: "Sales", kind: "money" }, { header: "Paid", kind: "money" }, { header: "Balance", kind: "money" }], rows: rows.map((x) => [x.name, x.phone, x.n, x.total, x.paid, x.bal]), totals: ["Total", "", sales.length, sum(rows, (x) => x.total), sum(rows, (x) => x.paid), sum(rows, (x) => x.bal)] };
    },
  },
  {
    key: "expenses", group: "Finance", title: "Expenses by category", description: "Expense totals per category (by expense date).", perm: "view_expenses", range: true,
    run: async (r) => {
      const [exps, cats] = await Promise.all([fetchAll<Expense>((a, b) => supabase.from("pos_expenses").select("*").gte("expense_date", r.from).lte("expense_date", r.to).neq("status", "voided").range(a, b)), listExpenseCategories()]);
      const rows = cats.map((c) => {
        const e = exps.filter((x) => x.category_id === c.id);
        return [c.name, e.length, sum(e.filter((x) => x.status === "paid"), (x) => num(x.amount)), sum(e.filter((x) => x.status === "unpaid"), (x) => num(x.amount)), sum(e, (x) => num(x.amount))];
      }).filter((x) => (x[1] as number) > 0).sort((a, b) => (b[4] as number) - (a[4] as number));
      return { columns: [{ header: "Category" }, { header: "Count", kind: "num" }, { header: "Paid", kind: "money" }, { header: "Unpaid", kind: "money" }, { header: "Total", kind: "money" }], rows, totals: ["Total", exps.length, sum(rows, (x) => x[2] as number), sum(rows, (x) => x[3] as number), sum(rows, (x) => x[4] as number)], note: "Voided expenses are excluded." };
    },
  },
  {
    key: "pnl", group: "Finance", title: "Profit & loss (estimate)", description: "Net sales minus cost of parts sold and expenses.", perm: "view_financials", range: true,
    run: async (r) => {
      const sales = (await salesIn(r)).filter(live);
      const items = await itemsFor(sales.map((s) => s.id));
      const exps = await fetchAll<Expense>((a, b) => supabase.from("pos_expenses").select("*").gte("expense_date", r.from).lte("expense_date", r.to).neq("status", "voided").range(a, b));
      const cats = await listExpenseCategories();
      const revenue = sum(sales, (s) => num(s.total));
      const cogs = sum(items.filter((i) => i.line_type === "part"), (i) => num(i.unit_cost) * num(i.quantity));
      const wsItems = items.filter((i) => i.line_type === "service_record");
      const gross = round2(revenue - cogs);
      const expenseRows = cats.map((c) => [c.name, sum(exps.filter((e) => e.category_id === c.id), (e) => num(e.amount))] as [string, number]).filter(([, v]) => v > 0);
      const totalExp = sum(exps, (e) => num(e.amount));
      return {
        estimate: true,
        columns: [{ header: "Line" }, { header: "Amount", kind: "money" }],
        rows: [
          ["Net sales (after discounts)", revenue],
          ["Cost of parts sold at POS", -cogs],
          ["Gross profit", gross],
          ...expenseRows.map(([n, v]) => [`Expense – ${n}`, -v] as Cell[]),
          ["Total expenses", -totalExp],
        ],
        totals: ["Net profit (estimate)", round2(gross - totalExp)],
        note: `Estimate only. Cost of parts uses the cost price recorded at the time of sale. Parts used on workshop jobs billed from service records (${wsItems.length} lines) were deducted by the website and their cost is not included. Expenses are counted by expense date, paid or unpaid. Supplier purchases are stock, not expenses.`,
      };
    },
  },
  {
    key: "inventory", group: "Inventory", title: "Inventory valuation", description: "Stock on hand at cost and selling price.", perm: "view_reports", range: false,
    run: async () => {
      const parts = (await allParts(false)).sort((a, b) => a.part_name.localeCompare(b.part_name));
      const rows = parts.map((p) => [p.part_name, p.part_number ?? "", p.category, p.quantity_in_stock, num(p.purchase_price), round2(p.quantity_in_stock * num(p.purchase_price)), round2(p.quantity_in_stock * num(p.selling_price))]);
      return { columns: [{ header: "Part" }, { header: "Code" }, { header: "Category" }, { header: "Qty", kind: "num" }, { header: "Unit cost", kind: "money" }, { header: "Value (cost)", kind: "money" }, { header: "Value (selling)", kind: "money" }], rows, totals: ["Total", "", "", sum(parts, (p) => p.quantity_in_stock), "", sum(rows, (x) => x[5] as number), sum(rows, (x) => x[6] as number)] };
    },
  },
  {
    key: "low_stock", group: "Inventory", title: "Low stock", description: "Active parts at or below their minimum level.", perm: "view_reports", range: false,
    run: async () => {
      const [parts, sups] = await Promise.all([allParts(false), listSuppliers(false)]);
      const low = parts.filter((p) => p.quantity_in_stock <= p.minimum_stock_level).sort((a, b) => a.quantity_in_stock - a.minimum_stock_level - (b.quantity_in_stock - b.minimum_stock_level));
      return { columns: [{ header: "Part" }, { header: "Code" }, { header: "Supplier" }, { header: "In stock", kind: "num" }, { header: "Minimum", kind: "num" }, { header: "Suggested order", kind: "num" }], rows: low.map((p) => [p.part_name, p.part_number ?? "", sups.find((s) => s.id === p.supplier_id)?.supplier_name ?? "", p.quantity_in_stock, p.minimum_stock_level, Math.max(1, p.minimum_stock_level * 2 - p.quantity_in_stock)]), note: "Suggested order brings stock up to twice the minimum level." };
    },
  },
  {
    key: "stock_movements", group: "Inventory", title: "Stock movements", description: "Every stock change in the period, from POS and website.", perm: "view_reports", range: true,
    run: async (r) => {
      const { gte, lt } = lkRangeToUtc(r.from, r.to);
      const moves = await fetchAll<{ inventory_part_id: string; movement_type: string; quantity: number; quantity_before: number | null; quantity_after: number | null; notes: string | null; created_by: string | null; created_at: string }>((a, b) => supabase.from("stock_movements").select("*").gte("created_at", gte).lt("created_at", lt).order("created_at").range(a, b));
      const [parts, people] = await Promise.all([partsByIds(moves.map((m) => m.inventory_part_id)), profilesByIds(moves.map((m) => m.created_by ?? ""))]);
      return { columns: [{ header: "Date" }, { header: "Part" }, { header: "Type" }, { header: "Qty", kind: "num" }, { header: "Before → after" }, { header: "Notes" }, { header: "By" }], rows: moves.map((m) => [fmtDateTime(m.created_at), parts.get(m.inventory_part_id)?.part_name ?? "—", titleCase(m.movement_type), m.quantity, `${m.quantity_before ?? "?"} → ${m.quantity_after ?? "?"}`, m.notes ?? "", m.created_by ? people.get(m.created_by)?.full_name ?? "—" : "—"]) };
    },
  },
  {
    key: "suppliers", group: "Purchasing", title: "Supplier balances", description: "Goods received, payments and amounts owed per supplier.", perm: "view_reports", range: false,
    run: async () => {
      const rows = throwIfError(await supabase.from("pos_supplier_balances").select("*").order("supplier_name")) as { supplier_name: string; total_received: number; total_paid: number; balance: number }[];
      const active = rows.filter((x) => num(x.total_received) || num(x.total_paid));
      return { columns: [{ header: "Supplier" }, { header: "Received", kind: "money" }, { header: "Paid", kind: "money" }, { header: "Balance", kind: "money" }], rows: active.map((x) => [x.supplier_name, num(x.total_received), num(x.total_paid), num(x.balance)]), totals: ["Total", sum(active, (x) => num(x.total_received)), sum(active, (x) => num(x.total_paid)), sum(active, (x) => num(x.balance))], note: "Only goods received through POS purchase orders are included." };
    },
  },
  {
    key: "workshop", group: "Workshop", title: "Workshop jobs", description: "Job cards opened in the period by status and technician.", perm: "view_reports", range: true,
    run: async (r) => {
      const { gte, lt } = lkRangeToUtc(r.from, r.to);
      const [jobs, techs] = await Promise.all([fetchAll<JobCard>((a, b) => supabase.from("job_cards").select("*").gte("created_at", gte).lt("created_at", lt).range(a, b)), listTechnicians()]);
      const names = [...techs.map((t) => ({ id: t.id as string | null, name: t.full_name })), { id: null, name: "Unassigned" }];
      const rows = names.map((t) => {
        const j = jobs.filter((x) => x.assigned_technician_id === t.id);
        return [t.name, j.length, j.filter((x) => !["ready", "delivered", "cancelled", "draft", "booked"].includes(x.status)).length, j.filter((x) => x.status === "ready").length, j.filter((x) => x.status === "delivered").length, j.filter((x) => x.status === "cancelled").length];
      }).filter((x) => (x[1] as number) > 0);
      return { columns: [{ header: "Technician" }, { header: "Jobs", kind: "num" }, { header: "In progress", kind: "num" }, { header: "Ready", kind: "num" }, { header: "Delivered", kind: "num" }, { header: "Cancelled", kind: "num" }], rows, totals: ["Total", jobs.length, sum(rows, (x) => x[2] as number), sum(rows, (x) => x[3] as number), sum(rows, (x) => x[4] as number), sum(rows, (x) => x[5] as number)] };
    },
  },
  {
    key: "job_profit", group: "Workshop", title: "Job profitability (estimate)", description: "Workshop invoices against the current cost of parts used.", perm: "view_financials", range: true,
    run: async (r) => {
      const sales = (await salesIn(r)).filter((s) => live(s) && s.service_record_id);
      const recIds = sales.map((s) => s.service_record_id!);
      const sp: { service_record_id: string; inventory_part_id: string | null; quantity: number }[] = [];
      for (let i = 0; i < recIds.length; i += 200) sp.push(...(throwIfError(await supabase.from("service_parts").select("service_record_id, inventory_part_id, quantity").in("service_record_id", recIds.slice(i, i + 200))) as typeof sp));
      const parts = await partsByIds(sp.map((p) => p.inventory_part_id ?? ""));
      const rows = sales.map((s) => {
        const used = sp.filter((p) => p.service_record_id === s.service_record_id);
        const cost = round2(used.reduce((a, p) => a + num(p.quantity) * num(parts.get(p.inventory_part_id ?? "")?.purchase_price), 0));
        return [s.invoice_number, fmtDate(s.created_at), s.vehicle_registration ?? "", num(s.total), cost, round2(num(s.total) - cost), num(s.total) > 0 ? round2(((num(s.total) - cost) / num(s.total)) * 100) : null];
      });
      return { estimate: true, columns: [{ header: "Invoice" }, { header: "Date" }, { header: "Vehicle" }, { header: "Invoiced", kind: "money" }, { header: "Parts cost", kind: "money" }, { header: "Gross profit", kind: "money" }, { header: "Margin %", kind: "pct" }], rows, totals: ["Total", "", "", sum(rows, (x) => x[3] as number), sum(rows, (x) => x[4] as number), sum(rows, (x) => x[5] as number), ""], note: "Estimate: parts are valued at today's cost price; labour cost (wages) is not included." };
    },
  },
];

// ---------------------------------------------------------------- page

function fmtCell(v: Cell, kind: Col["kind"]): string {
  if (v === null || v === "") return kind === "money" || kind === "pct" ? "—" : "";
  if (kind === "money") return money(v, false);
  if (kind === "pct") return `${num(v).toFixed(1)}%`;
  return String(v);
}

export function ReportsPage() {
  const { can } = useAuth();
  const { print, pdf, branding } = usePrint();
  const visible = REPORTS.filter((r) => !r.perm || can(r.perm));
  const [key, setKey] = useState(visible[0]?.key ?? "");
  const [range, setRange] = useState<DateRange>(presetRange("month"));
  const def = visible.find((r) => r.key === key);
  const result = useAsync(async () => (def ? def.run(range) : null), [key, def?.range ? range.from : "", def?.range ? range.to : ""]);
  const groups = useMemo(() => [...new Set(visible.map((r) => r.group))], [visible]);

  const subtitle = def?.range ? `${fmtDate(range.from)} – ${fmtDate(range.to)}` : `As at ${fmtDateTime(new Date())}`;
  const html = () => {
    const d = result.data!;
    return tableReportHtml({
      title: def!.title + (d.estimate ? " (estimate)" : ""),
      subtitle,
      columns: d.columns.map((c) => ({ header: c.header, align: c.kind && c.kind !== "text" ? "right" : "left" })),
      rows: d.rows.map((r) => r.map((v, i) => fmtCell(v, d.columns[i]?.kind))),
      totals: d.totals?.map((v, i) => fmtCell(v, d.columns[i]?.kind)),
      note: d.note,
      branding,
    });
  };
  const fileBase = `${def?.key ?? "report"}${def?.range ? `-${range.from}-to-${range.to}` : ""}`;

  return (
    <div className="p-6">
      <PageHeader title="Reports" subtitle="Built from live data. Export to CSV (Excel), PDF or print." icon={<BarChart3 className="size-5" />} />
      <div className="grid grid-cols-[240px_1fr] gap-5">
        <nav className="flex flex-col gap-4">
          {groups.map((g) => (
            <div key={g}>
              <div className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-subtle uppercase">{g}</div>
              {visible.filter((r) => r.group === g).map((r) => (
                <button key={r.key} type="button" onClick={() => setKey(r.key)} className={clsx("block w-full rounded-md px-2 py-1.5 text-left text-sm", r.key === key ? "bg-brand/10 font-semibold text-brand" : "text-ink hover:bg-card-2")}>{r.title}</button>
              ))}
            </div>
          ))}
        </nav>
        {!def ? <EmptyState title="No reports available" message="Ask an administrator for the “View reports” permission." /> : (
          <Card
            padded={false}
            title={<span className="flex items-center gap-2">{def.title}{result.data?.estimate && <Badge tone="warn">Estimate</Badge>}</span>}
            subtitle={def.description}
            actions={
              <div className="flex gap-2">
                <Button size="sm" icon={<Download className="size-3.5" />} disabled={!result.data} onClick={() => {
                  const d = result.data!;
                  const rows = [...d.rows, ...(d.totals ? [d.totals] : [])];
                  void window.ck.file.saveText({ content: toCsv(rows, d.columns.map((c, i) => ({ header: c.header, value: (r: Cell[]) => r[i] ?? "" }))), defaultFileName: `${fileBase}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
                }}>CSV</Button>
                <Button size="sm" icon={<FileDown className="size-3.5" />} disabled={!result.data} onClick={() => void pdf(html(), "a4", `${fileBase}.pdf`)}>PDF</Button>
                <Button size="sm" icon={<Printer className="size-3.5" />} disabled={!result.data} onClick={() => void print(html(), "a4")}>Print</Button>
              </div>
            }
          >
            {def.range && <div className="border-b border-line px-4 py-3"><DateRangePicker value={range} onChange={setRange} /></div>}
            {result.loading ? <Spinner /> : result.error ? <div className="p-4"><ErrorBanner message={result.error} onRetry={result.reload} /></div> : result.data && (
              <>
                {result.data.estimate && <div className="px-4 pt-3"><Notice tone="warn">This report is an estimate — read the note under the table before relying on it.</Notice></div>}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b border-line bg-card-2 text-[11px] tracking-wide text-muted uppercase">
                      <tr>{result.data.columns.map((c) => <th key={c.header} className={clsx("px-4 py-2 font-semibold", c.kind && c.kind !== "text" ? "text-right" : "text-left")}>{c.header}</th>)}</tr>
                    </thead>
                    <tbody>
                      {result.data.rows.length === 0 ? (
                        <tr><td colSpan={result.data.columns.length} className="px-4 py-10 text-center text-muted">No data for this period.</td></tr>
                      ) : result.data.rows.map((r, i) => (
                        <tr key={i} className="border-b border-line">
                          {r.map((v, j) => <td key={j} className={clsx("px-4 py-2", result.data!.columns[j]?.kind && result.data!.columns[j]?.kind !== "text" ? "tabular text-right" : "", typeof v === "number" && v < 0 && "text-bad")}>{fmtCell(v, result.data!.columns[j]?.kind)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                    {result.data.totals && (
                      <tfoot className="bg-card-2 font-semibold">
                        <tr>{result.data.totals.map((v, j) => <td key={j} className={clsx("px-4 py-2.5", result.data!.columns[j]?.kind && result.data!.columns[j]?.kind !== "text" ? "tabular text-right" : "")}>{fmtCell(v, result.data!.columns[j]?.kind)}</td>)}</tr>
                      </tfoot>
                    )}
                  </table>
                </div>
                {result.data.note && <p className="px-4 py-3 text-xs text-muted">{result.data.note}</p>}
              </>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
