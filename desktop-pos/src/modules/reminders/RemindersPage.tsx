import { useMemo, useState } from "react";
import clsx from "clsx";
import { BellRing, Check, Copy, MessageCircle, Pencil, Phone, RotateCcw } from "lucide-react";
import { useSettings } from "@/context/SettingsContext";
import { useToast } from "@/context/ToastContext";
import { useAsync } from "@/hooks/useAsync";
import { profilesByIds, vehiclesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { addDays, fmtDate, todayLK } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { Profile, Vehicle } from "@/lib/types";
import { callPhone, canCall, copyText, DEFAULT_TEMPLATES, fillTemplate, loadMarks, loadTemplate, messageTooLong, openWhatsApp, saveTemplate, setMark, waNumber } from "@/lib/whatsapp";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, PageHeader, StatCard, Tabs } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Field, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";

type Tab = "overdue" | "week" | "month" | "done";

interface DueRow {
  id: string;
  vehicle_id: string;
  service_date: string;
  next_service_date: string;
  next_service_mileage: number | null;
  mileage: number | null;
  services_performed: string;
  vehicle: Vehicle | null;
  owner: Profile | null;
  /** days until due (negative = overdue) */
  days: number;
}

const LOOK_BACK_DAYS = 120;
const LOOK_AHEAD_DAYS = 30;

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function vehicleName(v: Vehicle | null) {
  return [v?.brand, v?.model].filter(Boolean).join(" ") || "vehicle";
}

export function RemindersPage() {
  const toast = useToast();
  const { business } = useSettings();
  const [tab, setTab] = useState<Tab>("overdue");
  const [term, setTerm] = useState("");
  const [marks, setMarks] = useState(loadMarks);
  const [template, setTemplate] = useState(() => loadTemplate("service"));
  const [editOpen, setEditOpen] = useState(false);
  const [preview, setPreview] = useState<DueRow | null>(null);
  const [draft, setDraft] = useState("");

  const today = todayLK();

  const data = useAsync(async () => {
    const from = addDays(today, -LOOK_BACK_DAYS);
    const to = addDays(today, LOOK_AHEAD_DAYS);
    const recs = throwIfError(
      await supabase
        .from("service_records")
        .select("id, vehicle_id, user_id, service_date, next_service_date, next_service_mileage, mileage, services_performed")
        .not("next_service_date", "is", null)
        .gte("next_service_date", from)
        .lte("next_service_date", to)
        .order("next_service_date")
        .limit(2000),
    ) as (Omit<DueRow, "vehicle" | "owner" | "days"> & { user_id: string })[];
    if (!recs.length) return [] as DueRow[];

    // A vehicle that came back for a newer service no longer needs this reminder.
    const vehicleIds = [...new Set(recs.map((r) => r.vehicle_id))];
    const newest = new Map<string, string>();
    for (let i = 0; i < vehicleIds.length; i += 100) {
      const rows = throwIfError(
        await supabase.from("service_records").select("vehicle_id, service_date").in("vehicle_id", vehicleIds.slice(i, i + 100)).order("service_date", { ascending: false }).limit(5000),
      ) as { vehicle_id: string; service_date: string }[];
      for (const r of rows) if (!newest.has(r.vehicle_id) || r.service_date > newest.get(r.vehicle_id)!) newest.set(r.vehicle_id, r.service_date);
    }
    const current = recs.filter((r) => (newest.get(r.vehicle_id) ?? r.service_date) <= r.service_date);
    // One reminder per vehicle (the latest record).
    const byVehicle = new Map<string, (typeof current)[number]>();
    for (const r of current) {
      const prev = byVehicle.get(r.vehicle_id);
      if (!prev || r.service_date > prev.service_date) byVehicle.set(r.vehicle_id, r);
    }
    const list = [...byVehicle.values()];
    const [vehicles, owners] = await Promise.all([vehiclesByIds(list.map((r) => r.vehicle_id)), profilesByIds(list.map((r) => r.user_id))]);
    return list
      .map<DueRow>((r) => ({
        ...r,
        vehicle: vehicles.get(r.vehicle_id) ?? null,
        owner: owners.get(r.user_id) ?? null,
        days: daysBetween(today, r.next_service_date),
      }))
      .sort((a, b) => a.next_service_date.localeCompare(b.next_service_date));
  }, [today]);

  const message = (r: DueRow, text = template) =>
    fillTemplate(text, {
      name: r.owner?.full_name || "Customer",
      vehicle: vehicleName(r.vehicle),
      reg: r.vehicle?.registration_number ?? "",
      due: fmtDate(r.next_service_date),
      km: r.next_service_mileage ? ` (හෝ කි.මී. ${r.next_service_mileage.toLocaleString("en-LK")})` : "",
      phone: business.phone,
      business: business.name || "CK Motors",
    });

  const groups = useMemo(() => {
    const all = data.data ?? [];
    const t = term.trim().toLowerCase();
    const match = (r: DueRow) =>
      !t || [r.owner?.full_name, r.owner?.phone, r.vehicle?.registration_number, r.vehicle?.brand, r.vehicle?.model].some((x) => x?.toLowerCase().includes(t));
    const open = all.filter((r) => !marks[r.id]);
    return {
      overdue: open.filter((r) => r.days < 0).filter(match),
      week: open.filter((r) => r.days >= 0 && r.days <= 7).filter(match),
      month: open.filter((r) => r.days > 7).filter(match),
      done: all.filter((r) => marks[r.id]).filter(match),
    };
  }, [data.data, term, marks]);

  const rows = groups[tab];

  const mark = (r: DueRow, on: boolean) => setMarks(setMark(r.id, on));

  const send = async (r: DueRow, text: string) => {
    const err = await openWhatsApp(r.owner?.phone, text);
    if (err) return toast.error(err);
    mark(r, true);
    setPreview(null);
    toast.success(`WhatsApp opened for ${r.owner?.full_name ?? "the customer"}. Press Send in WhatsApp.`);
  };

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        title="Service Reminders"
        subtitle="Customers whose next service is due, from the service records. Send a WhatsApp reminder with one click."
        icon={<BellRing className="size-5" />}
        actions={<Button icon={<Pencil className="size-4" />} onClick={() => setEditOpen(true)}>Edit message</Button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Overdue" value={String(groups.overdue.length)} tone={groups.overdue.length ? "brand" : "default"} hint={`last ${LOOK_BACK_DAYS} days`} />
        <StatCard label="Due in 7 days" value={String(groups.week.length)} />
        <StatCard label="Due in 8–30 days" value={String(groups.month.length)} />
        <StatCard label="Reminded" value={String(groups.done.length)} tone="ok" hint="on this device" />
      </div>
      <div className="mb-3 overflow-x-auto">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: "overdue", label: `Overdue (${groups.overdue.length})` },
            { key: "week", label: `This week (${groups.week.length})` },
            { key: "month", label: `Next 30 days (${groups.month.length})` },
            { key: "done", label: `Reminded (${groups.done.length})` },
          ]}
        />
      </div>
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Search name, phone or vehicle number…" />
        </Toolbar>
        <DataTable
          rows={data.data ? rows : undefined}
          loading={data.loading}
          error={data.error}
          onRetry={data.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => { setPreview(r); setDraft(message(r)); }}
          empty={
            <EmptyState
              title={tab === "done" ? "No reminders sent yet" : "Nobody in this list"}
              message={tab === "done" ? "Customers you remind are moved here." : "Next service dates come from the service records (Workshop). Fill in “Next service date” when you save a service record."}
            />
          }
          columns={[
            {
              key: "due",
              header: "Due",
              cell: (r) => (
                <div>
                  <div className="font-semibold">{fmtDate(r.next_service_date)}</div>
                  <Badge tone={r.days < 0 ? "bad" : r.days <= 7 ? "warn" : "neutral"}>
                    {r.days < 0 ? `${-r.days} days late` : r.days === 0 ? "Today" : `in ${r.days} days`}
                  </Badge>
                </div>
              ),
            },
            {
              key: "c",
              header: "Customer",
              cell: (r) => (
                <div>
                  <div className="font-medium">{r.owner?.full_name ?? "—"}</div>
                  <div className={clsx("text-xs", waNumber(r.owner?.phone) ? "text-muted" : "text-bad")}>{r.owner?.phone || "No phone number"}</div>
                  <div className="text-xs text-muted md:hidden">{r.vehicle?.registration_number ?? ""} {vehicleName(r.vehicle)}</div>
                </div>
              ),
            },
            {
              key: "v",
              header: "Vehicle",
              className: "hidden md:table-cell",
              cell: (r) => (
                <div>
                  <div className="font-medium">{r.vehicle?.registration_number ?? "—"}</div>
                  <div className="text-xs text-muted">{vehicleName(r.vehicle)}{r.next_service_mileage ? ` · at ${r.next_service_mileage.toLocaleString("en-LK")} km` : ""}</div>
                </div>
              ),
            },
            { key: "l", header: "Last service", className: "hidden lg:table-cell", cell: (r) => <div><div>{fmtDate(r.service_date)}</div><div className="max-w-56 truncate text-xs text-muted">{r.services_performed}</div></div> },
            {
              key: "a",
              header: "",
              align: "right",
              cell: (r) => (
                <div className="flex flex-col items-end gap-1.5 md:flex-row md:justify-end" onClick={(e) => e.stopPropagation()}>
                  {marks[r.id] ? (
                    <>
                      <span className="self-center text-xs text-ok">Sent {fmtDate(marks[r.id])}</span>
                      <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => mark(r, false)}>Undo</Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" variant="success" icon={<MessageCircle className="size-3.5" />} disabled={!waNumber(r.owner?.phone)} onClick={() => { setPreview(r); setDraft(message(r)); }}>WhatsApp</Button>
                      {canCall() && <Button size="sm" icon={<Phone className="size-3.5" />} disabled={!waNumber(r.owner?.phone)} onClick={() => void callPhone(r.owner?.phone).then((e) => e && toast.error(e))}>Call</Button>}
                      <Button size="sm" variant="ghost" icon={<Check className="size-3.5" />} title="Mark as reminded (for example after a phone call)" onClick={() => mark(r, true)}>Done</Button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={`Remind ${preview?.owner?.full_name ?? "customer"}`}
        subtitle={preview ? `${preview.vehicle?.registration_number ?? ""} · ${preview.owner?.phone ?? "no phone"}` : undefined}
        size="md"
        footer={
          preview && (
            <>
              <Button icon={<Copy className="size-4" />} onClick={() => void copyText(draft).then((ok) => (ok ? toast.success("Message copied") : toast.error("Could not copy")))}>Copy</Button>
              {canCall() && <Button icon={<Phone className="size-4" />} onClick={() => void callPhone(preview.owner?.phone).then((e) => e && toast.error(e))}>Call</Button>}
              <Button variant="success" icon={<MessageCircle className="size-4" />} disabled={!waNumber(preview.owner?.phone) || !draft.trim()} onClick={() => void send(preview, draft)}>Open in WhatsApp</Button>
            </>
          )
        }
      >
        {preview && (
          <div className="flex flex-col gap-3">
            <Field label="Message (you can change it before sending)" error={messageTooLong(draft) ? "This message is too long for WhatsApp to receive in one go: the end will be cut off. Make it shorter, or press Copy and paste it in WhatsApp." : null}>
              <Textarea rows={9} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1500} />
            </Field>
            <p className="text-xs text-muted">WhatsApp opens with this message. Press <b>Send</b> there. The customer is then moved to “Reminded”.</p>
            {!waNumber(preview.owner?.phone) && <p className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">This customer has no valid phone number. Add it on the website (Customers) first.</p>}
          </div>
        )}
      </Modal>

      <TemplateModal
        key={editOpen ? "open" : "closed"}
        open={editOpen}
        value={template}
        onClose={() => setEditOpen(false)}
        onSave={(t) => { saveTemplate("service", t); setTemplate(loadTemplate("service")); setEditOpen(false); toast.success("Message saved on this device"); }}
        defaultText={DEFAULT_TEMPLATES.service}
        help="{name} customer · {vehicle} make and model · {reg} number plate · {due} due date · {km} due kilometres · {phone} your phone · {business} business name"
      />
    </div>
  );
}

export function TemplateModal({ open, value, defaultText, help, title = "Reminder message", onClose, onSave }: {
  open: boolean; value: string; defaultText: string; help: string; title?: string; onClose: () => void; onSave: (t: string) => void;
}) {
  // Mount with key={open ? "open" : "closed"} so each opening starts from the saved text.
  const [text, setText] = useState(value);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle="Saved on this device"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => setText(defaultText)}>Use the standard text</Button>
          <Button variant="primary" disabled={!text.trim()} onClick={() => onSave(text)}>Save</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} maxLength={1500} />
        <p className="text-xs text-muted">These words are replaced automatically: {help}</p>
      </div>
    </Modal>
  );
}
