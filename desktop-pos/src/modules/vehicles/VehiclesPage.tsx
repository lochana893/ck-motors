import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Car, Pencil, Plus, User } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { pgSafe, profilesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { fmtDate, money, titleCase } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { JobCard, Profile, ServiceRecord, Vehicle } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, PageHeader, Spinner, Tabs } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Field, Input, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { CustomerPicker } from "@/components/ui/Pickers";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";
import { JOB_TONE } from "../workshop/WorkshopPage";

// Same option lists as the website (src/lib/vehicle-options.ts).
const VEHICLE_TYPES = ["Car", "SUV", "Jeep", "Van", "Cab", "Pickup", "Lorry", "Bus", "Three Wheeler", "Motorbike", "Scooter", "Truck", "Other"];
const FUEL_TYPES = ["Petrol", "Diesel", "Hybrid", "Plug-in Hybrid", "Electric", "CNG", "LPG", "Other"];
const TRANSMISSIONS = ["Automatic", "Manual", "CVT", "DCT", "AMT", "Tiptronic", "Other"];

type Row = Vehicle & { owner: Profile | undefined };

export function VehiclesPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 300);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ vehicle: Vehicle | null } | null>(null);

  useEffect(() => {
    const id = params.get("open");
    if (id) {
      setOpenId(id);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const list = useAsync(async () => {
    let q = supabase.from("vehicles").select("*").order("registration_number").limit(1000);
    const t = pgSafe(debounced);
    if (t) q = q.or(`registration_number.ilike.%${t}%,brand.ilike.%${t}%,model.ilike.%${t}%,chassis_number.ilike.%${t}%`);
    const rows = throwIfError(await q) as Vehicle[];
    const owners = await profilesByIds(rows.map((r) => r.user_id ?? ""));
    return rows.map<Row>((r) => ({ ...r, owner: r.user_id ? owners.get(r.user_id) : undefined }));
  }, [debounced]);

  return (
    <div className="p-6">
      <PageHeader
        title="Vehicles"
        subtitle="Registered customer vehicles and their full service history."
        icon={<Car className="size-5" />}
        actions={can("manage_workshop") && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ vehicle: null })}>Add vehicle</Button>}
      />
      <Card padded={false}>
        <Toolbar><SearchBox value={term} onChange={setTerm} placeholder="Registration, make, model, chassis…" /></Toolbar>
        <DataTable
          rows={list.data}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No vehicles found" />}
          columns={[
            { key: "reg", header: "Registration", cell: (r) => <span className="font-semibold">{r.registration_number}</span> },
            { key: "mm", header: "Make / model", cell: (r) => [r.brand, r.model].filter(Boolean).join(" ") || "—" },
            { key: "yr", header: "Year", cell: (r) => r.manufacture_year ?? "—" },
            { key: "type", header: "Type", cell: (r) => r.vehicle_type ?? "—" },
            { key: "fuel", header: "Fuel", cell: (r) => r.fuel_type ?? "—" },
            { key: "km", header: "Mileage", align: "right", cell: (r) => (r.mileage ? `${r.mileage.toLocaleString()} km` : "—") },
            { key: "own", header: "Owner", cell: (r) => <div>{r.owner?.full_name ?? "—"}<div className="text-xs text-muted">{r.owner?.phone}</div></div> },
          ]}
        />
      </Card>
      <VehicleDetail id={openId} onClose={() => setOpenId(null)} onEdit={(v) => { setOpenId(null); setEditing({ vehicle: v }); }} />
      <VehicleEditor state={editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); list.reload(); setOpenId(id); }} />
    </div>
  );
}

type Tab = "services" | "jobs";

function VehicleDetail({ id, onClose, onEdit }: { id: string | null; onClose: () => void; onEdit: (v: Vehicle) => void }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("services");
  const data = useAsync(async () => {
    if (!id) return null;
    const vehicle = throwIfError(await supabase.from("vehicles").select("*").eq("id", id).single()) as Vehicle;
    const [owners, services, jobs] = await Promise.all([
      profilesByIds([vehicle.user_id ?? ""]),
      supabase.from("service_records").select("*").eq("vehicle_id", id).order("service_date", { ascending: false }).then((r) => (r.data ?? []) as ServiceRecord[]),
      supabase.from("job_cards").select("*").eq("vehicle_id", id).order("created_at", { ascending: false }).then((r) => (r.data ?? []) as JobCard[]),
    ]);
    return { vehicle, owner: vehicle.user_id ? owners.get(vehicle.user_id) ?? null : null, services, jobs };
  }, [id]);
  const d = data.data;
  const last = d?.services[0];

  return (
    <Modal
      open={Boolean(id)}
      onClose={onClose}
      size="xl"
      title={d ? d.vehicle.registration_number : "Vehicle"}
      subtitle={d ? [d.vehicle.brand, d.vehicle.model, d.vehicle.manufacture_year].filter(Boolean).join(" ") : undefined}
      footer={d && (
        <>
          {d.owner && <Button icon={<User className="size-4" />} onClick={() => navigate(`/customers?open=${d.owner!.id}`)} className="mr-auto">Open owner</Button>}
          {can("manage_workshop") && <Button icon={<Pencil className="size-4" />} onClick={() => onEdit(d.vehicle)}>Edit vehicle</Button>}
        </>
      )}
    >
      {data.loading && !d ? <Spinner /> : data.error ? <ErrorBanner message={data.error} onRetry={data.reload} /> : d && (
        <div className="flex flex-col gap-5">
          <KeyValue cols={4} items={[
            { label: "Owner", value: d.owner ? `${d.owner.full_name ?? ""} ${d.owner.phone ?? ""}` : "—" },
            { label: "Type / fuel", value: [d.vehicle.vehicle_type, d.vehicle.fuel_type, d.vehicle.transmission].filter(Boolean).join(" · ") || "—" },
            { label: "Engine", value: d.vehicle.engine_capacity ?? "—" },
            { label: "Recorded mileage", value: d.vehicle.mileage ? `${d.vehicle.mileage.toLocaleString()} km` : "—" },
            { label: "Chassis no.", value: d.vehicle.chassis_number ?? "—" },
            { label: "Engine no.", value: d.vehicle.engine_number ?? "—" },
            { label: "Last service", value: last ? `${fmtDate(last.service_date)}${last.mileage ? ` · ${last.mileage.toLocaleString()} km` : ""}` : "—" },
            { label: "Next service due", value: last?.next_service_date || last?.next_service_mileage ? [last.next_service_date ? fmtDate(last.next_service_date) : "", last.next_service_mileage ? `${last.next_service_mileage.toLocaleString()} km` : ""].filter(Boolean).join(" or ") : "—" },
          ]} />
          {d.vehicle.notes && <p className="text-sm text-muted">Notes: {d.vehicle.notes}</p>}
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: "services", label: `Service history (${d.services.length})` }, { key: "jobs", label: `Job cards (${d.jobs.length})` }]} />
          {tab === "services" ? (
            d.services.length === 0 ? <EmptyState title="No service records yet" /> : (
              <ol className="flex flex-col gap-2">
                {d.services.map((s) => (
                  <li key={s.id} className="rounded-lg border border-line px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="font-medium">{fmtDate(s.service_date)}{s.mileage ? <span className="text-muted"> · {s.mileage.toLocaleString()} km</span> : null}</div>
                      <div className="tabular font-semibold">{money(s.total_cost)}</div>
                    </div>
                    <div className="mt-1 text-sm">{s.services_performed}</div>
                    {(s.technician_notes || s.recommended_repairs) && (
                      <div className="mt-1 text-xs text-muted">{[s.technician_name && `By ${s.technician_name}`, s.technician_notes, s.recommended_repairs && `Recommended: ${s.recommended_repairs}`].filter(Boolean).join(" · ")}</div>
                    )}
                  </li>
                ))}
              </ol>
            )
          ) : (
            <DataTable dense rows={d.jobs} rowKey={(r) => r.id} empty={<EmptyState title="No job cards" />} columns={[
              { key: "n", header: "Job card", cell: (r) => <span className="font-mono text-xs font-semibold">{r.job_card_number}</span> },
              { key: "d", header: "Date", cell: (r) => fmtDate(r.created_at) },
              { key: "c", header: "Complaint", cell: (r) => <span className="line-clamp-1 text-muted">{r.customer_complaint ?? "—"}</span> },
              { key: "s", header: "Status", cell: (r) => <Badge tone={JOB_TONE[r.status]}>{titleCase(r.status)}</Badge> },
            ]} />
          )}
        </div>
      )}
    </Modal>
  );
}

const EMPTY = { registration_number: "", brand: "", model: "", manufacture_year: "", vehicle_type: "", fuel_type: "", engine_capacity: "", transmission: "", mileage: "", chassis_number: "", engine_number: "", notes: "" };

function VehicleEditor({ state, onClose, onSaved }: { state: { vehicle: Vehicle | null } | null; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [owner, setOwner] = useState<Profile | null>(null);
  const [f, setF] = useState(EMPTY);
  const editing = state?.vehicle ?? null;

  useEffect(() => {
    if (!state) return;
    const v = state.vehicle;
    setF(v ? {
      registration_number: v.registration_number, brand: v.brand ?? "", model: v.model ?? "", manufacture_year: v.manufacture_year ? String(v.manufacture_year) : "",
      vehicle_type: v.vehicle_type ?? "", fuel_type: v.fuel_type ?? "", engine_capacity: v.engine_capacity ?? "", transmission: v.transmission ?? "",
      mileage: v.mileage ? String(v.mileage) : "", chassis_number: v.chassis_number ?? "", engine_number: v.engine_number ?? "", notes: v.notes ?? "",
    } : EMPTY);
    setOwner(null);
    if (v?.user_id) void profilesByIds([v.user_id]).then((m) => setOwner(m.get(v.user_id!) ?? null));
  }, [state]);

  const save = useSubmit(async () => {
    if (!owner) throw new Error("Select the customer who owns this vehicle.");
    if (!f.registration_number.trim() || !f.brand.trim() || !f.model.trim()) throw new Error("Registration number, brand and model are required.");
    const year = f.manufacture_year ? Number(f.manufacture_year) : null;
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1)) throw new Error("Enter a valid manufacture year.");
    if (f.mileage && (!Number.isInteger(Number(f.mileage)) || Number(f.mileage) < 0)) throw new Error("Mileage must be a whole number.");
    const reg = f.registration_number.trim().toUpperCase();
    // Same duplicate check and payload as the website admin vehicle form.
    let dup = supabase.from("vehicles").select("id").eq("registration_number", reg);
    if (editing) dup = dup.neq("id", editing.id);
    if ((throwIfError(await dup.limit(1)) as unknown[]).length) throw new Error("This registration number already exists.");
    const payload = {
      user_id: owner.id,
      registration_number: reg,
      brand: f.brand.trim(),
      model: f.model.trim(),
      manufacture_year: year,
      vehicle_type: f.vehicle_type || null,
      fuel_type: f.fuel_type || null,
      engine_capacity: f.engine_capacity.trim() || null,
      transmission: f.transmission || null,
      mileage: f.mileage ? Number(f.mileage) : null,
      chassis_number: f.chassis_number.trim() || null,
      engine_number: f.engine_number.trim() || null,
      notes: f.notes.trim() || null,
    };
    const res = editing
      ? throwIfError(await supabase.from("vehicles").update(payload).eq("id", editing.id).select("id").single())
      : throwIfError(await supabase.from("vehicles").insert(payload).select("id").single());
    toast.success(editing ? "Vehicle updated" : `Vehicle ${reg} added`);
    onSaved((res as { id: string }).id);
  });

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.registration_number}` : "Add vehicle"}
      subtitle="Vehicles belong to a registered customer account."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save vehicle</Button></>}
    >
      <div className="grid grid-cols-3 gap-4">
        <Field label="Owner (customer)" required className="col-span-3"><CustomerPicker value={owner} onChange={setOwner} /></Field>
        <Field label="Registration no." required><Input value={f.registration_number} onChange={(e) => setF({ ...f, registration_number: e.target.value.toUpperCase() })} maxLength={20} placeholder="CAB-1234" /></Field>
        <Field label="Brand" required><Input value={f.brand} onChange={set("brand")} maxLength={60} /></Field>
        <Field label="Model" required><Input value={f.model} onChange={set("model")} maxLength={60} /></Field>
        <Field label="Manufacture year"><Input type="number" value={f.manufacture_year} onChange={set("manufacture_year")} /></Field>
        <Field label="Vehicle type"><Select value={f.vehicle_type} onChange={set("vehicle_type")}><option value="">—</option>{VEHICLE_TYPES.map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Fuel type"><Select value={f.fuel_type} onChange={set("fuel_type")}><option value="">—</option>{FUEL_TYPES.map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Transmission"><Select value={f.transmission} onChange={set("transmission")}><option value="">—</option>{TRANSMISSIONS.map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Engine capacity"><Input value={f.engine_capacity} onChange={set("engine_capacity")} placeholder="1500cc" maxLength={20} /></Field>
        <Field label="Mileage (km)"><Input type="number" min={0} value={f.mileage} onChange={set("mileage")} /></Field>
        <Field label="Chassis no."><Input value={f.chassis_number} onChange={set("chassis_number")} maxLength={40} /></Field>
        <Field label="Engine no."><Input value={f.engine_number} onChange={set("engine_number")} maxLength={40} /></Field>
        <Field label="Notes" className="col-span-3"><Textarea rows={2} value={f.notes} onChange={set("notes")} maxLength={1000} /></Field>
      </div>
      {save.error && <p className="mt-3 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
    </Modal>
  );
}
