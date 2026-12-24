import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowDownUp, Barcode, Boxes, Download, PackagePlus, Pencil } from "lucide-react";
import { BarcodeLabelsModal } from "./BarcodeLabels";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { allParts, listPartCategories, listSuppliers, profilesByIds } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDateTime, money, num, round2, titleCase } from "@/lib/format";
import { categoryNameMap, schemaInfo } from "@/lib/schema";
import { supabase } from "@/lib/supabase";
import type { Part } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, PageHeader, Spinner, StatCard } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";

interface Movement { id: string; movement_type: string; quantity: number; quantity_before: number | null; quantity_after: number | null; notes: string | null; created_by: string | null; created_at: string }

export function InventoryPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState(params.get("filter") === "low" ? "low" : "active");
  const [category, setCategory] = useState("");
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 200);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ part: Part | null } | null>(null);
  const [adjusting, setAdjusting] = useState<Part | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);

  useEffect(() => {
    const id = params.get("open");
    if (id) setOpenId(id);
    if (params.toString()) setParams({}, { replace: true });
  }, [params, setParams]);

  const parts = useAsync(() => allParts(true), []);
  const suppliers = useAsync(() => listSuppliers(false), []);

  const rows = useMemo(() => {
    const t = debounced.trim().toLowerCase();
    return (parts.data ?? []).filter((p) => {
      if (filter === "active" && !p.is_active) return false;
      if (filter === "inactive" && p.is_active) return false;
      if (filter === "low" && !(p.is_active && p.quantity_in_stock <= p.minimum_stock_level)) return false;
      if (filter === "out" && !(p.is_active && p.quantity_in_stock <= 0)) return false;
      if (category && p.category !== category) return false;
      return !t || [p.part_name, p.part_number, p.brand, p.category].some((v) => v?.toLowerCase().includes(t));
    });
  }, [parts.data, filter, category, debounced]);

  const stats = useMemo(() => {
    const active = (parts.data ?? []).filter((p) => p.is_active);
    return {
      count: active.length,
      cost: round2(active.reduce((s, p) => s + p.quantity_in_stock * num(p.purchase_price), 0)),
      retail: round2(active.reduce((s, p) => s + p.quantity_in_stock * num(p.selling_price), 0)),
      low: active.filter((p) => p.quantity_in_stock <= p.minimum_stock_level).length,
    };
  }, [parts.data]);

  const categories = useMemo(() => [...new Set((parts.data ?? []).map((p) => p.category))].sort(), [parts.data]);
  const supplierName = (id: string | null) => suppliers.data?.find((s) => s.id === id)?.supplier_name ?? "—";
  const changed = () => parts.reload();
  const open = parts.data?.find((p) => p.id === openId) ?? null;

  return (
    <div className="p-4 md:p-6">
      <PageHeader
        title="Inventory"
        subtitle="Spare parts shared with the website. Stock changes are recorded as stock movements."
        icon={<Boxes className="size-5" />}
        actions={
          <>
            <Button
              icon={<Download className="size-4" />}
              disabled={!rows.length}
              onClick={() => void saveCsv("inventory", rows, [
                { header: "Part", value: (r) => r.part_name },
                { header: "Code", value: (r) => r.part_number },
                { header: "Category", value: (r) => r.category },
                { header: "Brand", value: (r) => r.brand },
                { header: "Supplier", value: (r) => supplierName(r.supplier_id) },
                { header: "In stock", value: (r) => r.quantity_in_stock },
                { header: "Minimum", value: (r) => r.minimum_stock_level },
                { header: "Unit", value: (r) => r.unit },
                { header: "Cost", value: (r) => num(r.purchase_price).toFixed(2) },
                { header: "Selling price", value: (r) => num(r.selling_price).toFixed(2) },
                { header: "Stock value (cost)", value: (r) => (r.quantity_in_stock * num(r.purchase_price)).toFixed(2) },
                { header: "Active", value: (r) => (r.is_active ? "Yes" : "No") },
              ])}
            >
              Export CSV
            </Button>
            <Button icon={<Barcode className="size-4" />} disabled={!parts.data} onClick={() => setLabelsOpen(true)}>Barcode labels</Button>
            {can("manage_inventory") && <Button variant="primary" icon={<PackagePlus className="size-4" />} onClick={() => setEditing({ part: null })}>Add part</Button>}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Active parts" value={stats.count} />
        <StatCard label="Stock value (cost)" value={money(stats.cost)} />
        <StatCard label="Stock value (selling)" value={money(stats.retail)} />
        <StatCard label="Low stock" value={stats.low} tone={stats.low ? "warn" : "default"} />
      </div>
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Part name, code, brand…" autoFocus />
          <Select className="w-40" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Stock filter">
            <option value="active">Active parts</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
            <option value="inactive">Inactive</option>
            <option value="all">All parts</option>
          </Select>
          <Select className="w-44" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </Toolbar>
        <DataTable
          rows={rows}
          loading={parts.loading}
          error={parts.error}
          onRetry={parts.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No parts match" />}
          columns={[
            { key: "n", header: "Part", cell: (r) => <div><div className="font-semibold">{r.part_name}</div><div className="text-xs text-muted">{[r.part_number, r.brand].filter(Boolean).join(" · ")}</div></div> },
            { key: "c", header: "Category", cell: (r) => r.category },
            { key: "s", header: "Supplier", cell: (r) => <span className="text-muted">{supplierName(r.supplier_id)}</span> },
            { key: "q", header: "Stock", align: "right", cell: (r) => <StockBadge p={r} /> },
            { key: "cost", header: "Cost", align: "right", cell: (r) => money(r.purchase_price) },
            { key: "price", header: "Price", align: "right", cell: (r) => money(r.selling_price) },
            { key: "a", header: "", cell: (r) => (!r.is_active ? <Badge>Inactive</Badge> : null) },
          ]}
        />
      </Card>
      <PartDetail
        part={open}
        loadingMissing={Boolean(openId) && !open && parts.loading}
        supplierName={supplierName}
        onClose={() => setOpenId(null)}
        onEdit={(p) => setEditing({ part: p })}
        onAdjust={(p) => setAdjusting(p)}
      />
      <PartEditor state={editing} suppliers={suppliers.data ?? []} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); changed(); setOpenId(id); }} />
      <AdjustStockModal part={adjusting} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); changed(); }} />
      {labelsOpen && <BarcodeLabelsModal open onClose={() => setLabelsOpen(false)} allParts={parts.data ?? []} shown={rows.filter((p) => p.is_active)} onCodesChanged={changed} />}
    </div>
  );
}

function StockBadge({ p }: { p: Part }) {
  const tone = p.quantity_in_stock <= 0 ? "bad" : p.quantity_in_stock <= p.minimum_stock_level ? "warn" : "ok";
  return <Badge tone={tone}><span className="tabular">{p.quantity_in_stock}</span> {p.unit}</Badge>;
}

function PartDetail({ part, loadingMissing, supplierName, onClose, onEdit, onAdjust }: {
  part: Part | null; loadingMissing: boolean; supplierName: (id: string | null) => string; onClose: () => void; onEdit: (p: Part) => void; onAdjust: (p: Part) => void;
}) {
  const { can } = useAuth();
  const history = useAsync(async () => {
    if (!part) return [];
    const rows = throwIfError(await supabase.from("stock_movements").select("*").eq("inventory_part_id", part.id).order("created_at", { ascending: false }).limit(200)) as Movement[];
    const people = await profilesByIds(rows.map((r) => r.created_by ?? ""));
    return rows.map((r) => ({ ...r, by: r.created_by ? people.get(r.created_by)?.full_name ?? "—" : "—" }));
  }, [part?.id, part?.quantity_in_stock]);

  return (
    <Modal
      open={Boolean(part) || loadingMissing}
      onClose={onClose}
      size="xl"
      title={part?.part_name ?? "Part"}
      subtitle={part ? [part.part_number, part.brand, part.category].filter(Boolean).join(" · ") : undefined}
      footer={part && (
        <>
          {can("manage_inventory") && <Button icon={<Pencil className="size-4" />} onClick={() => onEdit(part)} className="mr-auto">Edit details</Button>}
          {can("adjust_stock") && <Button variant="primary" icon={<ArrowDownUp className="size-4" />} onClick={() => onAdjust(part)}>Adjust stock</Button>}
        </>
      )}
    >
      {!part ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          <KeyValue cols={4} items={[
            { label: "In stock", value: <StockBadge p={part} /> },
            { label: "Minimum level", value: `${part.minimum_stock_level} ${part.unit}` },
            { label: "Cost / selling", value: `${money(part.purchase_price)} / ${money(part.selling_price)}` },
            { label: "Supplier", value: supplierName(part.supplier_id) },
            { label: "Stock value (cost)", value: money(part.quantity_in_stock * num(part.purchase_price)) },
            { label: "Margin", value: num(part.selling_price) > 0 ? `${(((num(part.selling_price) - num(part.purchase_price)) / num(part.selling_price)) * 100).toFixed(1)}%` : "—" },
            { label: "Status", value: part.is_active ? "Active" : "Inactive" },
            { label: "Last updated", value: fmtDateTime(part.updated_at) },
          ]} />
          {part.notes && <p className="text-sm text-muted">Notes: {part.notes}</p>}
          <div>
            <h4 className="mb-2 text-xs font-semibold tracking-wide text-subtle uppercase">Stock movements</h4>
            {history.error ? <ErrorBanner message={history.error} onRetry={history.reload} /> : (
              <DataTable dense rows={history.data} loading={history.loading} rowKey={(r) => r.id} empty={<EmptyState title="No stock movements recorded" />} columns={[
                { key: "d", header: "Date", cell: (r) => fmtDateTime(r.created_at) },
                { key: "t", header: "Type", cell: (r) => <Badge tone={["stock_in", "return"].includes(r.movement_type) ? "ok" : r.movement_type === "adjustment" ? "info" : "neutral"}>{titleCase(r.movement_type)}</Badge> },
                { key: "q", header: "Qty", align: "right", cell: (r) => r.quantity },
                { key: "ba", header: "Before → after", align: "right", cell: (r) => (r.quantity_before ?? "?") + " → " + (r.quantity_after ?? "?") },
                { key: "n", header: "Notes", cell: (r) => <span className="text-muted">{r.notes ?? ""}</span> },
                { key: "b", header: "By", cell: (r) => r.by },
              ]} />
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

const EMPTY = { part_name: "", code: "", category: "", brand: "", supplier_id: "", purchase_price: "", selling_price: "", minimum_stock_level: "0", unit: "pcs", notes: "", is_active: true, opening: "" };

function PartEditor({ state, suppliers, onClose, onSaved }: { state: { part: Part | null } | null; suppliers: { id: string; supplier_name: string; is_active: boolean }[]; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const cats = useAsync(listPartCategories, []);
  const info = useAsync(schemaInfo, []);
  const [f, setF] = useState(EMPTY);
  const editing = state?.part ?? null;

  useEffect(() => {
    if (!state) return;
    const p = state.part;
    setF(p ? {
      part_name: p.part_name, code: p.part_number ?? "", category: (p.category_id ?? p.category) || "", brand: p.brand ?? "", supplier_id: p.supplier_id ?? "",
      purchase_price: String(num(p.purchase_price)), selling_price: String(num(p.selling_price)), minimum_stock_level: String(p.minimum_stock_level),
      unit: p.unit, notes: p.notes ?? "", is_active: p.is_active, opening: "",
    } : EMPTY);
  }, [state]);

  const save = useSubmit(async () => {
    const s = await schemaInfo();
    if (!f.part_name.trim()) throw new Error("Part name is required.");
    if (num(f.purchase_price) < 0 || num(f.selling_price) < 0) throw new Error("Prices cannot be negative.");
    const min = Number(f.minimum_stock_level || 0);
    if (!Number.isInteger(min) || min < 0) throw new Error("Minimum stock must be a whole number.");
    const opening = f.opening ? Number(f.opening) : 0;
    if (!Number.isInteger(opening) || opening < 0) throw new Error("Opening stock must be a whole number.");
    const code = f.code.trim();
    if (code) {
      let dup = supabase.from("inventory_parts").select("id").ilike(s.partCode, code);
      if (editing) dup = dup.neq("id", editing.id);
      if ((throwIfError(await dup.limit(1)) as unknown[]).length) throw new Error(`Another part already uses the code ${code}.`);
    }
    const payload: Record<string, unknown> = {
      part_name: f.part_name.trim(),
      [s.partCode]: code || null,
      brand: f.brand.trim() || null,
      supplier_id: f.supplier_id || null,
      purchase_price: round2(num(f.purchase_price)),
      selling_price: round2(num(f.selling_price)),
      minimum_stock_level: min,
      unit: f.unit.trim() || "pcs",
      is_active: f.is_active,
      updated_at: new Date().toISOString(),
    };
    if (s.partCategory === "category_id") payload.category_id = f.category || null;
    else payload.category = f.category || "Other";
    if (s.partNotes) payload.notes = f.notes.trim() || null;
    // Quantity is never edited here: new parts start at 0 and stock changes go through pos_adjust_stock.
    let id: string;
    if (editing) {
      throwIfError(await supabase.from("inventory_parts").update(payload).eq("id", editing.id));
      id = editing.id;
    } else {
      id = (throwIfError(await supabase.from("inventory_parts").insert({ ...payload, quantity_in_stock: 0 }).select("id").single()) as { id: string }).id;
      if (opening > 0) {
        const r = await supabase.rpc("pos_adjust_stock", { p_part_id: id, p_movement_type: "stock_in", p_quantity: opening, p_reason: "Opening stock" });
        if (r.error) toast.error(`Part saved, but opening stock was not added: ${r.error.message}`);
      }
    }
    void categoryNameMap(true);
    toast.success(editing ? "Part updated" : "Part added");
    onSaved(id);
  });

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const margin = num(f.selling_price) > 0 ? ((num(f.selling_price) - num(f.purchase_price)) / num(f.selling_price)) * 100 : null;

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.part_name}` : "Add spare part"}
      subtitle={editing ? "Stock quantity is changed with “Adjust stock”, so every change is recorded." : "The part is shared with the website inventory."}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save part</Button></>}
    >
      <div className="grid grid-cols-3 gap-4">
        <Field label="Part name" required className="col-span-2"><Input value={f.part_name} onChange={set("part_name")} maxLength={150} data-autofocus /></Field>
        <Field label={info.data?.partCode === "sku" ? "SKU / barcode" : "Part number / barcode"}><Input value={f.code} onChange={set("code")} maxLength={60} /></Field>
        <Field label="Category">
          <Select value={f.category} onChange={set("category")}>
            <option value="">—</option>
            {(cats.data ?? []).map((c) => {
              const v = info.data?.partCategory === "category_id" ? c.id ?? "" : c.name;
              return <option key={c.id ?? c.name} value={v}>{c.name}</option>;
            })}
          </Select>
        </Field>
        <Field label="Brand"><Input value={f.brand} onChange={set("brand")} maxLength={60} /></Field>
        <Field label="Supplier">
          <Select value={f.supplier_id} onChange={set("supplier_id")}>
            <option value="">—</option>
            {suppliers.filter((s) => s.is_active || s.id === f.supplier_id).map((s) => <option key={s.id} value={s.id}>{s.supplier_name}</option>)}
          </Select>
        </Field>
        <Field label="Cost price"><MoneyInput value={f.purchase_price} onChange={set("purchase_price")} /></Field>
        <Field label="Selling price" hint={margin !== null ? `Margin ${margin.toFixed(1)}%` : undefined}><MoneyInput value={f.selling_price} onChange={set("selling_price")} /></Field>
        <Field label="Unit"><Input value={f.unit} onChange={set("unit")} maxLength={20} /></Field>
        <Field label="Minimum stock level"><Input type="number" min={0} value={f.minimum_stock_level} onChange={set("minimum_stock_level")} /></Field>
        {!editing && can("adjust_stock") && <Field label="Opening stock" hint="Recorded as a stock-in movement"><Input type="number" min={0} value={f.opening} onChange={set("opening")} /></Field>}
        <div className="flex items-end pb-2"><Checkbox label="Active (can be sold)" checked={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} /></div>
        {info.data?.partNotes && <Field label="Notes" className="col-span-3"><Textarea rows={2} value={f.notes} onChange={set("notes")} maxLength={1000} /></Field>}
      </div>
      {save.error && <p className="mt-3 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
    </Modal>
  );
}

const MOVES = [
  { key: "stock_in", label: "Stock in (received)", hint: "Adds to stock" },
  { key: "return", label: "Customer return", hint: "Adds to stock" },
  { key: "manual_stock_out", label: "Stock out (damaged / used / lost)", hint: "Removes from stock" },
  { key: "adjustment", label: "Stock count correction", hint: "Sets the counted quantity" },
] as const;

function AdjustStockModal({ part, onClose, onDone }: { part: Part | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [type, setType] = useState<(typeof MOVES)[number]["key"]>("stock_in");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (part) { setType("stock_in"); setQuantity(""); setReason(""); }
  }, [part]);

  const q = Number(quantity);
  const after = !part || quantity === "" ? null : type === "adjustment" ? q : type === "manual_stock_out" ? part.quantity_in_stock - q : part.quantity_in_stock + q;

  const submit = useSubmit(async () => {
    if (!part) return;
    if (!Number.isInteger(q) || (type === "adjustment" ? q < 0 : q <= 0)) throw new Error("Enter a valid whole-number quantity.");
    if (after !== null && after < 0) throw new Error(`Stock cannot go below zero (in stock: ${part.quantity_in_stock}).`);
    if (reason.trim().length < 3) throw new Error("Enter the reason for this stock change.");
    const res = throwIfError(await supabase.rpc("pos_adjust_stock", { p_part_id: part.id, p_movement_type: type, p_quantity: q, p_reason: reason.trim() })) as { quantity_before: number; quantity_after: number };
    toast.success(`${part.part_name}: ${res.quantity_before} → ${res.quantity_after}`);
    onDone();
  });

  return (
    <Modal
      open={Boolean(part)}
      onClose={onClose}
      size="sm"
      title="Adjust stock"
      subtitle={part ? `${part.part_name} · ${part.quantity_in_stock} ${part.unit} in stock` : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={submit.busy} onClick={() => void submit.run()}>Save movement</Button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label="Movement">
          <Select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {MOVES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </Select>
        </Field>
        <Field label={type === "adjustment" ? "Counted quantity" : "Quantity"} hint={MOVES.find((m) => m.key === type)?.hint}>
          <Input type="number" min={0} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} data-autofocus />
        </Field>
        {after !== null && Number.isFinite(after) && <p className={"text-sm " + (after < 0 ? "text-bad" : "text-muted")}>New stock level: <b className="tabular">{after}</b></p>}
        <Field label="Reason" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Stock count 03 Dec, damaged in storage" /></Field>
        {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
      </div>
    </Modal>
  );
}
