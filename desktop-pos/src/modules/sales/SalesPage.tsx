import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, History } from "lucide-react";
import { useAsync, useDebounced } from "@/hooks/useAsync";
import { pgSafe, profilesByIds } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDateTime, lkRangeToUtc, money, num } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { Sale } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Card, PageHeader } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Select } from "@/components/ui/Form";
import { DateRangePicker, SearchBox, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";
import { SaleDetailModal, SaleStatusBadge } from "./SaleActions";

type Row = Sale & { cashier: string; customerLabel: string };

export function SalesPage() {
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState<DateRange>(presetRange("30d"));
  const [status, setStatus] = useState("");
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 300);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const id = params.get("open");
    if (id) {
      setOpenId(id);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const sales = useAsync(async () => {
    const { gte, lt } = lkRangeToUtc(range.from, range.to);
    let q = supabase.from("pos_sales").select("*").gte("created_at", gte).lt("created_at", lt).order("created_at", { ascending: false }).limit(2000);
    if (status) q = q.eq("status", status);
    const t = pgSafe(debounced);
    if (t) q = q.or(`invoice_number.ilike.%${t}%,customer_name.ilike.%${t}%,customer_phone.ilike.%${t}%,vehicle_registration.ilike.%${t}%`);
    const rows = throwIfError(await q) as Sale[];
    const people = await profilesByIds(rows.flatMap((r) => [r.cashier_id, r.customer_id ?? ""]));
    return rows.map<Row>((r) => ({
      ...r,
      cashier: people.get(r.cashier_id)?.full_name ?? "—",
      customerLabel: (r.customer_id ? people.get(r.customer_id)?.full_name : r.customer_name) || "Walk-in",
    }));
  }, [range.from, range.to, status, debounced]);

  const totals = useMemo(() => {
    const live = (sales.data ?? []).filter((s) => s.status !== "voided");
    return { total: live.reduce((a, s) => a + num(s.total), 0), paid: live.reduce((a, s) => a + num(s.paid_total), 0), balance: live.reduce((a, s) => a + num(s.balance), 0) };
  }, [sales.data]);

  return (
    <div className="p-6">
      <PageHeader
        title="Sales History"
        subtitle="Search invoices, reprint receipts, take outstanding payments and void sales."
        icon={<History className="size-5" />}
        actions={
          <Button
            icon={<Download className="size-4" />}
            disabled={!sales.data?.length}
            onClick={() =>
              void saveCsv(`sales-${range.from}-to-${range.to}`, sales.data ?? [], [
                { header: "Invoice", value: (r) => r.invoice_number },
                { header: "Date", value: (r) => fmtDateTime(r.created_at) },
                { header: "Customer", value: (r) => r.customerLabel },
                { header: "Phone", value: (r) => r.customer_phone },
                { header: "Vehicle", value: (r) => r.vehicle_registration },
                { header: "Cashier", value: (r) => r.cashier },
                { header: "Subtotal", value: (r) => num(r.subtotal).toFixed(2) },
                { header: "Discount", value: (r) => num(r.discount_total).toFixed(2) },
                { header: "Total", value: (r) => num(r.total).toFixed(2) },
                { header: "Paid", value: (r) => num(r.paid_total).toFixed(2) },
                { header: "Balance", value: (r) => num(r.balance).toFixed(2) },
                { header: "Status", value: (r) => r.status },
              ])
            }
          >
            Export CSV
          </Button>
        }
      />
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Invoice no., customer, phone, vehicle…" />
          <DateRangePicker value={range} onChange={setRange} />
          <Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Payment status">
            <option value="">All statuses</option>
            <option value="paid">Paid</option>
            <option value="partial">Partly paid</option>
            <option value="unpaid">Unpaid</option>
            <option value="voided">Voided</option>
          </Select>
          <div className="ml-auto flex gap-5 text-sm">
            <span className="text-muted">Sales <b className="tabular text-ink">{money(totals.total)}</b></span>
            <span className="text-muted">Paid <b className="tabular text-ink">{money(totals.paid)}</b></span>
            <span className="text-muted">Outstanding <b className="tabular text-brand">{money(totals.balance)}</b></span>
          </div>
        </Toolbar>
        <DataTable
          rows={sales.data}
          loading={sales.loading}
          error={sales.error}
          onRetry={sales.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          columns={[
            { key: "inv", header: "Invoice", cell: (r) => <span className="font-semibold">{r.invoice_number}</span> },
            { key: "date", header: "Date", cell: (r) => fmtDateTime(r.created_at) },
            { key: "cust", header: "Customer", cell: (r) => <div>{r.customerLabel}<div className="text-xs text-muted">{r.customer_phone}</div></div> },
            { key: "veh", header: "Vehicle", cell: (r) => r.vehicle_registration ?? "—" },
            { key: "cash", header: "Cashier", cell: (r) => r.cashier },
            { key: "tot", header: "Total", align: "right", cell: (r) => money(r.total) },
            { key: "paid", header: "Paid", align: "right", cell: (r) => money(r.paid_total) },
            { key: "bal", header: "Balance", align: "right", cell: (r) => (r.status === "voided" ? "—" : <span className={num(r.balance) > 0 ? "font-semibold text-brand" : ""}>{money(r.balance)}</span>) },
            { key: "st", header: "Status", cell: (r) => <SaleStatusBadge status={r.status} /> },
          ]}
        />
      </Card>
      <SaleDetailModal saleId={openId} onClose={() => setOpenId(null)} onChanged={sales.reload} />
    </div>
  );
}
