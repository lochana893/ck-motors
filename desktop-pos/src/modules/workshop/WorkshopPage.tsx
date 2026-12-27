import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ClipboardPlus, MessageCircle, Plus, Receipt, Trash2, Wrench } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useSettings } from "@/context/SettingsContext";
import { WhatsAppModal } from "@/components/ui/WhatsAppModal";
import { readyMessage } from "@/lib/messages";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { billedServiceRecordIds, listTechnicians, profilesByIds, vehiclesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, money, num, round2, titleCase, todayLK } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { JOB_STATUSES, type JobCard, type JobStatus, type Profile, type ServiceRecord, type Technician, type Vehicle } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, PageHeader, Spinner, type Tone } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { CustomerPicker, VehicleSelect } from "@/components/ui/Pickers";
import { PartSearch } from "@/components/ui/PartSearch";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";

const ACTIVE: JobStatus[] = ["checked_in", "inspection", "diagnosing", "waiting_approval", "repairing", "cleaning", "quality_check"];
export const JOB_TONE: Record<JobStatus, Tone> = {
  draft: "neutral", booked: "info", checked_in: "info", inspection: "info", diagnosing: "info", waiting_approval: "warn",
  repairing: "brand", cleaning: "brand", quality_check: "brand", ready: "ok", delivered: "neutral", cancelled: "bad",
};

type Row = JobCard & { customer: Profile | undefined; vehicle: Vehicle | undefined; technician: Technician | undefined };

export function WorkshopPage() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<string>(params.get("status") ?? "active");
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 250);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const open = params.get("open");
    if (open) setOpenId(open);
    if (params.get("status") || open) setParams({}, { replace: true });
  }, [params, setParams]);

  const techs = useAsync(listTechnicians, []);
  const cards = useAsync(async () => {
    let q = supabase.from("job_cards").select("*").order("created_at", { ascending: false }).limit(500);
    if (filter === "active") q = q.in("status", ACTIVE);
    else if (filter === "pending") q = q.in("status", ["draft", "booked"]);
    else if (filter !== "all") q = q.eq("status", filter);
    const rows = throwIfError(await q) as JobCard[];
    const [people, vehicles] = await Promise.all([profilesByIds(rows.map((r) => r.customer_id)), vehiclesByIds(rows.map((r) => r.vehicle_id))]);
    return rows.map((r) => ({ ...r, customer: people.get(r.customer_id), vehicle: vehicles.get(r.vehicle_id), technician: undefined as Technician | undefined }));
  }, [filter]);

  const rows = useMemo<Row[]>(() => {
    const t = debounced.trim().toLowerCase();
    return (cards.data ?? [])
      .map((r) => ({ ...r, technician: techs.data?.find((x) => x.id === r.assigned_technician_id) }))
      .filter((r) => !t || [r.job_card_number, r.vehicle?.registration_number, r.customer?.full_name, r.customer?.phone].some((v) => v?.toLowerCase().includes(t)));
  }, [cards.data, techs.data, debounced]);

  return (
    <div className="p-6">
      <PageHeader
        title="Workshop / Job Cards"
        subtitle="Vehicle check-in, inspection, technician assignment, progress and workshop billing. Shared with the website job cards."
        icon={<Wrench className="size-5" />}
        actions={<Button variant="primary" icon={<ClipboardPlus className="size-4" />} onClick={() => setCreating(true)}>Check in vehicle</Button>}
      />
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Job no., vehicle, customer…" />
          <Select className="w-52" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Status filter">
            <option value="active">In workshop</option>
            <option value="pending">Pending (draft / booked)</option>
            <option value="ready">Ready for delivery</option>
            <option value="delivered">Delivered</option>
            <option value="cancelled">Cancelled</option>
            <option value="all">All job cards</option>
          </Select>
        </Toolbar>
        <DataTable
          rows={rows}
          loading={cards.loading}
          error={cards.error}
          onRetry={cards.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No job cards" message="Check in a vehicle to open a job card." />}
          columns={[
            { key: "no", header: "Job card", cell: (r) => <span className="font-mono text-xs font-semibold">{r.job_card_number}</span> },
            { key: "veh", header: "Vehicle", cell: (r) => <div><div className="font-semibold">{r.vehicle?.registration_number ?? "—"}</div><div className="text-xs text-muted">{[r.vehicle?.brand, r.vehicle?.model].filter(Boolean).join(" ")}</div></div> },
            { key: "cust", header: "Customer", cell: (r) => <div>{r.customer?.full_name ?? "—"}<div className="text-xs text-muted">{r.customer?.phone}</div></div> },
            { key: "comp", header: "Complaint", cell: (r) => <span className="line-clamp-2 max-w-72 text-muted">{r.customer_complaint || r.requested_services || "—"}</span> },
            { key: "tech", header: "Technician", cell: (r) => r.technician?.full_name ?? <span className="text-subtle">Unassigned</span> },
            { key: "in", header: "Checked in", cell: (r) => fmtDateTime(r.created_at) },
            { key: "st", header: "Status", cell: (r) => <Badge tone={JOB_TONE[r.status]}>{titleCase(r.status)}</Badge> },
          ]}
        />
      </Card>
      <JobCardModal id={openId} technicians={techs.data ?? []} onClose={() => setOpenId(null)} onChanged={cards.reload} />
      <CreateJobCardModal open={creating} technicians={techs.data ?? []} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); cards.reload(); setOpenId(id); }} />
    </div>
  );
}

/** A website booking whose vehicle has arrived: the job card is linked to it (booking_id). */
export interface BookingForJobCard {
  id: string;
  reference: string;
  customer: Profile;
  vehicle: Vehicle;
  mileage: number | null;
  complaint: string | null;
  services: string | null;
}

export function CreateJobCardModal({ open, technicians, onClose, onCreated, booking }: { open: boolean; technicians: Technician[]; onClose: () => void; onCreated: (id: string) => void; booking?: BookingForJobCard | null }) {
  const { session, isAdmin } = useAuth();
  const toast = useToast();
  const [customer, setCustomer] = useState<Profile | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [f, setF] = useState({ mileage: "", fuel: "", complaint: "", inspection: "", services: "", tech: "", eta: "", notes: "" });

  useEffect(() => {
    if (open) {
      setCustomer(booking?.customer ?? null);
      setVehicle(booking?.vehicle ?? null);
      setF({
        mileage: booking?.mileage != null ? String(booking.mileage) : "",
        fuel: "", complaint: booking?.complaint ?? "", inspection: "", services: booking?.services ?? "", tech: "", eta: "", notes: "",
      });
    }
  }, [open, booking]);

  const submit = useSubmit(async () => {
    if (!customer || !vehicle) throw new Error("Select the customer and their vehicle.");
    if (f.mileage && (!Number.isInteger(Number(f.mileage)) || Number(f.mileage) < 0)) throw new Error("Mileage must be a whole number.");
    // Same rule as the website: mileage may not go below the vehicle's last reading unless an admin confirms.
    if (f.mileage && vehicle.mileage != null && Number(f.mileage) < Number(vehicle.mileage)) {
      if (!isAdmin) throw new Error(`Mileage is lower than this vehicle's last reading (${vehicle.mileage} km). Check the odometer, or ask an administrator.`);
      if (!window.confirm(`The mileage is lower than the last reading (${vehicle.mileage} km). Save it as a correction?`)) return;
    }
    const inserted = await supabase
        .from("job_cards")
        .insert({
          booking_id: booking?.id ?? null,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          assigned_technician_id: f.tech || null,
          current_mileage: f.mileage ? Number(f.mileage) : null,
          fuel_level: f.fuel || null,
          customer_complaint: f.complaint.trim() || null,
          inspection_notes: f.inspection.trim() || null,
          requested_services: f.services.trim() || null,
          estimated_completion_at: f.eta ? new Date(f.eta).toISOString() : null,
          internal_notes: f.notes.trim() || null,
          status: "checked_in",
          created_by: session?.user.id ?? null,
        })
        .select("id, job_card_number")
        .single();
    if (inserted.error?.code === "23505" && booking) throw new Error("This booking already has an active job card. Open it from Workshop / Job Cards.");
    const data = throwIfError(inserted) as { id: string; job_card_number: string };
    if (booking) {
      // The vehicle is here: move the booking on (the website notifies the customer of the status change).
      const upd = await supabase.from("bookings").update({ status: "vehicle_received" }).eq("id", booking.id).in("status", ["pending", "confirmed"]);
      if (upd.error) toast.error(`Job card opened, but the booking status could not be updated: ${upd.error.message}`);
    }
    toast.success(`Job card ${data.job_card_number} opened`);
    onCreated(data.id);
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={booking ? `Vehicle arrived · booking ${booking.reference}` : "Check in vehicle"}
      subtitle={booking ? "Opens a job card linked to this booking. The booking moves to Vehicle received." : "Opens a job card (job number is assigned by the database)."}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={submit.busy} onClick={() => void submit.run()}>Open job card</Button></>}
    >
      <div className="grid grid-cols-2 gap-4">
        {booking ? (
          <>
            <Field label="Customer"><Input value={[booking.customer.full_name, booking.customer.phone].filter(Boolean).join(" · ")} disabled /></Field>
            <Field label="Vehicle"><Input value={[booking.vehicle.registration_number, booking.vehicle.brand, booking.vehicle.model].filter(Boolean).join(" · ")} disabled /></Field>
          </>
        ) : (
          <>
            <Field label="Customer" required><CustomerPicker value={customer} onChange={(c) => { setCustomer(c); setVehicle(null); }} autoFocus /></Field>
            <Field label="Vehicle" required hint="Add new vehicles in the Vehicles module"><VehicleSelect customerId={customer?.id ?? null} value={vehicle} onChange={setVehicle} /></Field>
          </>
        )}
        <Field label="Current mileage (km)"><Input type="number" min={0} value={f.mileage} onChange={(e) => setF({ ...f, mileage: e.target.value })} /></Field>
        <Field label="Fuel level">
          <Select value={f.fuel} onChange={(e) => setF({ ...f, fuel: e.target.value })}>
            <option value="">Not recorded</option><option>Empty</option><option>1/4</option><option>1/2</option><option>3/4</option><option>Full</option>
          </Select>
        </Field>
        <Field label="Customer complaint" className="col-span-2"><Textarea rows={2} value={f.complaint} onChange={(e) => setF({ ...f, complaint: e.target.value })} maxLength={2000} /></Field>
        <Field label="Requested services" className="col-span-2"><Textarea rows={2} value={f.services} onChange={(e) => setF({ ...f, services: e.target.value })} maxLength={2000} /></Field>
        <Field label="Inspection notes" className="col-span-2"><Textarea rows={2} value={f.inspection} onChange={(e) => setF({ ...f, inspection: e.target.value })} maxLength={2000} placeholder="Body damage, tyres, lights, warning lamps…" /></Field>
        <Field label="Technician">
          <Select value={f.tech} onChange={(e) => setF({ ...f, tech: e.target.value })}>
            <option value="">Unassigned</option>
            {technicians.filter((t) => t.status !== "inactive").map((t) => <option key={t.id} value={t.id}>{t.full_name}{t.status === "busy" ? " (busy)" : ""}</option>)}
          </Select>
        </Field>
        <Field label="Estimated completion"><Input type="datetime-local" value={f.eta} onChange={(e) => setF({ ...f, eta: e.target.value })} /></Field>
        <Field label="Internal notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={2000} /></Field>
      </div>
      {submit.error && <p className="mt-3 text-sm text-bad">{submit.error}</p>}
    </Modal>
  );
}

function JobCardModal({ id, technicians, onClose, onChanged }: { id: string | null; technicians: Technician[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [tick, setTick] = useState(0);
  const [recordOpen, setRecordOpen] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const { business } = useSettings();
  const data = useAsync(async () => {
    if (!id) return null;
    const card = throwIfError(await supabase.from("job_cards").select("*").eq("id", id).single()) as JobCard;
    const [people, vehicles, history, records] = await Promise.all([
      profilesByIds([card.customer_id]),
      vehiclesByIds([card.vehicle_id]),
      supabase.from("job_card_status_history").select("id, previous_status, new_status, created_at").eq("job_card_id", id).order("created_at", { ascending: false }),
      supabase.from("service_records").select("*").eq("job_card_id", id).order("created_at", { ascending: false }),
    ]);
    const recs = (records.data ?? []) as ServiceRecord[];
    return {
      card,
      customer: people.get(card.customer_id),
      vehicle: vehicles.get(card.vehicle_id),
      history: (history.data ?? []) as { id: string; previous_status: string | null; new_status: string; created_at: string }[],
      records: recs,
      billed: await billedServiceRecordIds(recs.map((r) => r.id)),
    };
  }, [id, tick]);

  const [status, setStatus] = useState<JobStatus>("checked_in");
  const [tech, setTech] = useState("");
  const [inspection, setInspection] = useState("");
  useEffect(() => {
    if (data.data) {
      setStatus(data.data.card.status);
      setTech(data.data.card.assigned_technician_id ?? "");
      setInspection(data.data.card.inspection_notes ?? "");
    }
  }, [data.data]);

  const save = useSubmit(async () => {
    if (!data.data) return;
    throwIfError(
      await supabase.from("job_cards").update({ status, assigned_technician_id: tech || null, inspection_notes: inspection.trim() || null }).eq("id", data.data.card.id),
    );
    const nowReady = status === "ready" && data.data.card.status !== "ready";
    toast.success(nowReady ? "Job card updated. Press “Tell customer: ready” to send a WhatsApp message." : "Job card updated");
    setTick((t) => t + 1);
    onChanged();
  });

  const d = data.data;
  const dirty = d && (status !== d.card.status || (tech || null) !== d.card.assigned_technician_id || (inspection.trim() || null) !== d.card.inspection_notes);

  return (
    <>
      <Modal
        open={Boolean(id)}
        onClose={onClose}
        size="xl"
        title={d ? `Job card ${d.card.job_card_number}` : "Job card"}
        subtitle={d ? `${d.vehicle?.registration_number ?? ""} · ${d.customer?.full_name ?? ""}` : undefined}
        footer={d && (
          <>
            <Button icon={<Plus className="size-4" />} onClick={() => setRecordOpen(true)} className="mr-auto">Record service work</Button>
            {d.card.status === "ready" && (
              <Button variant="success" icon={<MessageCircle className="size-4" />} onClick={() => setWaOpen(true)}>Tell customer: ready</Button>
            )}
            <Button variant="primary" disabled={!dirty} loading={save.busy} onClick={() => void save.run()}>Save changes</Button>
          </>
        )}
      >
        {data.loading && !d ? <Spinner /> : data.error ? <ErrorBanner message={data.error} onRetry={data.reload} /> : d && (
          <div className="grid grid-cols-[1fr_300px] gap-6">
            <div className="flex flex-col gap-5">
              <KeyValue
                cols={3}
                items={[
                  { label: "Vehicle", value: `${d.vehicle?.registration_number ?? "—"} ${[d.vehicle?.brand, d.vehicle?.model].filter(Boolean).join(" ")}` },
                  { label: "Customer", value: `${d.customer?.full_name ?? "—"} ${d.customer?.phone ?? ""}` },
                  { label: "Checked in", value: fmtDateTime(d.card.created_at) },
                  { label: "Mileage", value: d.card.current_mileage ? `${d.card.current_mileage.toLocaleString()} km` : "—" },
                  { label: "Fuel level", value: d.card.fuel_level ?? "—" },
                  { label: "Estimated completion", value: fmtDateTime(d.card.estimated_completion_at) },
                ]}
              />
              <KeyValue cols={2} items={[{ label: "Customer complaint", value: d.card.customer_complaint }, { label: "Requested services", value: d.card.requested_services }]} />
              <Field label="Inspection notes"><Textarea rows={3} value={inspection} onChange={(e) => setInspection(e.target.value)} maxLength={2000} /></Field>
              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wide text-subtle uppercase">Service records & billing</h4>
                {d.records.length === 0 ? (
                  <p className="rounded-md bg-card-2 px-3 py-3 text-sm text-muted">No service work recorded yet. Use “Record service work” to add services, parts used and labour — then bill it at the POS.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {d.records.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg border border-line px-4 py-3">
                        <div className="min-w-0">
                          <div className="truncate font-medium">{r.services_performed}</div>
                          <div className="text-xs text-muted">{fmtDate(r.service_date)} · labour {money(r.labour_cost)} · parts {money(r.parts_cost)}{r.technician_name ? ` · ${r.technician_name}` : ""}</div>
                        </div>
                        <div className="tabular font-semibold">{money(r.total_cost)}</div>
                        {d.billed.has(r.id) ? (
                          <Badge tone="ok">Billed</Badge>
                        ) : can("create_sales") ? (
                          <Button size="sm" variant="primary" icon={<Receipt className="size-3.5" />} onClick={() => navigate(`/pos?serviceRecord=${r.id}`)}>Bill at POS</Button>
                        ) : <Badge tone="warn">Not billed</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <Field label="Status">
                <Select value={status} onChange={(e) => setStatus(e.target.value as JobStatus)}>
                  {JOB_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                </Select>
              </Field>
              <Field label="Technician">
                <Select value={tech} onChange={(e) => setTech(e.target.value)}>
                  <option value="">Unassigned</option>
                  {technicians.filter((t) => t.status !== "inactive" || t.id === d.card.assigned_technician_id).map((t) => <option key={t.id} value={t.id}>{t.full_name}{t.status === "busy" ? " (busy)" : ""}</option>)}
                </Select>
              </Field>
              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wide text-subtle uppercase">Progress history</h4>
                {d.history.length === 0 ? <p className="text-sm text-muted">No status changes yet.</p> : (
                  <ol className="relative flex flex-col gap-3 border-l border-line pl-4">
                    {d.history.map((h) => (
                      <li key={h.id} className="text-sm">
                        <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full bg-brand" />
                        <Badge tone={JOB_TONE[h.new_status as JobStatus] ?? "neutral"}>{titleCase(h.new_status)}</Badge>
                        <div className="mt-0.5 text-xs text-muted">{fmtDateTime(h.created_at)}{h.previous_status ? ` · from ${titleCase(h.previous_status)}` : ""}</div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
        )}
        {save.error && <p className="mt-3 text-sm text-bad">{save.error}</p>}
      </Modal>
      {d && (
        <WhatsAppModal
          key={waOpen ? `wa-${d.card.id}` : "wa-closed"}
          open={waOpen}
          title="Tell the customer the vehicle is ready"
          subtitle={`${d.vehicle?.registration_number ?? ""} · ${d.customer?.full_name ?? ""}`}
          phone={d.customer?.phone ?? ""}
          text={readyMessage(d.card, d.customer, d.vehicle, business)}
          onClose={() => setWaOpen(false)}
        />
      )}
      {d && (
        <ServiceRecordModal
          open={recordOpen}
          card={d.card}
          defaultTechnician={technicians.find((t) => t.id === d.card.assigned_technician_id)?.full_name ?? ""}
          onClose={() => setRecordOpen(false)}
          onSaved={() => { setRecordOpen(false); setTick((t) => t + 1); onChanged(); }}
        />
      )}
    </>
  );
}

interface PartRow { key: string; inventory_part_id: string | null; part_name: string; part_number: string; quantity: string; unit_price: string; stock: number | null }

function ServiceRecordModal({ open, card, defaultTechnician, onClose, onSaved }: { open: boolean; card: JobCard; defaultTechnician: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ services: "", technician: "", mileage: "", date: todayLK(), labour: "", additional: "", discount: "", notes: "", recommended: "", nextDate: "", nextMileage: "" });
  const [parts, setParts] = useState<PartRow[]>([]);

  useEffect(() => {
    if (open) {
      setF({ services: card.requested_services ?? "", technician: defaultTechnician, mileage: card.current_mileage ? String(card.current_mileage) : "", date: todayLK(), labour: "", additional: "", discount: "", notes: "", recommended: "", nextDate: "", nextMileage: "" });
      setParts([]);
    }
  }, [open, card, defaultTechnician]);

  const partsTotal = round2(parts.reduce((s, p) => s + num(p.quantity) * num(p.unit_price), 0));
  const total = Math.max(0, round2(num(f.labour) + partsTotal + num(f.additional) - num(f.discount)));

  const submit = useSubmit(async () => {
    if (!f.services.trim()) throw new Error("Describe the services performed.");
    for (const p of parts) {
      if (!p.part_name.trim() || !Number.isInteger(num(p.quantity)) || num(p.quantity) <= 0) throw new Error("Each part needs a name and a whole-number quantity.");
      if (p.stock !== null && num(p.quantity) > p.stock) throw new Error(`Only ${p.stock} of ${p.part_name} in stock.`);
    }
    const record_data = {
      booking_id: card.booking_id,
      user_id: card.customer_id,
      vehicle_id: card.vehicle_id,
      technician_name: f.technician.trim() || null,
      mileage: f.mileage ? Number(f.mileage) : null,
      service_date: f.date,
      services_performed: f.services.trim(),
      labour_cost: num(f.labour),
      parts_cost: partsTotal,
      additional_cost: num(f.additional),
      discount: num(f.discount),
      technician_notes: f.notes.trim() || null,
      recommended_repairs: f.recommended.trim() || null,
      next_service_date: f.nextDate || null,
      next_service_mileage: f.nextMileage ? Number(f.nextMileage) : null,
    };
    const payload = parts.map((p) => ({
      inventory_part_id: p.inventory_part_id,
      part_name: p.part_name.trim(),
      part_number: p.part_number.trim() || null,
      quantity: Number(p.quantity),
      unit_price: num(p.unit_price),
    }));
    // Same RPC the website uses: creates the record, its parts, and deducts stock atomically.
    const res = throwIfError(await supabase.rpc("create_service_record_with_parts", { record_data, parts: payload }));
    const created = (Array.isArray(res) ? res[0] : res) as { id: string } | undefined;
    if (!created?.id) throw new Error("The service record was not created.");
    throwIfError(await supabase.from("service_records").update({ job_card_id: card.id }).eq("id", created.id));
    toast.success("Service work recorded");
    onSaved();
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title="Record service work"
      subtitle={`Job card ${card.job_card_number}. Parts used are deducted from stock when saved.`}
      footer={
        <>
          <span className="mr-auto text-sm text-muted">Total <b className="tabular text-lg text-ink">{money(total)}</b></span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={submit.busy} onClick={() => void submit.run()}>Save service record</Button>
        </>
      }
    >
      <div className="grid grid-cols-4 gap-4">
        <Field label="Services performed" required className="col-span-4"><Textarea rows={2} value={f.services} onChange={(e) => setF({ ...f, services: e.target.value })} maxLength={2000} /></Field>
        <Field label="Technician"><Input value={f.technician} onChange={(e) => setF({ ...f, technician: e.target.value })} /></Field>
        <Field label="Service date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Mileage (km)"><Input type="number" min={0} value={f.mileage} onChange={(e) => setF({ ...f, mileage: e.target.value })} /></Field>
        <Field label="Labour charge"><MoneyInput value={f.labour} onChange={(e) => setF({ ...f, labour: e.target.value })} /></Field>
      </div>
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-xs font-semibold tracking-wide text-subtle uppercase">Spare parts used</h4>
          <span className="text-sm text-muted">Parts total <b className="tabular text-ink">{money(partsTotal)}</b></span>
        </div>
        <PartSearch onPick={(p) => setParts((prev) => [...prev, { key: crypto.randomUUID(), inventory_part_id: p.id, part_name: p.part_name, part_number: p.part_number ?? "", quantity: "1", unit_price: String(num(p.selling_price)), stock: p.quantity_in_stock }])} />
        {parts.length > 0 && (
          <table className="mt-2 w-full text-sm">
            <thead className="text-[11px] text-muted uppercase"><tr><th className="py-1 text-left">Part</th><th className="w-24">Qty</th><th className="w-36 text-right">Unit price</th><th className="w-32 text-right">Amount</th><th className="w-10" /></tr></thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.key} className="border-t border-line">
                  <td className="py-1.5">{p.part_name}<div className="text-xs text-muted">{p.part_number}{p.stock !== null && ` · ${p.stock} in stock`}</div></td>
                  <td className="px-1"><Input type="number" min={1} step={1} value={p.quantity} onChange={(e) => setParts((x) => x.map((y) => (y.key === p.key ? { ...y, quantity: e.target.value } : y)))} /></td>
                  <td className="px-1"><MoneyInput value={p.unit_price} onChange={(e) => setParts((x) => x.map((y) => (y.key === p.key ? { ...y, unit_price: e.target.value } : y)))} /></td>
                  <td className="tabular text-right">{money(num(p.quantity) * num(p.unit_price))}</td>
                  <td><IconButton label="Remove" onClick={() => setParts((x) => x.filter((y) => y.key !== p.key))}><Trash2 className="size-4" /></IconButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="mt-5 grid grid-cols-4 gap-4">
        <Field label="Additional charges"><MoneyInput value={f.additional} onChange={(e) => setF({ ...f, additional: e.target.value })} /></Field>
        <Field label="Discount"><MoneyInput value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></Field>
        <Field label="Next service date"><Input type="date" value={f.nextDate} onChange={(e) => setF({ ...f, nextDate: e.target.value })} /></Field>
        <Field label="Next service mileage"><Input type="number" min={0} value={f.nextMileage} onChange={(e) => setF({ ...f, nextMileage: e.target.value })} /></Field>
        <Field label="Technician notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <Field label="Recommended repairs" className="col-span-2"><Textarea rows={2} value={f.recommended} onChange={(e) => setF({ ...f, recommended: e.target.value })} /></Field>
      </div>
      {submit.error && <p className="mt-3 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{submit.error}</p>}
    </Modal>
  );
}
