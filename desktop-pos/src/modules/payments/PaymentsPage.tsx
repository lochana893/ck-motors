import { useMemo, useState } from "react";
import { Download, HandCoins } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { profilesByIds } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, lkRangeToUtc, money, num, round2 } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { PAY_METHOD_LABEL, type Payment, type PayMethod, type Sale } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, PageHeader, StatCard, Tabs } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Select } from "@/components/ui/Form";
import { DateRangePicker, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";
import { RecordPaymentModal, SaleDetailModal, SaleStatusBadge } from "../sales/SaleActions";

type Tab = "received" | "outstanding";
type PayRow = Payment & { sale: { invoice_number: string; customer_name: string | null; customer_id: string | null } | null; customerLabel: string; by: string };

export function PaymentsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("received");
  const [range, setRange] = useState<DateRange>(presetRange("month"));
  const [method, setMethod] = useState("");
  const [saleId, setSaleId] = useState<string | null>(null);
  const [paying, setPaying] = useState<Sale | null>(null);

  const payments = useAsync(async () => {
    const { gte, lt } = lkRangeToUtc(range.from, range.to);
    let q = supabase.from("pos_payments").select("*, sale:pos_sales(invoice_number, customer_name, customer_id)").gte("created_at", gte).lt("created_at", lt).order("created_at", { ascending: false }).limit(5000);
    if (method) q = q.eq("method", method);
    const rows = throwIfError(await q) as (Payment & { sale: PayRow["sale"] })[];
    const people = await profilesByIds(rows.flatMap((r) => [r.received_by, r.sale?.customer_id ?? ""]));
    return rows.map<PayRow>((r) => ({
      ...r,
      customerLabel: (r.sale?.customer_id ? people.get(r.sale.customer_id)?.full_name : r.sale?.customer_name) || "Walk-in",
      by: people.get(r.received_by)?.full_name ?? "—",
    }));
  }, [range.from, range.to, method]);

  const outstanding = useAsync(async () => {
    const rows = throwIfError(await supabase.from("pos_sales").select("*").in("status", ["unpaid", "partial"]).gt("balance", 0).order("created_at").limit(2000)) as Sale[];
    const people = await profilesByIds(rows.map((r) => r.customer_id ?? ""));
    return rows.map((r) => ({ ...r, customerLabel: (r.customer_id ? people.get(r.customer_id)?.full_name : r.customer_name) || "Walk-in", ageDays: Math.floor((Date.now() - new Date(r.created_at).getTime()) / 86_400_000) }));
  }, []);

  const byMethod = useMemo(() => {
    const m: Record<PayMethod, number> = { cash: 0, card: 0, bank_transfer: 0 };
    for (const p of payments.data ?? []) m[p.method] = round2(m[p.method] + num(p.amount));
    return m;
  }, [payments.data]);
  const net = round2(Object.values(byMethod).reduce((a, b) => a + b, 0));
  const refunds = round2((payments.data ?? []).filter((p) => p.payment_kind === "refund").reduce((s, p) => s + num(p.amount), 0));
  const owed = round2((outstanding.data ?? []).reduce((s, r) => s + num(r.balance), 0));

  return (
    <div className="p-6">
      <PageHeader
        title="Income & Payments"
        subtitle="Money received against POS invoices, refunds, and invoices that still have a balance to collect."
        icon={<HandCoins className="size-5" />}
        actions={tab === "received" && (
          <Button icon={<Download className="size-4" />} disabled={!payments.data?.length} onClick={() => void saveCsv(`payments-${range.from}-to-${range.to}`, payments.data ?? [], [
            { header: "Date", value: (r) => fmtDateTime(r.created_at) },
            { header: "Invoice", value: (r) => r.sale?.invoice_number },
            { header: "Customer", value: (r) => r.customerLabel },
            { header: "Type", value: (r) => r.payment_kind },
            { header: "Method", value: (r) => PAY_METHOD_LABEL[r.method] },
            { header: "Reference", value: (r) => r.reference },
            { header: "Amount", value: (r) => num(r.amount).toFixed(2) },
            { header: "Received by", value: (r) => r.by },
          ])}>Export CSV</Button>
        )}
      />
      <div className="mb-4 grid grid-cols-5 gap-3">
        <StatCard label="Net received" value={money(net)} tone="ok" hint={`${range.from} → ${range.to}`} />
        <StatCard label="Cash" value={money(byMethod.cash)} />
        <StatCard label="Card" value={money(byMethod.card)} />
        <StatCard label="Bank transfer" value={money(byMethod.bank_transfer)} />
        <StatCard label="Outstanding (all time)" value={money(owed)} tone={owed > 0 ? "brand" : "default"} hint={`${outstanding.data?.length ?? 0} invoices`} />
      </div>
      <div className="mb-3"><Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: "received", label: "Payments received" }, { key: "outstanding", label: `Outstanding invoices (${outstanding.data?.length ?? "…"})` }]} /></div>
      {tab === "received" ? (
        <Card padded={false}>
          <Toolbar>
            <DateRangePicker value={range} onChange={setRange} />
            <Select className="w-40" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method"><option value="">All methods</option><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option></Select>
            {refunds !== 0 && <span className="ml-auto text-sm text-muted">Refunds in period <b className="tabular text-bad">{money(refunds)}</b></span>}
          </Toolbar>
          <DataTable
            rows={payments.data}
            loading={payments.loading}
            error={payments.error}
            onRetry={payments.reload}
            rowKey={(r) => r.id}
            onRowClick={(r) => setSaleId(r.sale_id)}
            empty={<EmptyState title="No payments in this period" />}
            columns={[
              { key: "d", header: "Date", cell: (r) => fmtDateTime(r.created_at) },
              { key: "i", header: "Invoice", cell: (r) => <span className="font-semibold">{r.sale?.invoice_number ?? "—"}</span> },
              { key: "c", header: "Customer", cell: (r) => r.customerLabel },
              { key: "m", header: "Method", cell: (r) => <>{PAY_METHOD_LABEL[r.method]}{r.payment_kind === "refund" && <Badge tone="bad" className="ml-2">Refund</Badge>}</> },
              { key: "r", header: "Reference", cell: (r) => <span className="text-muted">{r.reference ?? ""}</span> },
              { key: "b", header: "Received by", cell: (r) => r.by },
              { key: "a", header: "Amount", align: "right", cell: (r) => <span className={num(r.amount) < 0 ? "text-bad" : ""}>{money(r.amount)}</span> },
            ]}
          />
        </Card>
      ) : (
        <Card padded={false}>
          <DataTable
            rows={outstanding.data}
            loading={outstanding.loading}
            error={outstanding.error}
            onRetry={outstanding.reload}
            rowKey={(r) => r.id}
            onRowClick={(r) => setSaleId(r.id)}
            empty={<EmptyState title="Nothing outstanding" message="Every POS invoice is fully paid." />}
            columns={[
              { key: "i", header: "Invoice", cell: (r) => <span className="font-semibold">{r.invoice_number}</span> },
              { key: "d", header: "Date", cell: (r) => fmtDate(r.created_at) },
              { key: "age", header: "Age", cell: (r) => <Badge tone={r.ageDays > 30 ? "bad" : r.ageDays > 7 ? "warn" : "neutral"}>{r.ageDays} days</Badge> },
              { key: "c", header: "Customer", cell: (r) => <div>{r.customerLabel}<div className="text-xs text-muted">{r.customer_phone}</div></div> },
              { key: "t", header: "Total", align: "right", cell: (r) => money(r.total) },
              { key: "p", header: "Paid", align: "right", cell: (r) => money(r.paid_total) },
              { key: "b", header: "Balance", align: "right", cell: (r) => <span className="font-semibold text-brand">{money(r.balance)}</span> },
              { key: "s", header: "", cell: (r) => <SaleStatusBadge status={r.status} /> },
              { key: "x", header: "", cell: (r) => can("record_payments") ? <Button size="sm" variant="success" onClick={(e) => { e.stopPropagation(); setPaying(r); }}>Take payment</Button> : null },
            ]}
          />
        </Card>
      )}
      <SaleDetailModal saleId={saleId} onClose={() => setSaleId(null)} onChanged={() => { payments.reload(); outstanding.reload(); }} />
      {paying && <RecordPaymentModal open sale={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); payments.reload(); outstanding.reload(); }} />}
    </div>
  );
}
