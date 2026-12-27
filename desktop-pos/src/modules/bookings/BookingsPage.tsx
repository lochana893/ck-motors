import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CalendarCheck, CalendarClock, CarFront, CheckCircle2, MessageCircle, Wrench, XCircle } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useSettings } from "@/context/SettingsContext";
import { WhatsAppModal } from "@/components/ui/WhatsAppModal";
import { bookingMessage } from "@/lib/messages";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { listTechnicians, profilesByIds, vehiclesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { addDays, fmtDate, fmtDateTime, titleCase, todayLK } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { JobCard, Profile, Vehicle } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, Notice, PageHeader, Spinner, StatCard, type Tone } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Field, Input, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";
import { CreateJobCardModal, JOB_TONE } from "../workshop/WorkshopPage";
import { BOOKINGS_CHANGED } from "@/app/useBookingAlerts";

// Website bookings (public.bookings). Same statuses as the website admin panel. Every status
// change is saved to the same table, so the website and the customer see it immediately; the
// database also sends the customer a "Booking Status Updated" notification.
export const BOOKING_STATUSES = [
  "pending", "confirmed", "vehicle_received", "inspection", "repair_in_progress",
  "waiting_for_parts", "ready_for_collection", "completed", "cancelled",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_TONE: Record<string, Tone> = {
  pending: "warn", confirmed: "info", vehicle_received: "brand", inspection: "brand", repair_in_progress: "brand",
  waiting_for_parts: "warn", ready_for_collection: "ok", completed: "ok", cancelled: "neutral",
};
const OPEN: string[] = ["pending", "confirmed"];
const IN_WORKSHOP: string[] = ["vehicle_received", "inspection", "repair_in_progress", "waiting_for_parts", "ready_for_collection"];

export interface Booking {
  id: string;
  booking_reference: string;
  user_id: string;
  vehicle_id: string;
  service_id: string | null;
  service_name_snapshot: string | null;
  booking_date: string;
  booking_time: string;
  mileage: number | null;
  problem_description: string | null;
  status: string;
  admin_notes: string | null;
  created_at: string;
}
type Row = Booking & { customer?: Profile; vehicle?: Vehicle; job?: Pick<JobCard, "id" | "job_card_number" | "status"> };

const COLUMNS = "id, booking_reference, user_id, vehicle_id, service_id, service_name_snapshot, booking_date, booking_time, mileage, problem_description, status, admin_notes, created_at";
const FILTERS = [
  { key: "open", label: "To do" },
  { key: "pending", label: "Needs confirmation" },
  { key: "today", label: "Today" },
  { key: "workshop", label: "In workshop" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
] as const;

export const fmtTime = (t: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? "");
  if (!m) return t ?? "—";
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "am" : "pm"}`;
};

async function withPeople(rows: Booking[]): Promise<Row[]> {
  const [people, vehicles, jobs] = await Promise.all([
    profilesByIds(rows.map((r) => r.user_id)),
    vehiclesByIds(rows.map((r) => r.vehicle_id)),
    rows.length
      ? supabase.from("job_cards").select("id, job_card_number, status, booking_id").in("booking_id", rows.map((r) => r.id)).neq("status", "cancelled").then((r) => (r.data ?? []) as (Pick<JobCard, "id" | "job_card_number" | "status"> & { booking_id: string })[])
      : Promise.resolve([]),
  ]);
  return rows.map((r) => ({ ...r, customer: people.get(r.user_id), vehicle: vehicles.get(r.vehicle_id), job: jobs.find((j) => j.booking_id === r.id) }));
}

export function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<string>(params.get("filter") ?? "open");
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 250);
  const [openId, setOpenId] = useState<string | null>(params.get("open"));

  useEffect(() => {
    if (params.get("filter") || params.get("open")) setParams({}, { replace: true });
  }, [params, setParams]);

  const today = todayLK();
  const list = useAsync(async () => {
    let q = supabase.from("bookings").select(COLUMNS).limit(1000);
    if (filter === "open") q = q.in("status", OPEN).order("booking_date").order("booking_time");
    else if (filter === "pending") q = q.eq("status", "pending").order("booking_date").order("booking_time");
    else if (filter === "today") q = q.eq("booking_date", today).neq("status", "cancelled").order("booking_time");
    else if (filter === "workshop") q = q.in("status", IN_WORKSHOP).order("booking_date");
    else if (filter === "all") q = q.order("booking_date", { ascending: false }).order("booking_time", { ascending: false });
    else q = q.eq("status", filter).order("booking_date", { ascending: false });
    return withPeople(throwIfError(await q) as Booking[]);
  }, [filter, today]);

  const stats = useAsync(async () => {
    const count = async (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => (await build(base())).count ?? 0;
    const base = () => supabase.from("bookings").select("id", { count: "exact", head: true });
    const [pending, todayCount, week, workshop] = await Promise.all([
      count((q) => q.eq("status", "pending")),
      count((q) => q.eq("booking_date", today).neq("status", "cancelled")),
      count((q) => q.gte("booking_date", today).lte("booking_date", addDays(today, 7)).in("status", OPEN)),
      count((q) => q.in("status", IN_WORKSHOP)),
    ]);
    return { pending, today: todayCount, week, workshop };
  }, [today, list.data]);

  // New website bookings appear without pressing refresh.
  useEffect(() => {
    const t = setInterval(() => list.reload(), 60_000);
    const onNew = () => list.reload();
    window.addEventListener(BOOKINGS_CHANGED, onNew);
    return () => { clearInterval(t); window.removeEventListener(BOOKINGS_CHANGED, onNew); };
  }, [list.reload]);

  const rows = useMemo(() => {
    const t = debounced.trim().toLowerCase();
    return (list.data ?? []).filter((r) => !t || [r.booking_reference, r.customer?.full_name, r.customer?.phone, r.vehicle?.registration_number, r.service_name_snapshot].some((v) => v?.toLowerCase().includes(t)));
  }, [list.data, debounced]);

  return (
    <div className="p-6">
      <PageHeader title="Bookings" subtitle="Service bookings made on the website. Confirm them, reschedule, and open a job card when the vehicle arrives." icon={<CalendarCheck className="size-5" />} />
      <div className="mb-4 grid grid-cols-4 gap-3">
        <StatCard label="Needs confirmation" value={stats.data?.pending ?? "…"} tone={stats.data?.pending ? "warn" : "default"} icon={<CalendarClock className="size-4" />} />
        <StatCard label="Today" value={stats.data?.today ?? "…"} icon={<CalendarCheck className="size-4" />} />
        <StatCard label="Next 7 days" value={stats.data?.week ?? "…"} hint="Pending + confirmed" />
        <StatCard label="In workshop" value={stats.data?.workshop ?? "…"} icon={<Wrench className="size-4" />} />
      </div>
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Reference, customer, phone, vehicle…" />
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <Button key={f.key} size="sm" variant={filter === f.key ? "dark" : "ghost"} onClick={() => setFilter(f.key)}>{f.label}</Button>
            ))}
          </div>
        </Toolbar>
        <DataTable
          rows={rows}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No bookings" message={filter === "open" ? "Nothing waiting. New website bookings show here automatically." : undefined} />}
          columns={[
            { key: "d", header: "Date & time", cell: (r) => <div><div className={"font-semibold " + (r.booking_date === today ? "text-brand" : "")}>{r.booking_date === today ? "Today" : fmtDate(r.booking_date)}</div><div className="text-xs text-muted">{fmtTime(r.booking_time)}</div></div> },
            { key: "ref", header: "Reference", cell: (r) => <span className="font-mono text-xs">{r.booking_reference}</span> },
            { key: "c", header: "Customer", cell: (r) => <div><div className="font-medium">{r.customer?.full_name ?? "—"}</div><div className="text-xs text-muted">{r.customer?.phone ?? ""}</div></div> },
            { key: "v", header: "Vehicle", cell: (r) => <div><div className="font-medium">{r.vehicle?.registration_number ?? "—"}</div><div className="text-xs text-muted">{[r.vehicle?.brand, r.vehicle?.model].filter(Boolean).join(" ")}</div></div> },
            { key: "s", header: "Service", cell: (r) => <span className="line-clamp-2">{r.service_name_snapshot ?? "—"}</span> },
            { key: "st", header: "Status", cell: (r) => <Badge tone={BOOKING_TONE[r.status] ?? "neutral"}>{titleCase(r.status)}</Badge> },
            { key: "j", header: "Job card", cell: (r) => (r.job ? <span className="font-mono text-xs">{r.job.job_card_number}</span> : <span className="text-subtle">—</span>) },
          ]}
        />
      </Card>
      <BookingDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => list.reload()} />
    </div>
  );
}

export function BookingDetail({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = useAuth();
  const manage = can("manage_workshop");
  const [tick, setTick] = useState(0);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("");
  const [rescheduling, setRescheduling] = useState(false);
  const [checkIn, setCheckIn] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const { business } = useSettings();
  const techs = useAsync(listTechnicians, []);

  const data = useAsync(async () => {
    if (!id) return null;
    const b = throwIfError(await supabase.from("bookings").select(COLUMNS).eq("id", id).single()) as Booking;
    const [row] = await withPeople([b]);
    return row!;
  }, [id, tick]);
  const b = data.data;
  useEffect(() => { if (b) { setNotes(b.admin_notes ?? ""); setStatus(b.status); } }, [b]);

  const refresh = () => { setTick((t) => t + 1); onChanged(); };

  const setBookingStatus = useSubmit(async (next: string, confirmText?: string) => {
    if (!b) return;
    if (confirmText && !window.confirm(confirmText)) return;
    throwIfError(await supabase.from("bookings").update({ status: next }).eq("id", b.id));
    toast.success(`Booking ${b.booking_reference} → ${titleCase(next)}. The customer is notified on the website.`);
    refresh();
  });
  const saveNotes = useSubmit(async () => {
    if (!b) return;
    throwIfError(await supabase.from("bookings").update({ admin_notes: notes.trim() || null }).eq("id", b.id));
    toast.success("Notes saved");
    refresh();
  });

  const final = b && (b.status === "completed" || b.status === "cancelled");
  const customerLine = b ? [b.customer?.full_name, b.customer?.phone, b.customer?.email].filter(Boolean).join(" · ") : "";

  return (
    <>
      <Modal
        open={Boolean(id)}
        onClose={onClose}
        size="xl"
        title={b ? `Booking ${b.booking_reference}` : "Booking"}
        subtitle={b ? `${fmtDate(b.booking_date)} at ${fmtTime(b.booking_time)} · received ${fmtDateTime(b.created_at)}` : undefined}
        footer={b && manage && (
          <>
            {!final && <Button className="mr-auto" variant="ghost" icon={<XCircle className="size-4" />} loading={setBookingStatus.busy} onClick={() => void setBookingStatus.run("cancelled", `Cancel booking ${b.booking_reference}? The customer will be notified.`)}>Cancel booking</Button>}
            {!final && !b.job && <Button icon={<CalendarClock className="size-4" />} onClick={() => setRescheduling(true)}>Reschedule</Button>}
            {b.status === "pending" && <Button variant="success" icon={<CheckCircle2 className="size-4" />} loading={setBookingStatus.busy} onClick={() => void setBookingStatus.run("confirmed")}>Confirm booking</Button>}
            {b.status === "confirmed" && <Button icon={<MessageCircle className="size-4" />} onClick={() => setWaOpen(true)}>WhatsApp confirmation</Button>}
            {b.job
              ? <Button variant="primary" icon={<Wrench className="size-4" />} onClick={() => navigate(`/workshop?open=${b.job!.id}`)}>Open job card {b.job.job_card_number}</Button>
              : !final && b.customer && b.vehicle && <Button variant="primary" icon={<CarFront className="size-4" />} onClick={() => setCheckIn(true)}>Vehicle arrived → job card</Button>}
          </>
        )}
      >
        {data.loading && !b ? <Spinner /> : data.error ? <ErrorBanner message={data.error} onRetry={data.reload} /> : b && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={BOOKING_TONE[b.status] ?? "neutral"}>{titleCase(b.status)}</Badge>
              {b.job && <Badge tone={JOB_TONE[b.job.status as keyof typeof JOB_TONE] ?? "neutral"}>Job {b.job.job_card_number}: {titleCase(b.job.status)}</Badge>}
              {b.booking_date < todayLK() && OPEN.includes(b.status) && <Badge tone="bad">Date has passed</Badge>}
            </div>
            <KeyValue cols={3} items={[
              { label: "Customer", value: customerLine || "—" },
              { label: "Vehicle", value: b.vehicle ? [b.vehicle.registration_number, b.vehicle.brand, b.vehicle.model, b.vehicle.manufacture_year].filter(Boolean).join(" · ") : "—" },
              { label: "Service", value: b.service_name_snapshot ?? "—" },
              { label: "Date & time", value: `${fmtDate(b.booking_date)} · ${fmtTime(b.booking_time)}` },
              { label: "Mileage (from customer)", value: b.mileage != null ? `${b.mileage.toLocaleString("en-LK")} km` : "—" },
              { label: "Last recorded mileage", value: b.vehicle?.mileage != null ? `${Number(b.vehicle.mileage).toLocaleString("en-LK")} km` : "—" },
            ]} />
            <div>
              <h4 className="mb-1 text-xs font-semibold tracking-wide text-subtle uppercase">Customer's problem description</h4>
              <p className="rounded-lg border border-line bg-canvas px-3 py-2 text-sm whitespace-pre-wrap">{b.problem_description || "—"}</p>
            </div>
            {manage ? (
              <div className="grid grid-cols-[1fr_260px] gap-4">
                <Field label="Staff notes" hint="Visible to staff on the website admin panel">
                  <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
                </Field>
                <div className="flex flex-col gap-3">
                  <Field label="Status">
                    <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                      {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                    </Select>
                  </Field>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={status === b.status} loading={setBookingStatus.busy} onClick={() => void setBookingStatus.run(status, status === "cancelled" ? `Cancel booking ${b.booking_reference}? The customer will be notified.` : undefined)}>Update status</Button>
                    <Button size="sm" disabled={(notes.trim() || null) === (b.admin_notes?.trim() || null)} loading={saveNotes.busy} onClick={() => void saveNotes.run()}>Save notes</Button>
                  </div>
                </div>
              </div>
            ) : (
              <Notice>You can view bookings. Ask an administrator for the "Workshop" permission to change them.</Notice>
            )}
            {(setBookingStatus.error || saveNotes.error) && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{setBookingStatus.error || saveNotes.error}</p>}
          </div>
        )}
      </Modal>
      <RescheduleModal booking={rescheduling ? b ?? null : null} onClose={() => setRescheduling(false)} onSaved={() => { setRescheduling(false); refresh(); }} />
      {b && (
        <WhatsAppModal
          key={waOpen ? `wa-${b.id}-${b.booking_date}-${b.booking_time}` : "wa-closed"}
          open={waOpen}
          title={`Send booking ${b.booking_reference} confirmation`}
          subtitle={b.customer?.full_name ?? undefined}
          phone={b.customer?.phone ?? ""}
          text={bookingMessage(b, fmtTime(b.booking_time), b.customer, b.vehicle, business)}
          onClose={() => setWaOpen(false)}
        />
      )}
      <CreateJobCardModal
        open={checkIn && Boolean(b?.customer && b?.vehicle)}
        technicians={techs.data ?? []}
        booking={b && b.customer && b.vehicle ? { id: b.id, reference: b.booking_reference, customer: b.customer, vehicle: b.vehicle, mileage: b.mileage, complaint: b.problem_description, services: b.service_name_snapshot } : null}
        onClose={() => setCheckIn(false)}
        onCreated={(jobId) => { setCheckIn(false); refresh(); onClose(); navigate(`/workshop?open=${jobId}`); }}
      />
    </>
  );
}

function RescheduleModal({ booking, onClose, onSaved }: { booking: Booking | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  useEffect(() => { if (booking) { setDate(booking.booking_date); setTime(""); } }, [booking]);

  // Same availability rules as the website (business hours, blocked dates, slot capacity).
  const slots = useAsync(async () => {
    if (!booking || !date) return [];
    const { data, error } = await supabase.rpc("get_available_booking_slots", { target_date: date });
    if (error) throw new Error(error.message);
    return (data ?? []) as { slot_time: string; remaining_capacity: number }[];
  }, [booking?.id, date]);

  const save = useSubmit(async () => {
    if (!booking) return;
    if (!date || !time) throw new Error("Choose a date and an available time.");
    throwIfError(await supabase.from("bookings").update({ booking_date: date, booking_time: time }).eq("id", booking.id));
    toast.success(`Booking ${booking.booking_reference} moved to ${fmtDate(date)} ${fmtTime(time)}`);
    onSaved();
  });

  return (
    <Modal
      open={Boolean(booking)}
      onClose={onClose}
      title={`Reschedule ${booking?.booking_reference ?? ""}`}
      subtitle={booking ? `Now: ${fmtDate(booking.booking_date)} at ${fmtTime(booking.booking_time)}` : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} disabled={!time} onClick={() => void save.run()}>Save new time</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Field label="New date" required><Input type="date" min={todayLK()} value={date} onChange={(e) => { setDate(e.target.value); setTime(""); }} /></Field>
        <Field label="Available times" required hint="From the website's business hours and booking limits">
          {slots.loading ? <Spinner /> : slots.error ? <p className="text-sm text-bad">{slots.error}</p> : (slots.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">No free times on this date (closed, blocked or fully booked).</p>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {(slots.data ?? []).map((s) => (
                <button key={s.slot_time} type="button" onClick={() => setTime(s.slot_time)}
                  className={"rounded-lg border px-2 py-2 text-sm " + (time === s.slot_time ? "border-brand bg-brand text-white" : "border-line hover:bg-card-2")}>
                  {fmtTime(s.slot_time)}<span className={"block text-[10px] " + (time === s.slot_time ? "text-white/80" : "text-muted")}>{s.remaining_capacity} free</span>
                </button>
              ))}
            </div>
          )}
        </Field>
        {save.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
      </div>
    </Modal>
  );
}
