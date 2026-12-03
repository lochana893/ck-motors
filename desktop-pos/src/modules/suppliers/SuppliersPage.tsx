import { useEffect, useMemo, useRef, useState } from "react";
import { HandCoins, Pencil, Plus, Truck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useDebounced, useSubmit } from "@/hooks/useAsync";
import { listAccounts, listSuppliers, profilesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { fmtDate, fmtDateTime, money, num, round2, titleCase } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/ids";
import { schemaInfo } from "@/lib/schema";
import { supabase } from "@/lib/supabase";
import { PAY_METHOD_LABEL, type PayMethod, type PurchaseOrder, type Supplier } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, ErrorBanner, KeyValue, PageHeader, Spinner, StatCard, Tabs } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { SearchBox, Toolbar } from "@/components/ui/Toolbar";

interface Balance { supplier_id: string; total_received: number; total_paid: number; balance: number }

export function SuppliersPage() {
  const { can, posReady } = useAuth();
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 200);
  const [showInactive, setShowInactive] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ supplier: Supplier | null } | null>(null);
  const [paying, setPaying] = useState<Supplier | null>(null);

  const data = useAsync(async () => {
    const [suppliers, balances] = await Promise.all([
      listSuppliers(false),
      posReady ? supabase.from("pos_supplier_balances").select("supplier_id, total_received, total_paid, balance").then((r) => (r.data ?? []) as Balance[]) : Promise.resolve([] as Balance[]),
    ]);
    const map = new Map(balances.map((b) => [b.supplier_id, b]));
    return suppliers.map((s) => ({ ...s, bal: map.get(s.id) }));
  }, [posReady]);

  const rows = useMemo(() => {
    const t = debounced.trim().toLowerCase();
    return (data.data ?? []).filter((s) => (showInactive || s.is_active) && (!t || [s.supplier_name, s.contact_person, s.phone, s.email].some((v) => v?.toLowerCase().includes(t))));
  }, [data.data, debounced, showInactive]);
  const totalOwed = round2((data.data ?? []).reduce((s, x) => s + Math.max(0, num(x.bal?.balance)), 0));

  return (
    <div className="p-6">
      <PageHeader
        title="Suppliers"
        subtitle="Supplier directory (shared with the website), goods received, payments and balances owed."
        icon={<Truck className="size-5" />}
        actions={can("manage_suppliers") && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ supplier: null })}>Add supplier</Button>}
      />
      {posReady && (
        <div className="mb-4 grid grid-cols-3 gap-3">
          <StatCard label="Active suppliers" value={(data.data ?? []).filter((s) => s.is_active).length} />
          <StatCard label="Owed to suppliers" value={money(totalOwed)} tone={totalOwed > 0 ? "warn" : "default"} hint="Goods received through POS purchase orders minus payments" />
          <StatCard label="Suppliers with a balance" value={(data.data ?? []).filter((s) => num(s.bal?.balance) > 0).length} />
        </div>
      )}
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Supplier, contact, phone…" />
          <Checkbox label="Show inactive" checked={showInactive} onChange={setShowInactive} />
        </Toolbar>
        <DataTable
          rows={rows}
          loading={data.loading}
          error={data.error}
          onRetry={data.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No suppliers" />}
          columns={[
            { key: "n", header: "Supplier", cell: (r) => <div><div className="font-semibold">{r.supplier_name}</div><div className="text-xs text-muted">{r.contact_person}</div></div> },
            { key: "p", header: "Phone", cell: (r) => r.phone ?? "—" },
            { key: "e", header: "Email", cell: (r) => <span className="text-muted">{r.email ?? "—"}</span> },
            ...(posReady ? [
              { key: "r", header: "Received", align: "right" as const, cell: (r: (typeof rows)[number]) => money(r.bal?.total_received ?? 0) },
              { key: "pd", header: "Paid", align: "right" as const, cell: (r: (typeof rows)[number]) => money(r.bal?.total_paid ?? 0) },
              { key: "b", header: "Balance", align: "right" as const, cell: (r: (typeof rows)[number]) => <span className={num(r.bal?.balance) > 0 ? "font-semibold text-brand" : ""}>{money(r.bal?.balance ?? 0)}</span> },
            ] : []),
            { key: "s", header: "", cell: (r) => (!r.is_active ? <Badge>Inactive</Badge> : null) },
          ]}
        />
      </Card>
      <SupplierDetail
        id={openId}
        supplier={data.data?.find((s) => s.id === openId) ?? null}
        onClose={() => setOpenId(null)}
        onEdit={(s) => setEditing({ supplier: s })}
        onPay={(s) => setPaying(s)}
      />
      <SupplierEditor state={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); data.reload(); }} />
      <PaySupplierModal supplier={paying} owed={num(data.data?.find((s) => s.id === paying?.id)?.bal?.balance)} onClose={() => setPaying(null)} onDone={() => { setPaying(null); data.reload(); }} />
    </div>
  );
}

type Tab = "orders" | "payments";

function SupplierDetail({ id, supplier, onClose, onEdit, onPay }: {
  id: string | null; supplier: (Supplier & { bal?: Balance }) | null; onClose: () => void; onEdit: (s: Supplier) => void; onPay: (s: Supplier) => void;
}) {
  const { can, posReady } = useAuth();
  const [tab, setTab] = useState<Tab>("orders");
  const hist = useAsync(async () => {
    if (!id || !posReady) return { orders: [] as PurchaseOrder[], payments: [] as SupplierPayment[] };
    const [orders, payments] = await Promise.all([
      supabase.from("pos_purchase_orders").select("*").eq("supplier_id", id).order("created_at", { ascending: false }).limit(200).then((r) => throwIfError(r) as PurchaseOrder[]),
      supabase.from("pos_supplier_payments").select("*").eq("supplier_id", id).order("paid_at", { ascending: false }).limit(200).then((r) => throwIfError(r) as SupplierPayment[]),
    ]);
    const people = await profilesByIds(payments.map((p) => p.paid_by));
    return { orders, payments: payments.map((p) => ({ ...p, by: people.get(p.paid_by)?.full_name ?? "—" })) };
  }, [id, posReady, supplier?.bal?.balance]);

  return (
    <Modal
      open={Boolean(id)}
      onClose={onClose}
      size="xl"
      title={supplier?.supplier_name ?? "Supplier"}
      subtitle={supplier ? [supplier.contact_person, supplier.phone, supplier.email].filter(Boolean).join(" · ") : undefined}
      footer={supplier && (
        <>
          {can("manage_suppliers") && <Button icon={<Pencil className="size-4" />} onClick={() => onEdit(supplier)} className="mr-auto">Edit</Button>}
          {posReady && can("manage_purchases") && <Button variant="primary" icon={<HandCoins className="size-4" />} onClick={() => onPay(supplier)}>Pay supplier</Button>}
        </>
      )}
    >
      {!supplier ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          <KeyValue cols={3} items={[
            { label: "WhatsApp", value: supplier.whatsapp ?? "—" },
            { label: "Address", value: supplier.address ?? "—" },
            { label: "Status", value: supplier.is_active ? "Active" : "Inactive" },
          ]} />
          {supplier.notes && <p className="text-sm text-muted">Notes: {supplier.notes}</p>}
          {posReady && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <StatCard label="Goods received" value={money(supplier.bal?.total_received ?? 0)} />
                <StatCard label="Paid" value={money(supplier.bal?.total_paid ?? 0)} />
                <StatCard label="Balance owed" value={money(supplier.bal?.balance ?? 0)} tone={num(supplier.bal?.balance) > 0 ? "brand" : "default"} />
              </div>
              <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: "orders", label: "Purchase orders" }, { key: "payments", label: "Payments" }]} />
              {hist.error ? <ErrorBanner message={hist.error} onRetry={hist.reload} /> : tab === "orders" ? (
                <DataTable dense rows={hist.data?.orders} loading={hist.loading} rowKey={(r) => r.id} empty={<EmptyState title="No purchase orders" />} columns={[
                  { key: "n", header: "PO", cell: (r) => <span className="font-semibold">{r.po_number}</span> },
                  { key: "d", header: "Date", cell: (r) => fmtDate(r.order_date) },
                  { key: "t", header: "Total", align: "right", cell: (r) => money(r.total) },
                  { key: "s", header: "Status", cell: (r) => <Badge tone={PO_TONE[r.status]}>{titleCase(r.status)}</Badge> },
                ]} />
              ) : (
                <DataTable dense rows={hist.data?.payments} loading={hist.loading} rowKey={(r) => r.id} empty={<EmptyState title="No payments" />} columns={[
                  { key: "d", header: "Date", cell: (r) => fmtDateTime(r.paid_at) },
                  { key: "m", header: "Method", cell: (r) => PAY_METHOD_LABEL[r.method] },
                  { key: "r", header: "Reference", cell: (r) => r.reference ?? "—" },
                  { key: "b", header: "By", cell: (r) => r.by },
                  { key: "a", header: "Amount", align: "right", cell: (r) => money(r.amount) },
                ]} />
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

export const PO_TONE: Record<PurchaseOrder["status"], "neutral" | "info" | "warn" | "ok" | "bad"> = { draft: "neutral", ordered: "info", partially_received: "warn", received: "ok", cancelled: "bad" };

interface SupplierPayment { id: string; supplier_id: string; purchase_order_id: string | null; amount: number; method: PayMethod; reference: string | null; notes: string | null; paid_by: string; paid_at: string; by?: string }

const EMPTY = { name: "", contact_person: "", phone: "", whatsapp: "", email: "", address: "", notes: "", is_active: true };

function SupplierEditor({ state, onClose, onSaved }: { state: { supplier: Supplier | null } | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const editing = state?.supplier ?? null;
  useEffect(() => {
    if (!state) return;
    const s = state.supplier;
    setF(s ? { name: s.supplier_name, contact_person: s.contact_person ?? "", phone: s.phone ?? "", whatsapp: s.whatsapp ?? "", email: s.email ?? "", address: s.address ?? "", notes: s.notes ?? "", is_active: s.is_active } : EMPTY);
  }, [state]);

  const save = useSubmit(async () => {
    if (!f.name.trim()) throw new Error("Supplier name is required.");
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) throw new Error("Enter a valid email address.");
    const info = await schemaInfo();
    // Same fields as the website supplier form; the name column follows the live schema.
    const payload = {
      [info.supplierName]: f.name.trim(),
      contact_person: f.contact_person.trim() || null,
      phone: f.phone.trim() || null,
      whatsapp: f.whatsapp.trim() || null,
      email: f.email.trim() || null,
      address: f.address.trim() || null,
      notes: f.notes.trim() || null,
      is_active: f.is_active,
    };
    if (editing) throwIfError(await supabase.from("suppliers").update(payload).eq("id", editing.id));
    else throwIfError(await supabase.from("suppliers").insert(payload));
    toast.success(editing ? "Supplier updated" : "Supplier added");
    onSaved();
  });
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      size="md"
      title={editing ? `Edit ${editing.supplier_name}` : "Add supplier"}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save supplier</Button></>}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Supplier name" required className="col-span-2"><Input value={f.name} onChange={set("name")} maxLength={150} data-autofocus /></Field>
        <Field label="Contact person"><Input value={f.contact_person} onChange={set("contact_person")} maxLength={100} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set("phone")} maxLength={30} /></Field>
        <Field label="WhatsApp"><Input value={f.whatsapp} onChange={set("whatsapp")} maxLength={30} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} maxLength={120} /></Field>
        <Field label="Address" className="col-span-2"><Textarea rows={2} value={f.address} onChange={set("address")} maxLength={300} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} maxLength={1000} /></Field>
        <Checkbox label="Active supplier" checked={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} hint="Inactive suppliers are hidden from new purchase orders. Suppliers are never deleted." />
      </div>
      {save.error && <p className="mt-3 text-sm text-bad">{save.error}</p>}
    </Modal>
  );
}

export function PaySupplierModal({ supplier, owed, purchaseOrderId, onClose, onDone }: { supplier: Supplier | null; owed: number; purchaseOrderId?: string | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { session } = useRegister();
  const { can } = useAuth();
  const accounts = useAsync(async () => (supplier && can("view_financials") ? listAccounts() : []), [supplier?.id]);
  const [method, setMethod] = useState<PayMethod>("bank_transfer");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState("");
  const [fromRegister, setFromRegister] = useState(true);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const key = useRef(newIdempotencyKey());

  useEffect(() => {
    if (!supplier) return;
    key.current = newIdempotencyKey();
    setMethod("bank_transfer");
    setAmount(owed > 0 ? String(owed) : "");
    setAccount("");
    setFromRegister(Boolean(session));
    setReference("");
    setNotes("");
  }, [supplier, owed, session]);

  const submit = useSubmit(async () => {
    if (!supplier) return;
    const a = round2(num(amount));
    if (a <= 0) throw new Error("Enter the amount paid.");
    if (method === "cash" && fromRegister && !session) throw new Error("Open the cash register, or untick “Paid from the cash drawer”.");
    throwIfError(await supabase.rpc("pos_pay_supplier", {
      payload: {
        idempotency_key: key.current, supplier_id: supplier.id, purchase_order_id: purchaseOrderId ?? null, method, amount: a,
        account_id: account || null, register_session_id: method === "cash" && fromRegister ? session?.id ?? null : null,
        from_register: method === "cash" && fromRegister, reference: reference.trim() || null, notes: notes.trim() || null,
      },
    }));
    toast.success(`Paid ${money(a)} to ${supplier.supplier_name}`);
    onDone();
  });

  return (
    <Modal
      open={Boolean(supplier)}
      onClose={onClose}
      size="sm"
      title="Pay supplier"
      subtitle={supplier ? `${supplier.supplier_name}${owed > 0 ? ` · owed ${money(owed)}` : ""}` : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="success" loading={submit.busy} onClick={() => void submit.run()}>Record payment</Button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label="Method">
          <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            <option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="card">Card</option>
          </Select>
        </Field>
        {method === "cash" && <Checkbox label="Paid from the cash drawer" checked={fromRegister} onChange={setFromRegister} hint={session ? "Recorded as cash out on the open register session" : "No register is open on this computer"} />}
        <Field label="Amount" required><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} data-autofocus /></Field>
        {(accounts.data?.length ?? 0) > 0 && (
          <Field label="Paid from account" hint="Leave on default to use the account linked to the method">
            <Select value={account} onChange={(e) => setAccount(e.target.value)}>
              <option value="">Default for method</option>
              {accounts.data!.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} placeholder="Cheque / transfer no." /></Field>
        <Field label="Notes"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} /></Field>
        {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
      </div>
    </Modal>
  );
}
