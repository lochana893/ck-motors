import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, ClipboardList, FileDown, HandCoins, PackageCheck, Pencil, Plus, Printer, Send, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { listSuppliers, partsByIds, profilesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, lkRangeToUtc, money, num, round2, titleCase } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/ids";
import { supabase } from "@/lib/supabase";
import type { PurchaseOrder, PurchaseOrderItem, Supplier } from "@/lib/types";
import { purchaseOrderHtml } from "@/print/documents";
import { usePrint } from "@/print/usePrint";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, Notice, PageHeader, Spinner } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PartSearch } from "@/components/ui/PartSearch";
import { DateRangePicker, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";
import { PaySupplierModal, PO_TONE } from "../suppliers/SuppliersPage";

interface Receipt { id: string; grn_number: string; total: number; notes: string | null; received_by: string; received_at: string }

export function PurchasesPage() {
  const { can } = useAuth();
  const [range, setRange] = useState<DateRange>(presetRange("90d"));
  const [status, setStatus] = useState("open");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const suppliers = useAsync(() => listSuppliers(false), []);

  const list = useAsync(async () => {
    const { gte, lt } = lkRangeToUtc(range.from, range.to);
    let q = supabase.from("pos_purchase_orders").select("*").order("created_at", { ascending: false }).limit(1000);
    if (status === "open") q = q.in("status", ["draft", "ordered", "partially_received"]);
    else {
      q = q.gte("created_at", gte).lt("created_at", lt);
      if (status) q = q.eq("status", status);
    }
    return throwIfError(await q) as PurchaseOrder[];
  }, [range.from, range.to, status]);

  const supplierName = (id: string) => suppliers.data?.find((s) => s.id === id)?.supplier_name ?? "—";

  return (
    <div className="p-6">
      <PageHeader
        title="Purchase Orders"
        subtitle="Order parts from suppliers and receive goods into stock (GRN). Received goods add to the supplier balance."
        icon={<ClipboardList className="size-5" />}
        actions={can("manage_purchases") && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ id: null })}>New purchase order</Button>}
      />
      <Card padded={false}>
        <Toolbar>
          <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="open">Open orders (any date)</option>
            <option value="">All statuses</option>
            {(["draft", "ordered", "partially_received", "received", "cancelled"] as const).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
          {status !== "open" && <DateRangePicker value={range} onChange={setRange} />}
        </Toolbar>
        <DataTable
          rows={list.data}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No purchase orders" />}
          columns={[
            { key: "n", header: "PO", cell: (r) => <span className="font-semibold">{r.po_number}</span> },
            { key: "s", header: "Supplier", cell: (r) => supplierName(r.supplier_id) },
            { key: "d", header: "Order date", cell: (r) => fmtDate(r.order_date) },
            { key: "e", header: "Expected", cell: (r) => fmtDate(r.expected_date) },
            { key: "t", header: "Total", align: "right", cell: (r) => money(r.total) },
            { key: "st", header: "Status", cell: (r) => <Badge tone={PO_TONE[r.status]}>{titleCase(r.status)}</Badge> },
          ]}
        />
      </Card>
      <PurchaseOrderDetail id={openId} suppliers={suppliers.data ?? []} onClose={() => setOpenId(null)} onEdit={(id) => { setOpenId(null); setEditing({ id }); }} onChanged={list.reload} />
      <PurchaseOrderEditor state={editing} suppliers={suppliers.data ?? []} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); list.reload(); setOpenId(id); }} />
    </div>
  );
}

async function loadPo(id: string) {
  const po = throwIfError(await supabase.from("pos_purchase_orders").select("*").eq("id", id).single()) as PurchaseOrder;
  const [items, receipts] = await Promise.all([
    supabase.from("pos_purchase_order_items").select("*").eq("purchase_order_id", id).then((r) => throwIfError(r) as PurchaseOrderItem[]),
    supabase.from("pos_goods_receipts").select("id, grn_number, total, notes, received_by, received_at").eq("purchase_order_id", id).order("received_at").then((r) => throwIfError(r) as Receipt[]),
  ]);
  const people = await profilesByIds(receipts.map((r) => r.received_by));
  return { po, items, receipts: receipts.map((r) => ({ ...r, by: people.get(r.received_by)?.full_name ?? "—" })) };
}

function PurchaseOrderDetail({ id, suppliers, onClose, onEdit, onChanged }: { id: string | null; suppliers: Supplier[]; onClose: () => void; onEdit: (id: string) => void; onChanged: () => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const { print, pdf, branding } = usePrint();
  const [tick, setTick] = useState(0);
  const [receiving, setReceiving] = useState(false);
  const [paying, setPaying] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const data = useAsync(async () => (id ? loadPo(id) : null), [id, tick]);
  const d = data.data;
  const supplier = suppliers.find((s) => s.id === d?.po.supplier_id);
  const refresh = () => { setTick((t) => t + 1); onChanged(); };

  const setStatus = useSubmit(async (s: "ordered" | "cancelled") => {
    if (!d) return;
    throwIfError(await supabase.rpc("pos_set_purchase_order_status", { p_id: d.po.id, p_status: s }));
    toast.success(s === "ordered" ? `${d.po.po_number} marked as ordered` : `${d.po.po_number} cancelled`);
    setCancelOpen(false);
    refresh();
  });
  const html = () => (d ? purchaseOrderHtml(d.po, d.items, supplier, branding) : "");
  const manage = can("manage_purchases");

  return (
    <>
      <Modal
        open={Boolean(id)}
        onClose={onClose}
        size="xl"
        title={d ? `Purchase order ${d.po.po_number}` : "Purchase order"}
        subtitle={d ? `${supplier?.supplier_name ?? ""} · ${fmtDate(d.po.order_date)}` : undefined}
        footer={d && (
          <>
            {manage && ["draft", "ordered"].includes(d.po.status) && <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setCancelOpen(true)} className="mr-auto">Cancel PO</Button>}
            {manage && d.po.status === "draft" && <Button icon={<Pencil className="size-4" />} onClick={() => onEdit(d.po.id)}>Edit</Button>}
            <Button icon={<FileDown className="size-4" />} onClick={() => void pdf(html(), "a4", `${d.po.po_number}.pdf`)}>PDF</Button>
            <Button icon={<Printer className="size-4" />} onClick={() => void print(html(), "a4")}>Print</Button>
            {manage && d.receipts.length > 0 && <Button icon={<HandCoins className="size-4" />} onClick={() => setPaying(true)}>Pay supplier</Button>}
            {manage && d.po.status === "draft" && <Button variant="primary" icon={<Send className="size-4" />} loading={setStatus.busy} onClick={() => void setStatus.run("ordered")}>Mark as ordered</Button>}
            {manage && ["ordered", "partially_received"].includes(d.po.status) && <Button variant="primary" icon={<PackageCheck className="size-4" />} onClick={() => setReceiving(true)}>Receive goods</Button>}
          </>
        )}
      >
        {data.loading && !d ? <Spinner /> : data.error ? <ErrorBanner message={data.error} onRetry={data.reload} /> : d && (
          <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between">
              <KeyValue cols={3} items={[
                { label: "Supplier", value: supplier?.supplier_name ?? "—" },
                { label: "Expected", value: fmtDate(d.po.expected_date) },
                { label: "Order total", value: money(d.po.total) },
              ]} />
              <Badge tone={PO_TONE[d.po.status]}>{titleCase(d.po.status)}</Badge>
            </div>
            <table className="w-full text-sm">
              <thead className="border-b border-line text-[11px] tracking-wide text-muted uppercase">
                <tr><th className="py-2 text-left">Part</th><th className="text-right">Ordered</th><th className="text-right">Received</th><th className="text-right">Unit cost</th><th className="text-right">Amount</th></tr>
              </thead>
              <tbody>
                {d.items.map((i) => (
                  <tr key={i.id} className="border-b border-line">
                    <td className="py-2">{i.description}</td>
                    <td className="tabular text-right">{i.quantity_ordered}</td>
                    <td className="tabular text-right"><span className={i.quantity_received >= i.quantity_ordered ? "text-ok" : i.quantity_received > 0 ? "text-warn" : ""}>{i.quantity_received}</span></td>
                    <td className="tabular text-right">{money(i.unit_cost, false)}</td>
                    <td className="tabular text-right">{money(i.quantity_ordered * num(i.unit_cost), false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.po.notes && <p className="text-sm text-muted">Notes: {d.po.notes}</p>}
            <div>
              <h4 className="mb-2 text-xs font-semibold tracking-wide text-subtle uppercase">Goods received notes</h4>
              {d.receipts.length === 0 ? <p className="text-sm text-muted">Nothing received yet.</p> : (
                <ul className="flex flex-col gap-1.5 text-sm">
                  {d.receipts.map((r) => (
                    <li key={r.id} className="flex justify-between gap-3 rounded-md bg-card-2 px-3 py-2">
                      <span><b>{r.grn_number}</b> <span className="text-muted">· {fmtDateTime(r.received_at)} · {r.by}{r.notes ? ` · ${r.notes}` : ""}</span></span>
                      <span className="tabular font-medium">{money(r.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {setStatus.error && <p className="text-sm text-bad">{setStatus.error}</p>}
          </div>
        )}
      </Modal>
      {d && <ReceiveGoodsModal open={receiving} po={d.po} items={d.items} onClose={() => setReceiving(false)} onDone={() => { setReceiving(false); refresh(); }} />}
      <PaySupplierModal supplier={paying ? supplier ?? null : null} owed={0} purchaseOrderId={d?.po.id} onClose={() => setPaying(false)} onDone={() => { setPaying(false); refresh(); }} />
      <ConfirmDialog
        open={cancelOpen}
        title={`Cancel ${d?.po.po_number ?? ""}?`}
        message="The purchase order is kept and marked as cancelled. Nothing has been received against it."
        confirmLabel="Cancel purchase order"
        danger
        busy={setStatus.busy}
        error={setStatus.error}
        onConfirm={() => void setStatus.run("cancelled")}
        onClose={() => setCancelOpen(false)}
      />
    </>
  );
}

function ReceiveGoodsModal({ open, po, items, onClose, onDone }: { open: boolean; po: PurchaseOrder; items: PurchaseOrderItem[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [cost, setCost] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [updatePrice, setUpdatePrice] = useState(false);
  const key = useRef(newIdempotencyKey());

  useEffect(() => {
    if (!open) return;
    key.current = newIdempotencyKey();
    setQty(Object.fromEntries(items.map((i) => [i.id, String(Math.max(0, i.quantity_ordered - i.quantity_received))])));
    setCost(Object.fromEntries(items.map((i) => [i.id, String(num(i.unit_cost))])));
    setNotes("");
    setUpdatePrice(false);
  }, [open, items]);

  const total = round2(items.reduce((s, i) => s + num(qty[i.id]) * num(cost[i.id]), 0));

  const submit = useSubmit(async () => {
    const lines = items
      .filter((i) => num(qty[i.id]) > 0)
      .map((i) => {
        const q = Number(qty[i.id]);
        if (!Number.isInteger(q) || q < 0) throw new Error(`${i.description}: quantity must be a whole number.`);
        if (q > i.quantity_ordered - i.quantity_received) throw new Error(`${i.description}: only ${i.quantity_ordered - i.quantity_received} still to receive.`);
        return { purchase_order_item_id: i.id, quantity: q, unit_cost: round2(num(cost[i.id])) };
      });
    if (!lines.length) throw new Error("Enter a received quantity for at least one line.");
    const res = throwIfError(await supabase.rpc("pos_receive_goods", {
      p_purchase_order_id: po.id, p_items: lines, p_notes: notes.trim() || null, p_idempotency_key: key.current, p_update_purchase_price: updatePrice,
    })) as { grn_number: string; total: number };
    toast.success(`${res.grn_number} saved. Stock updated (${money(res.total)}).`);
    onDone();
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={`Receive goods · ${po.po_number}`}
      subtitle="Received quantities are added to stock and recorded as stock-in movements."
      footer={<><span className="mr-auto text-sm text-muted">GRN value <b className="tabular text-ink">{money(total)}</b></span><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={submit.busy} onClick={() => void submit.run()}>Save GRN</Button></>}
    >
      <table className="w-full text-sm">
        <thead className="text-[11px] text-muted uppercase"><tr><th className="py-1 text-left">Part</th><th className="text-right">Outstanding</th><th className="w-28">Receive now</th><th className="w-36">Unit cost</th></tr></thead>
        <tbody>
          {items.map((i) => {
            const outstanding = i.quantity_ordered - i.quantity_received;
            return (
              <tr key={i.id} className="border-t border-line">
                <td className="py-1.5">{i.description}</td>
                <td className="tabular text-right">{outstanding}</td>
                <td className="px-1"><Input type="number" min={0} max={outstanding} step={1} disabled={outstanding <= 0} value={qty[i.id] ?? ""} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} /></td>
                <td className="px-1"><MoneyInput disabled={outstanding <= 0} value={cost[i.id] ?? ""} onChange={(e) => setCost({ ...cost, [i.id]: e.target.value })} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-4 flex flex-col gap-3">
        <Checkbox label="Update each part's cost price to the received unit cost" checked={updatePrice} onChange={setUpdatePrice} />
        <Field label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="Supplier invoice no., delivery notes…" /></Field>
        {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
      </div>
    </Modal>
  );
}

interface PoLine { key: string; inventory_part_id: string; description: string; code: string | null; stock: number; quantity: string; unit_cost: string }

function PurchaseOrderEditor({ state, suppliers, onClose, onSaved }: { state: { id: string | null } | null; suppliers: Supplier[]; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState("");
  const [expected, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<PoLine[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!state) return;
    setSupplierId(""); setExpected(""); setNotes(""); setLines([]);
    if (!state.id) return;
    let live = true;
    setLoading(true);
    loadPo(state.id)
      .then(async (d) => {
        const parts = await partsByIds(d.items.map((i) => i.inventory_part_id));
        if (!live) return;
        setSupplierId(d.po.supplier_id);
        setExpected(d.po.expected_date ?? "");
        setNotes(d.po.notes ?? "");
        setLines(d.items.map((i) => ({ key: i.id, inventory_part_id: i.inventory_part_id, description: i.description, code: parts.get(i.inventory_part_id)?.part_number ?? null, stock: parts.get(i.inventory_part_id)?.quantity_in_stock ?? 0, quantity: String(i.quantity_ordered), unit_cost: String(num(i.unit_cost)) })));
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [state, toast]);

  const total = useMemo(() => round2(lines.reduce((s, l) => s + num(l.quantity) * num(l.unit_cost), 0)), [lines]);
  const update = (key: string, patch: Partial<PoLine>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = useSubmit(async () => {
    if (!supplierId) throw new Error("Select the supplier.");
    if (!lines.length) throw new Error("Add at least one part.");
    for (const l of lines) if (!Number.isInteger(Number(l.quantity)) || Number(l.quantity) <= 0) throw new Error(`${l.description}: quantity must be a whole number above zero.`);
    const res = throwIfError(await supabase.rpc("pos_save_purchase_order", {
      payload: {
        id: state?.id ?? null, supplier_id: supplierId, expected_date: expected || null, notes: notes.trim() || null,
        items: lines.map((l) => ({ inventory_part_id: l.inventory_part_id, quantity: Number(l.quantity), unit_cost: round2(num(l.unit_cost)) })),
      },
    })) as { id: string; po_number: string };
    toast.success(`Purchase order ${res.po_number} saved as draft`);
    onSaved(res.id);
  });

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      size="xl"
      title={state?.id ? "Edit purchase order" : "New purchase order"}
      footer={<><span className="mr-auto text-sm text-muted">Order total <b className="tabular text-lg text-ink">{money(total)}</b></span><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} disabled={loading} onClick={() => void save.run()}>Save draft</Button></>}
    >
      {loading ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-4">
            <Field label="Supplier" required>
              <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Select supplier…</option>
                {suppliers.filter((s) => s.is_active || s.id === supplierId).map((s) => <option key={s.id} value={s.id}>{s.supplier_name}</option>)}
              </Select>
            </Field>
            <Field label="Expected delivery"><Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
            <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} /></Field>
          </div>
          {!suppliers.length && <Notice tone="warn">Add a supplier first in the Suppliers module.</Notice>}
          <PartSearch
            showCost
            placeholder="Search spare parts to order…"
            onPick={(p) => setLines((x) => (x.some((l) => l.inventory_part_id === p.id) ? x : [...x, { key: crypto.randomUUID(), inventory_part_id: p.id, description: p.part_name, code: p.part_number, stock: p.quantity_in_stock, quantity: String(Math.max(1, p.minimum_stock_level * 2 - p.quantity_in_stock)), unit_cost: String(num(p.purchase_price)) }]))}
          />
          {lines.length === 0 ? <EmptyState title="No parts added" message="Search for the parts to order. Only existing inventory parts can be ordered." /> : (
            <table className="w-full text-sm">
              <thead className="text-[11px] text-muted uppercase"><tr><th className="py-1 text-left">Part</th><th className="w-24 text-right">In stock</th><th className="w-28">Order qty</th><th className="w-36">Unit cost</th><th className="w-32 text-right">Amount</th><th className="w-10" /></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key} className="border-t border-line">
                    <td className="py-1.5">{l.description}<div className="text-xs text-muted">{l.code}</div></td>
                    <td className="tabular text-right">{l.stock}</td>
                    <td className="px-1"><Input type="number" min={1} step={1} value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} /></td>
                    <td className="px-1"><MoneyInput value={l.unit_cost} onChange={(e) => update(l.key, { unit_cost: e.target.value })} /></td>
                    <td className="tabular text-right">{money(num(l.quantity) * num(l.unit_cost))}</td>
                    <td><IconButton label="Remove" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}><Trash2 className="size-4" /></IconButton></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {save.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
        </div>
      )}
    </Modal>
  );
}
