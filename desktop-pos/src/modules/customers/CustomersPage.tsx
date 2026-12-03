import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Car, Receipt, Users } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useAsync, useDebounced } from "@/hooks/useAsync";
import { customerVehicles, pgSafe } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, money, num, titleCase } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { JobCard, Profile, Sale, ServiceRecord } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, Notice, PageHeader, Spinner, StatCard, Tabs } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Modal } from "@/components/ui/Modal";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";
import { SaleDetailModal, SaleStatusBadge } from "../sales/SaleActions";
import { JOB_TONE } from "../workshop/WorkshopPage";

export function CustomersPage() {
  const [params, setParams] = useSearchParams();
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

  const list = useAsync(async () => {
    let q = supabase.from("profiles").select("id, full_name, email, phone, role, status, city, district, created_at").eq("role", "customer").order("full_name").limit(1000);
    const t = pgSafe(debounced);
    if (t) q = q.or(`full_name.ilike.%${t}%,phone.ilike.%${t}%,email.ilike.%${t}%`);
    return throwIfError(await q) as Profile[];
  }, [debounced]);

  return (
    <div className="p-6">
      <PageHeader
        title="Customers"
        subtitle="Customer accounts from the website, with their vehicles, invoices, balances and service history."
        icon={<Users className="size-5" />}
        actions={
          <Button
            disabled={!list.data?.length}
            onClick={() => void saveCsv("customers", list.data ?? [], [
              { header: "Name", value: (r) => r.full_name },
              { header: "Phone", value: (r) => r.phone },
              { header: "Email", value: (r) => r.email },
              { header: "City", value: (r) => r.city },
              { header: "Status", value: (r) => r.status },
              { header: "Joined", value: (r) => fmtDate(r.created_at) },
            ])}
          >
            Export CSV
          </Button>
        }
      />
      <div className="mb-4">
        <Notice>New customer accounts are created on the website (they need a login). At the POS you can bill walk-in customers by name and phone without an account.</Notice>
      </div>
      <Card padded={false}>
        <Toolbar><SearchBox value={term} onChange={setTerm} placeholder="Name, phone or email…" /></Toolbar>
        <DataTable
          rows={list.data}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No customers found" />}
          columns={[
            { key: "name", header: "Name", cell: (r) => <span className="font-semibold">{r.full_name || "Unnamed"}</span> },
            { key: "phone", header: "Phone", cell: (r) => r.phone ?? "—" },
            { key: "email", header: "Email", cell: (r) => <span className="text-muted">{r.email ?? "—"}</span> },
            { key: "city", header: "City", cell: (r) => r.city ?? "—" },
            { key: "joined", header: "Joined", cell: (r) => fmtDate(r.created_at) },
            { key: "st", header: "Status", cell: (r) => <Badge tone={r.status === "active" ? "ok" : "neutral"}>{titleCase(r.status)}</Badge> },
          ]}
        />
      </Card>
      <CustomerDetail id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

type Tab = "vehicles" | "invoices" | "jobs" | "services";

export function CustomerDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const navigate = useNavigate();
  const { posReady } = useAuth();
  const [tab, setTab] = useState<Tab>("vehicles");
  const [saleId, setSaleId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const data = useAsync(async () => {
    if (!id) return null;
    const profile = throwIfError(await supabase.from("profiles").select("*").eq("id", id).single()) as Profile & { address_line1?: string; city?: string; district?: string };
    const [vehicles, sales, jobs, services] = await Promise.all([
      customerVehicles(id),
      posReady ? supabase.from("pos_sales").select("*").eq("customer_id", id).order("created_at", { ascending: false }).limit(500).then((r) => (r.data ?? []) as Sale[]) : Promise.resolve([] as Sale[]),
      supabase.from("job_cards").select("*").eq("customer_id", id).order("created_at", { ascending: false }).limit(200).then((r) => (r.data ?? []) as JobCard[]),
      supabase.from("service_records").select("*").eq("user_id", id).order("service_date", { ascending: false }).limit(200).then((r) => (r.data ?? []) as ServiceRecord[]),
    ]);
    const live = sales.filter((s) => s.status !== "voided");
    return {
      profile, vehicles, sales, jobs, services,
      totalSpent: live.reduce((s, x) => s + num(x.paid_total), 0),
      outstanding: live.reduce((s, x) => s + num(x.balance), 0),
    };
  }, [id, posReady, tick]);
  const d = data.data;
  const regOf = (vid: string) => d?.vehicles.find((v) => v.id === vid)?.registration_number ?? "—";

  return (
    <>
      <Modal
        open={Boolean(id)}
        onClose={onClose}
        size="xl"
        title={d?.profile.full_name || "Customer"}
        subtitle={d ? [d.profile.phone, d.profile.email].filter(Boolean).join(" · ") : undefined}
        footer={d && <Button variant="primary" icon={<Receipt className="size-4" />} onClick={() => navigate(`/pos?customer=${d.profile.id}`)}>New sale for customer</Button>}
      >
        {data.loading && !d ? <Spinner /> : data.error ? <ErrorBanner message={data.error} onRetry={data.reload} /> : d && (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-4 gap-3">
              <StatCard label="Vehicles" value={d.vehicles.length} />
              <StatCard label="Paid to date" value={money(d.totalSpent)} hint="POS invoices" />
              <StatCard label="Outstanding" value={money(d.outstanding)} tone={d.outstanding > 0 ? "brand" : "default"} />
              <StatCard label="Service visits" value={d.services.length} />
            </div>
            <KeyValue cols={3} items={[
              { label: "Address", value: [d.profile.address_line1, d.profile.city, d.profile.district].filter(Boolean).join(", ") || "—" },
              { label: "Account status", value: titleCase(d.profile.status) },
              { label: "Customer since", value: fmtDate(d.profile.created_at) },
            ]} />
            <Tabs<Tab>
              value={tab}
              onChange={setTab}
              tabs={[
                { key: "vehicles", label: `Vehicles (${d.vehicles.length})` },
                { key: "invoices", label: `Invoices (${d.sales.length})` },
                { key: "jobs", label: `Job cards (${d.jobs.length})` },
                { key: "services", label: `Service records (${d.services.length})` },
              ]}
            />
            {tab === "vehicles" && (d.vehicles.length === 0 ? <EmptyState title="No vehicles" icon={<Car className="size-5" />} /> : (
              <ul className="grid grid-cols-2 gap-2">
                {d.vehicles.map((v) => (
                  <li key={v.id}>
                    <button type="button" onClick={() => navigate(`/vehicles?open=${v.id}`)} className="w-full rounded-lg border border-line px-4 py-3 text-left hover:bg-card-2">
                      <div className="font-semibold">{v.registration_number}</div>
                      <div className="text-xs text-muted">{[v.brand, v.model, v.manufacture_year, v.fuel_type].filter(Boolean).join(" · ")}</div>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
            {tab === "invoices" && (
              <DataTable dense rows={d.sales} rowKey={(r) => r.id} onRowClick={(r) => setSaleId(r.id)} empty={<EmptyState title="No POS invoices" />} columns={[
                { key: "inv", header: "Invoice", cell: (r) => <span className="font-semibold">{r.invoice_number}</span> },
                { key: "d", header: "Date", cell: (r) => fmtDateTime(r.created_at) },
                { key: "t", header: "Total", align: "right", cell: (r) => money(r.total) },
                { key: "b", header: "Balance", align: "right", cell: (r) => (r.status === "voided" ? "—" : money(r.balance)) },
                { key: "s", header: "Status", cell: (r) => <SaleStatusBadge status={r.status} /> },
              ]} />
            )}
            {tab === "jobs" && (
              <DataTable dense rows={d.jobs} rowKey={(r) => r.id} empty={<EmptyState title="No job cards" />} columns={[
                { key: "n", header: "Job card", cell: (r) => <span className="font-mono text-xs font-semibold">{r.job_card_number}</span> },
                { key: "v", header: "Vehicle", cell: (r) => regOf(r.vehicle_id) },
                { key: "d", header: "Date", cell: (r) => fmtDate(r.created_at) },
                { key: "c", header: "Complaint", cell: (r) => <span className="line-clamp-1 text-muted">{r.customer_complaint ?? "—"}</span> },
                { key: "s", header: "Status", cell: (r) => <Badge tone={JOB_TONE[r.status]}>{titleCase(r.status)}</Badge> },
              ]} />
            )}
            {tab === "services" && (
              <DataTable dense rows={d.services} rowKey={(r) => r.id} empty={<EmptyState title="No service records" />} columns={[
                { key: "d", header: "Date", cell: (r) => fmtDate(r.service_date) },
                { key: "v", header: "Vehicle", cell: (r) => regOf(r.vehicle_id) },
                { key: "s", header: "Services", cell: (r) => <span className="line-clamp-1">{r.services_performed}</span> },
                { key: "m", header: "Mileage", align: "right", cell: (r) => (r.mileage ? `${r.mileage.toLocaleString()} km` : "—") },
                { key: "t", header: "Total", align: "right", cell: (r) => money(r.total_cost) },
              ]} />
            )}
          </div>
        )}
      </Modal>
      <SaleDetailModal saleId={saleId} onClose={() => setSaleId(null)} onChanged={() => setTick((t) => t + 1)} />
    </>
  );
}
