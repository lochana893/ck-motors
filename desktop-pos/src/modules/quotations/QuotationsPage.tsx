import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileDown, FilePlus2, FileText, Pencil, Plus, Printer, Receipt, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { partsByIds, pgSafe, profilesByIds, vehiclesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { addDays, fmtDate, lkRangeToUtc, money, num, round2, titleCase, todayLK } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { Profile, Quotation, QuotationItem, Vehicle } from "@/lib/types";
import { quotationHtml } from "@/print/documents";
import { usePrint } from "@/print/usePrint";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, PageHeader, Spinner, type Tone } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { CustomerPicker, VehicleSelect } from "@/components/ui/Pickers";
import { PartSearch } from "@/components/ui/PartSearch";
import { DateRangePicker, SearchBox, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";

const Q_TONE: Record<Quotation["status"], Tone> = { draft: "neutral", sent: "info", accepted: "ok", rejected: "bad", expired: "warn", converted: "brand" };

export function QuotationsPage() {
  const [range, setRange] = useState<DateRange>(presetRange("90d"));
  const [status, setStatus] = useState("");
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 300);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);

  const list = useAsync(async () => {
    const { gte, lt } = lkRangeToUtc(range.from, range.to);
    let q = supabase.from("pos_quotations").select("*").gte("created_at", gte).lt("created_at", lt).order("created_at", { ascending: false }).limit(1000);
    if (status) q = q.eq("status", status);
    const t = pgSafe(debounced);
    if (t) q = q.or(`quotation_number.ilike.%${t}%,customer_name.ilike.%${t}%,customer_phone.ilike.%${t}%,vehicle_registration.ilike.%${t}%`);
    const rows = throwIfError(await q) as Quotation[];
    const people = await profilesByIds(rows.map((r) => r.customer_id ?? ""));
    return rows.map((r) => ({ ...r, customerLabel: (r.customer_id ? people.get(r.customer_id)?.full_name : r.customer_name) || "—" }));
  }, [range.from, range.to, status, debounced]);

  return (
    <div className="p-6">
      <PageHeader
        title="Quotations"
        subtitle="Estimates for parts and workshop jobs. Accepted quotations convert into a POS sale."
        icon={<FileText className="size-5" />}
        actions={<Button variant="primary" icon={<FilePlus2 className="size-4" />} onClick={() => setEditing({ id: null })}>New quotation</Button>}
      />
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Quotation no., customer, vehicle…" />
          <DateRangePicker value={range} onChange={setRange} />
          <Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All statuses</option>
            {(["draft", "sent", "accepted", "rejected", "expired", "converted"] as const).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
        </Toolbar>
        <DataTable
          rows={list.data}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No quotations" message="Create a quotation to send an estimate to a customer." />}
          columns={[
            { key: "no", header: "Quotation", cell: (r) => <span className="font-semibold">{r.quotation_number}</span> },
            { key: "date", header: "Date", cell: (r) => fmtDate(r.created_at) },
            { key: "cust", header: "Customer", cell: (r) => <div>{r.customerLabel}<div className="text-xs text-muted">{r.customer_phone}</div></div> },
            { key: "veh", header: "Vehicle", cell: (r) => r.vehicle_registration ?? "—" },
            { key: "valid", header: "Valid until", cell: (r) => (r.valid_until ? <span className={r.valid_until < todayLK() && ["draft", "sent"].includes(r.status) ? "text-bad" : ""}>{fmtDate(r.valid_until)}</span> : "—") },
            { key: "tot", header: "Total", align: "right", cell: (r) => money(r.total) },
            { key: "st", header: "Status", cell: (r) => <Badge tone={Q_TONE[r.status]}>{titleCase(r.status)}</Badge> },
          ]}
        />
      </Card>
      <QuotationDetail id={openId} onClose={() => setOpenId(null)} onEdit={(id) => { setOpenId(null); setEditing({ id }); }} onChanged={list.reload} />
      <QuotationEditor state={editing} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); list.reload(); setOpenId(id); }} />
    </div>
  );
}

async function loadQuotation(id: string) {
  const q = throwIfError(await supabase.from("pos_quotations").select("*").eq("id", id).single()) as Quotation;
  const items = throwIfError(await supabase.from("pos_quotation_items").select("*").eq("quotation_id", id).order("line_no")) as QuotationItem[];
  const [people, vehicles] = await Promise.all([profilesByIds([q.customer_id ?? ""]), vehiclesByIds([q.vehicle_id ?? ""])]);
  return { q, items, customer: q.customer_id ? people.get(q.customer_id) ?? null : null, vehicle: q.vehicle_id ? vehicles.get(q.vehicle_id) ?? null : null };
}

function QuotationDetail({ id, onClose, onEdit, onChanged }: { id: string | null; onClose: () => void; onEdit: (id: string) => void; onChanged: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { print, pdf, branding } = usePrint();
  const [tick, setTick] = useState(0);
  const data = useAsync(async () => (id ? loadQuotation(id) : null), [id, tick]);
  const d = data.data;

  const setStatus = useSubmit(async (s: string) => {
    if (!d) return;
    throwIfError(await supabase.rpc("pos_set_quotation_status", { p_id: d.q.id, p_status: s }));
    toast.success(`Quotation marked ${titleCase(s)}`);
    setTick((t) => t + 1);
    onChanged();
  });

  const html = () => (d ? quotationHtml(d.q, d.items, d.customer, d.vehicle, branding) : "");
  const editable = d && ["draft", "sent"].includes(d.q.status);
  const orderDiscount = d ? round2(num(d.q.discount_total) - d.items.reduce((s, i) => s + num(i.line_discount), 0)) : 0;

  return (
    <Modal
      open={Boolean(id)}
      onClose={onClose}
      size="xl"
      title={d ? `Quotation ${d.q.quotation_number}` : "Quotation"}
      subtitle={d ? `${fmtDate(d.q.created_at)}${d.q.valid_until ? ` · valid until ${fmtDate(d.q.valid_until)}` : ""}` : undefined}
      footer={d && (
        <>
          {editable && can("manage_quotations") && <Button icon={<Pencil className="size-4" />} onClick={() => onEdit(d.q.id)} className="mr-auto">Edit</Button>}
          <Button icon={<FileDown className="size-4" />} onClick={() => void pdf(html(), "a4", `${d.q.quotation_number}.pdf`)}>PDF</Button>
          <Button icon={<Printer className="size-4" />} onClick={() => void print(html(), "a4")}>Print</Button>
          {d.q.status !== "converted" && d.q.status !== "rejected" && can("create_sales") && (
            <Button variant="primary" icon={<Receipt className="size-4" />} onClick={() => navigate(`/pos?quotation=${d.q.id}`)}>Convert to sale</Button>
          )}
        </>
      )}
    >
      {data.loading && !d ? <Spinner /> : data.error ? <ErrorBanner message={data.error} onRetry={data.reload} /> : d && (
        <div className="flex flex-col gap-5">
          <div className="flex items-start justify-between gap-4">
            <KeyValue
              cols={3}
              items={[
                { label: "Customer", value: d.customer?.full_name || d.q.customer_name || "—" },
                { label: "Phone", value: d.customer?.phone || d.q.customer_phone || "—" },
                { label: "Vehicle", value: d.q.vehicle_registration || "—" },
              ]}
            />
            <Badge tone={Q_TONE[d.q.status]}>{titleCase(d.q.status)}</Badge>
          </div>
          <table className="w-full text-sm">
            <thead className="border-b border-line text-[11px] tracking-wide text-muted uppercase">
              <tr><th className="py-2 text-left">Item</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Discount</th><th className="text-right">Total</th></tr>
            </thead>
            <tbody>
              {d.items.map((i) => (
                <tr key={i.id} className="border-b border-line">
                  <td className="py-2">{i.description}<div className="text-xs text-muted">{[i.part_number, i.line_type !== "part" ? i.line_type : ""].filter(Boolean).join(" · ")}</div></td>
                  <td className="tabular text-right">{num(i.quantity)}</td>
                  <td className="tabular text-right">{money(i.unit_price, false)}</td>
                  <td className="tabular text-right">{num(i.line_discount) > 0 ? money(i.line_discount, false) : "—"}</td>
                  <td className="tabular text-right font-medium">{money(i.line_total, false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-start justify-between gap-6">
            <div className="flex flex-col gap-2 text-sm">
              {d.q.notes && <p className="text-muted">Notes: {d.q.notes}</p>}
              {can("manage_quotations") && d.q.status !== "converted" && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted">Mark as:</span>
                  {(["sent", "accepted", "rejected", "expired"] as const).filter((s) => s !== d.q.status).map((s) => (
                    <Button key={s} size="sm" variant="ghost" disabled={setStatus.busy} onClick={() => void setStatus.run(s)}>{titleCase(s)}</Button>
                  ))}
                </div>
              )}
              {d.q.converted_sale_id && <Badge tone="brand" className="self-start">Converted to a sale</Badge>}
              {setStatus.error && <p className="text-bad">{setStatus.error}</p>}
            </div>
            <dl className="flex w-72 flex-col gap-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular">{money(d.q.subtotal)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Discount</dt><dd className="tabular">-{money(d.q.discount_total)}</dd></div>
              {orderDiscount > 0 && <div className="flex justify-between text-xs text-subtle"><dt>incl. quotation discount</dt><dd className="tabular">{money(orderDiscount)}</dd></div>}
              <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd className="tabular">{money(d.q.total)}</dd></div>
            </dl>
          </div>
        </div>
      )}
    </Modal>
  );
}

type LineType = "part" | "service" | "labour" | "custom";
interface QLine { key: string; line_type: LineType; inventory_part_id: string | null; description: string; part_number: string | null; quantity: string; unit_price: string; line_discount: string; stock: number | null }

function QuotationEditor({ state, onClose, onSaved }: { state: { id: string | null } | null; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<"registered" | "walkin">("registered");
  const [customer, setCustomer] = useState<Profile | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [walkin, setWalkin] = useState({ name: "", phone: "", reg: "" });
  const [validUntil, setValidUntil] = useState(addDays(todayLK(), 14));
  const [notes, setNotes] = useState("");
  const [orderDiscount, setOrderDiscount] = useState("");
  const [lines, setLines] = useState<QLine[]>([]);
  const [custom, setCustom] = useState({ type: "service" as LineType, description: "", qty: "1", price: "" });

  useEffect(() => {
    if (!state) return;
    setLoadError(null);
    setCustom({ type: "service", description: "", qty: "1", price: "" });
    if (!state.id) {
      setMode("registered"); setCustomer(null); setVehicle(null); setWalkin({ name: "", phone: "", reg: "" });
      setValidUntil(addDays(todayLK(), 14)); setNotes(""); setOrderDiscount(""); setLines([]);
      return;
    }
    let live = true;
    setLoading(true);
    loadQuotation(state.id)
      .then(async (d) => {
        const parts = await partsByIds(d.items.map((i) => i.inventory_part_id ?? ""));
        if (!live) return;
        setMode(d.q.customer_id ? "registered" : "walkin");
        setCustomer(d.customer);
        setVehicle(d.vehicle);
        setWalkin({ name: d.q.customer_name ?? "", phone: d.q.customer_phone ?? "", reg: d.q.vehicle_id ? "" : d.q.vehicle_registration ?? "" });
        setValidUntil(d.q.valid_until ?? "");
        setNotes(d.q.notes ?? "");
        setOrderDiscount(String(round2(num(d.q.discount_total) - d.items.reduce((s, i) => s + num(i.line_discount), 0)) || ""));
        setLines(d.items.map((i) => ({
          key: i.id, line_type: i.line_type, inventory_part_id: i.inventory_part_id, description: i.description, part_number: i.part_number,
          quantity: String(num(i.quantity)), unit_price: String(num(i.unit_price)), line_discount: num(i.line_discount) ? String(num(i.line_discount)) : "",
          stock: i.inventory_part_id ? parts.get(i.inventory_part_id)?.quantity_in_stock ?? null : null,
        })));
      })
      .catch((e: Error) => live && setLoadError(e.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [state]);

  const totals = useMemo(() => {
    const subtotal = round2(lines.reduce((s, l) => s + num(l.quantity) * num(l.unit_price), 0));
    const disc = round2(lines.reduce((s, l) => s + num(l.line_discount), 0) + num(orderDiscount));
    return { subtotal, disc, total: round2(subtotal - disc) };
  }, [lines, orderDiscount]);

  const update = (key: string, patch: Partial<QLine>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = useSubmit(async () => {
    if (!lines.length) throw new Error("Add at least one item.");
    if (mode === "registered" && !customer) throw new Error("Select a customer, or switch to walk-in.");
    if (mode === "walkin" && !walkin.name.trim()) throw new Error("Enter the customer name.");
    for (const l of lines) {
      if (!l.description.trim()) throw new Error("Every line needs a description.");
      if (num(l.quantity) <= 0) throw new Error(`${l.description}: quantity must be more than zero.`);
      if (l.line_type === "part" && !Number.isInteger(num(l.quantity))) throw new Error(`${l.description}: quantity must be a whole number.`);
    }
    if (totals.total < 0) throw new Error("Discounts are larger than the quotation amount.");
    const payload = {
      id: state?.id ?? null,
      customer_id: mode === "registered" ? customer?.id ?? null : null,
      customer_name: mode === "walkin" ? walkin.name.trim() : null,
      customer_phone: mode === "walkin" ? walkin.phone.trim() : null,
      vehicle_id: mode === "registered" ? vehicle?.id ?? null : null,
      vehicle_registration: mode === "registered" ? vehicle?.registration_number ?? null : walkin.reg.trim() || null,
      valid_until: validUntil || null,
      notes: notes.trim() || null,
      order_discount: num(orderDiscount),
      items: lines.map((l) => ({
        line_type: l.line_type, inventory_part_id: l.inventory_part_id, description: l.description.trim(), part_number: l.part_number,
        quantity: num(l.quantity), unit_price: num(l.unit_price), line_discount: num(l.line_discount),
      })),
    };
    const res = throwIfError(await supabase.rpc("pos_save_quotation", { payload })) as { id: string; quotation_number: string };
    toast.success(`Quotation ${res.quotation_number} saved`);
    onSaved(res.id);
  });

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      size="full"
      title={state?.id ? "Edit quotation" : "New quotation"}
      subtitle="Prices are checked by the database when saved. Stock is not reserved by a quotation."
      footer={
        <>
          <span className="mr-auto flex gap-5 text-sm text-muted">
            <span>Subtotal <b className="tabular text-ink">{money(totals.subtotal)}</b></span>
            <span>Discount <b className="tabular text-ink">{money(totals.disc)}</b></span>
            <span>Total <b className="tabular text-lg text-ink">{money(totals.total)}</b></span>
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.busy} disabled={loading} onClick={() => void save.run()}>Save quotation</Button>
        </>
      }
    >
      {loading ? <Spinner /> : loadError ? <ErrorBanner message={loadError} /> : (
        <div className="grid grid-cols-[1fr_320px] gap-6">
          <div className="flex min-w-0 flex-col gap-3">
            <PartSearch onPick={(p) => setLines((x) => [...x, { key: crypto.randomUUID(), line_type: "part", inventory_part_id: p.id, description: p.part_name, part_number: p.part_number, quantity: "1", unit_price: String(num(p.selling_price)), line_discount: "", stock: p.quantity_in_stock }])} />
            <div className="flex items-end gap-2 rounded-lg border border-dashed border-line p-3">
              <Field label="Type" className="w-32">
                <Select value={custom.type} onChange={(e) => setCustom({ ...custom, type: e.target.value as LineType })}>
                  <option value="service">Service</option><option value="labour">Labour</option><option value="custom">Other</option>
                </Select>
              </Field>
              <Field label="Description" className="flex-1"><Input value={custom.description} onChange={(e) => setCustom({ ...custom, description: e.target.value })} maxLength={200} placeholder="e.g. Full service, wheel alignment" /></Field>
              <Field label="Qty" className="w-20"><Input type="number" min={0} value={custom.qty} onChange={(e) => setCustom({ ...custom, qty: e.target.value })} /></Field>
              <Field label="Price" className="w-32"><MoneyInput value={custom.price} onChange={(e) => setCustom({ ...custom, price: e.target.value })} /></Field>
              <Button
                icon={<Plus className="size-4" />}
                disabled={!custom.description.trim() || num(custom.qty) <= 0}
                onClick={() => {
                  setLines((x) => [...x, { key: crypto.randomUUID(), line_type: custom.type, inventory_part_id: null, description: custom.description.trim(), part_number: null, quantity: custom.qty, unit_price: custom.price || "0", line_discount: "", stock: null }]);
                  setCustom({ ...custom, description: "", qty: "1", price: "" });
                }}
              >
                Add
              </Button>
            </div>
            {lines.length === 0 ? <EmptyState title="No items yet" message="Search for spare parts above or add a service / labour line." /> : (
              <table className="w-full text-sm">
                <thead className="text-[11px] text-muted uppercase"><tr><th className="py-1 text-left">Item</th><th className="w-24">Qty</th><th className="w-32">Unit price</th><th className="w-28">Discount</th><th className="w-28 text-right">Amount</th><th className="w-10" /></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key} className="border-t border-line align-top">
                      <td className="py-1.5 pr-2">
                        {l.line_type === "part" ? <div className="pt-1.5">{l.description}</div> : <Input value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} />}
                        <div className="text-xs text-muted">{l.line_type}{l.part_number ? ` · ${l.part_number}` : ""}{l.stock !== null ? ` · ${l.stock} in stock` : ""}</div>
                      </td>
                      <td className="px-1 py-1.5"><Input type="number" min={0} value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} /></td>
                      <td className="px-1 py-1.5"><MoneyInput value={l.unit_price} onChange={(e) => update(l.key, { unit_price: e.target.value })} /></td>
                      <td className="px-1 py-1.5"><MoneyInput value={l.line_discount} onChange={(e) => update(l.key, { line_discount: e.target.value })} /></td>
                      <td className="tabular py-3 text-right">{money(num(l.quantity) * num(l.unit_price) - num(l.line_discount))}</td>
                      <td className="py-1.5"><IconButton label="Remove line" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}><Trash2 className="size-4" /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex rounded-lg border border-line p-0.5 text-sm">
              {(["registered", "walkin"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={"flex-1 rounded-md py-1.5 " + (mode === m ? "bg-card-2 font-semibold" : "text-muted")}>{m === "registered" ? "Registered customer" : "Walk-in"}</button>
              ))}
            </div>
            {mode === "registered" ? (
              <>
                <Field label="Customer" required><CustomerPicker value={customer} onChange={(c) => { setCustomer(c); setVehicle(null); }} /></Field>
                <Field label="Vehicle"><VehicleSelect customerId={customer?.id ?? null} value={vehicle} onChange={setVehicle} /></Field>
              </>
            ) : (
              <>
                <Field label="Customer name" required><Input value={walkin.name} onChange={(e) => setWalkin({ ...walkin, name: e.target.value })} maxLength={120} /></Field>
                <Field label="Phone"><Input value={walkin.phone} onChange={(e) => setWalkin({ ...walkin, phone: e.target.value })} maxLength={30} /></Field>
                <Field label="Vehicle registration"><Input value={walkin.reg} onChange={(e) => setWalkin({ ...walkin, reg: e.target.value.toUpperCase() })} maxLength={20} /></Field>
              </>
            )}
            <Field label="Valid until"><Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
            <Field label="Quotation discount"><MoneyInput value={orderDiscount} onChange={(e) => setOrderDiscount(e.target.value)} /></Field>
            <Field label="Notes"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></Field>
            {save.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}
