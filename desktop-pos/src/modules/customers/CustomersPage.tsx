import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Car, Pencil, Receipt, Users } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { customerVehicles, pgSafe } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, money, num, titleCase } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { JobCard, Profile, Sale, ServiceRecord } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, Notice, PageHeader, Spinner, StatCard, Tabs } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Field, Input, Select } from "@/components/ui/Form";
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
      <CustomerDetail id={openId} onClose={() => setOpenId(null)} onChanged={list.reload} />
    </div>
  );
}

type Tab = "vehicles" | "invoices" | "jobs" | "services";

export function CustomerDetail({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
  const navigate = useNavigate();
  const { posReady, isAdmin } = useAuth();
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab>("vehicles");
  const [saleId, setSaleId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const data = useAsync(async () => {
    if (!id) return null;
    const profile = throwIfError(await supabase.from("profiles").select("*").eq("id", id).single()) as CustomerProfile;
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
        footer={d && (
          <>
            {isAdmin && <Button className="mr-auto" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit details</Button>}
            <Button variant="primary" icon={<Receipt className="size-4" />} onClick={() => navigate(`/pos?customer=${d.profile.id}`)}>New sale for customer</Button>
          </>
        )}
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
              { label: "Address", value: [d.profile.address_line1, d.profile.address_line2, d.profile.city, d.profile.district, d.profile.postal_code].filter(Boolean).join(", ") || "—" },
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
      <CustomerEditor customer={editing ? d?.profile ?? null : null} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setTick((t) => t + 1); onChanged?.(); }} />
      <SaleDetailModal saleId={saleId} onClose={() => setSaleId(null)} onChanged={() => setTick((t) => t + 1)} />
    </>
  );
}

type CustomerProfile = Profile & { address_line1?: string | null; address_line2?: string | null; city?: string | null; district?: string | null; postal_code?: string | null };

/** Same fields and rules as the website's admin "Edit customer" form (admins only). The email
 *  is the customer's sign-in address, so it is not changed here. */
function CustomerEditor({ customer, onClose, onSaved }: { customer: CustomerProfile | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const empty = { full_name: "", phone: "", address_line1: "", address_line2: "", city: "", district: "", postal_code: "", status: "active" };
  const [f, setF] = useState(empty);
  useEffect(() => {
    if (customer) setF({
      full_name: customer.full_name ?? "", phone: customer.phone ?? "", address_line1: customer.address_line1 ?? "", address_line2: customer.address_line2 ?? "",
      city: customer.city ?? "", district: customer.district ?? "", postal_code: customer.postal_code ?? "", status: customer.status === "disabled" ? "disabled" : "active",
    });
  }, [customer]);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = useSubmit(async () => {
    if (!customer) return;
    if (!f.full_name.trim()) throw new Error("Customer name is required.");
    if (f.status !== customer.status && !window.confirm(`${f.status === "disabled" ? "Disable" : "Enable"} ${f.full_name.trim()}'s website account?`)) return;
    const clean = (v: string) => v.trim() || null;
    const rows = throwIfError(await supabase.from("profiles").update({
      full_name: f.full_name.trim(),
      phone: clean(f.phone),
      address_line1: clean(f.address_line1),
      address_line2: clean(f.address_line2),
      city: clean(f.city),
      district: clean(f.district),
      postal_code: clean(f.postal_code),
      status: f.status,
    }).eq("id", customer.id).eq("role", "customer").select("id")) as { id: string }[];
    if (!rows.length) throw new Error("The customer could not be updated. Only active administrators can edit customers.");
    toast.success("Customer details saved");
    onSaved();
  });

  return (
    <Modal
      open={Boolean(customer)}
      onClose={onClose}
      title="Edit customer"
      subtitle={customer?.email ?? undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save changes</Button></>}
    >
      <form className="grid grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        <Field label="Full name" required className="col-span-2"><Input value={f.full_name} onChange={set("full_name")} maxLength={120} autoFocus /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set("phone")} maxLength={30} placeholder="07X XXX XXXX" /></Field>
        <Field label="Email (sign-in)" hint="The sign-in email cannot be changed here"><Input value={customer?.email ?? ""} disabled /></Field>
        <Field label="Address line 1" className="col-span-2"><Input value={f.address_line1} onChange={set("address_line1")} maxLength={150} /></Field>
        <Field label="Address line 2" className="col-span-2"><Input value={f.address_line2} onChange={set("address_line2")} maxLength={150} /></Field>
        <Field label="City"><Input value={f.city} onChange={set("city")} maxLength={80} /></Field>
        <Field label="District"><Input value={f.district} onChange={set("district")} maxLength={80} /></Field>
        <Field label="Postal code"><Input value={f.postal_code} onChange={set("postal_code")} maxLength={20} /></Field>
        <Field label="Website account">
          <Select value={f.status} onChange={set("status")}>
            <option value="active">Active</option>
            <option value="disabled">Disabled (cannot sign in)</option>
          </Select>
        </Field>
        {save.error && <p className="col-span-2 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
