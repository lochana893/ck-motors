import { useEffect, useRef, useState } from "react";
import { FolderOpen, KeyRound, MessageCircle, Monitor, Printer, RefreshCw, Settings, Stamp, Store } from "lucide-react";
import { ChangePasswordModal } from "@/modules/auth/ChangePasswordModal";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useSettings } from "@/context/SettingsContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { throwIfError } from "@/lib/errors";
import { prepareSealImage } from "@/lib/seal";
import type { InvoiceSettings } from "@/lib/types";
import { SUPABASE_URL, connectionSource, supabase } from "@/lib/supabase";
import { receiptHtml } from "@/print/documents";
import { DevCredit } from "@/components/layout/DevCredit";
import { usePrint } from "@/print/usePrint";
import { Button } from "@/components/ui/Button";
import { Card, KeyValue, Notice, PageHeader, Tabs } from "@/components/ui/Display";
import { UpdatesCard } from "@/components/layout/Updates";
import { deviceWord } from "@/lib/device";
import { unsentCountFor } from "@/lib/offline";
import { DEFAULT_TEMPLATES, TEMPLATE_INFO, loadTemplate, saveTemplate, type TemplateKey } from "@/lib/whatsapp";
import { TemplateModal } from "@/modules/reminders/RemindersPage";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/Form";

type Tab = "business" | "device" | "registers" | "about";

export function SettingsPage() {
  const { can, posReady } = useAuth();
  const manage = can("manage_settings") && posReady;
  const [tab, setTab] = useState<Tab>(manage ? "business" : "device");
  return (
    <div className="p-6">
      <PageHeader title="Settings" subtitle="Business details and documents are shared by every POS computer. Printer and display settings belong to this computer only." icon={<Settings className="size-5" />} />
      <div className="mb-4">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            ...(manage ? [{ key: "business" as const, label: "Business & documents" }] : []),
            { key: "device", label: `This ${deviceWord()}` },
            ...(manage ? [{ key: "registers" as const, label: "Cash registers" }] : []),
            { key: "about", label: "About & updates" },
          ]}
        />
      </div>
      {tab === "business" && manage && <BusinessSettings />}
      {tab === "device" && <DeviceSettingsTab />}
      {tab === "registers" && manage && <RegistersTab />}
      {tab === "about" && (
        <div className="flex max-w-3xl flex-col gap-4">
          <UpdatesCard />
          <AboutTab />
        </div>
      )}
    </div>
  );
}

function BusinessSettings() {
  const { business, invoice, receipt, reloadBusiness } = useSettings();
  const toast = useToast();
  const [b, setB] = useState(business);
  const [inv, setInv] = useState(invoice);
  const [rc, setRc] = useState(receipt);
  useEffect(() => setB(business), [business]);
  useEffect(() => setInv(invoice), [invoice]);
  useEffect(() => setRc(receipt), [receipt]);

  const save = useSubmit(async () => {
    if (!b.name.trim()) throw new Error("Business name is required.");
    throwIfError(await supabase.rpc("pos_save_setting", { p_key: "business", p_value: { ...b, name: b.name.trim() } }));
    throwIfError(await supabase.rpc("pos_save_setting", { p_key: "invoice", p_value: inv }));
    throwIfError(await supabase.rpc("pos_save_setting", { p_key: "receipt", p_value: { ...rc, paper_width_mm: Number(rc.paper_width_mm) === 58 ? 58 : 80 } }));
    await reloadBusiness();
    toast.success("Settings saved for all POS computers");
  });

  return (
    <div className="grid max-w-5xl grid-cols-1 gap-5 md:grid-cols-2">
      <Card title="Business details" subtitle="Printed on invoices, receipts and reports">
        <div className="flex flex-col gap-3">
          <Field label="Business name" required><Input value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} maxLength={80} /></Field>
          <Field label="Tagline"><Input value={b.tagline} onChange={(e) => setB({ ...b, tagline: e.target.value })} maxLength={80} /></Field>
          <Field label="Address"><Textarea rows={2} value={b.address} onChange={(e) => setB({ ...b, address: e.target.value })} maxLength={200} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone"><Input value={b.phone} onChange={(e) => setB({ ...b, phone: e.target.value })} maxLength={40} /></Field>
            <Field label="Email"><Input value={b.email} onChange={(e) => setB({ ...b, email: e.target.value })} maxLength={80} /></Field>
          </div>
          <Field label="Business registration no."><Input value={b.registration_no} onChange={(e) => setB({ ...b, registration_no: e.target.value })} maxLength={40} /></Field>
        </div>
      </Card>
      <div className="flex flex-col gap-5">
        <Card title="A4 invoice">
          <div className="flex flex-col gap-3">
            <Field label="Footer message"><Input value={inv.footer} onChange={(e) => setInv({ ...inv, footer: e.target.value })} maxLength={200} /></Field>
            <Field label="Terms & conditions"><Textarea rows={3} value={inv.terms} onChange={(e) => setInv({ ...inv, terms: e.target.value })} maxLength={1000} /></Field>
            <Checkbox label="Show signature lines" checked={inv.show_signature} onChange={(v) => setInv({ ...inv, show_signature: v })} />
          </div>
        </Card>
        <SealCard inv={inv} setInv={setInv} />
        <Card title="Thermal receipt">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Footer message" className="col-span-2"><Input value={rc.footer} onChange={(e) => setRc({ ...rc, footer: e.target.value })} maxLength={120} /></Field>
            <Field label="Paper width"><Select value={String(rc.paper_width_mm)} onChange={(e) => setRc({ ...rc, paper_width_mm: Number(e.target.value) })}><option value="80">80 mm</option><option value="58">58 mm</option></Select></Field>
          </div>
        </Card>
      </div>
      <div className="col-span-2 flex items-center justify-end gap-3">
        {save.error && <span className="text-sm text-bad">{save.error}</span>}
        <Button variant="primary" icon={<Store className="size-4" />} loading={save.busy} onClick={() => void save.run()}>Save business settings</Button>
      </div>
    </div>
  );
}

function DeviceSettingsTab() {
  const { device, updateDevice, business } = useSettings();
  const { registers, registerId, setRegisterId } = useRegister();
  const { print, branding } = usePrint();
  const toast = useToast();
  const printers = useAsync(async () => {
    const r = await window.ck.print.listPrinters();
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }, []);

  if (!device) return null;
  const testReceipt = () => {
    const now = new Date().toISOString();
    // A clearly marked test slip: no invoice number, no amounts.
    const html = receiptHtml(
      {
        sale: { id: "test", invoice_number: "TEST PRINT", customer_id: null, customer_name: null, customer_phone: null, vehicle_id: null, vehicle_registration: null, job_card_id: null, service_record_id: null, register_session_id: null, subtotal: 0, discount_total: 0, total: 0, paid_total: 0, balance: 0, status: "paid", notes: `Printer test for ${business.name}. This is not a receipt.`, cashier_id: "", created_at: now, voided_at: null, void_reason: null },
        items: [], payments: [], customer: null, vehicle: null, cashierName: "—",
      },
      branding,
    );
    void print(html, "receipt");
  };

  return (
    <div className="grid max-w-5xl grid-cols-1 gap-5 md:grid-cols-2">
      <Card title="Printers" subtitle="Saved on this computer" actions={<Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={printers.reload}>Refresh</Button>}>
        <div className="flex flex-col gap-3">
          {printers.error && <Notice tone="warn">{printers.error}</Notice>}
          <Field label="Receipt printer (80 mm thermal)">
            <Select value={device.receiptPrinter} onChange={(e) => void updateDevice({ receiptPrinter: e.target.value })}>
              <option value="">Ask every time (print dialog)</option>
              {(printers.data ?? []).map((p) => <option key={p.name} value={p.name}>{p.displayName}{p.isDefault ? " (default)" : ""}</option>)}
            </Select>
          </Field>
          <Field label="A4 printer (invoices, reports)">
            <Select value={device.a4Printer} onChange={(e) => void updateDevice({ a4Printer: e.target.value })}>
              <option value="">Ask every time (print dialog)</option>
              {(printers.data ?? []).map((p) => <option key={p.name} value={p.name}>{p.displayName}{p.isDefault ? " (default)" : ""}</option>)}
            </Select>
          </Field>
          <Checkbox label="Print receipts without the print dialog" hint="Needs a receipt printer selected above" checked={device.silentReceipt} disabled={!device.receiptPrinter} onChange={(v) => void updateDevice({ silentReceipt: v })} />
          <Field label="Receipt copies">
            <Select value={String(device.receiptCopies)} onChange={(e) => void updateDevice({ receiptCopies: Number(e.target.value) })}>
              <option value="1">1</option><option value="2">2</option><option value="3">3</option>
            </Select>
          </Field>
          <div><Button icon={<Printer className="size-4" />} onClick={() => { testReceipt(); toast.info("Test slip sent to the receipt printer"); }}>Print test slip</Button></div>
        </div>
      </Card>
      <Card title="Display & register" subtitle="Saved on this computer">
        <div className="flex flex-col gap-3">
          <Field label="Theme">
            <Select value={device.theme} onChange={(e) => void updateDevice({ theme: e.target.value as typeof device.theme })}>
              <option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option>
            </Select>
          </Field>
          <Field label="This computer's cash register" hint="Cash sales on this computer go into this register's sessions">
            <Select value={registerId} onChange={(e) => void setRegisterId(e.target.value)}>
              {registers.length === 0 && <option value="">No registers available</option>}
              {registers.filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <WebsiteUrlField />
        </div>
      </Card>
      <MessagesCard />
    </div>
  );
}

/** The WhatsApp message texts used across the app, saved on this device. */
function MessagesCard() {
  const toast = useToast();
  const [editing, setEditing] = useState<TemplateKey | null>(null);
  const [, setTick] = useState(0);
  const keys = Object.keys(TEMPLATE_INFO) as TemplateKey[];
  return (
    <Card title="WhatsApp messages" subtitle="The ready texts the app fills in. Saved on this device." actions={<MessageCircle className="size-5 text-subtle" />} className="md:col-span-2">
      <div className="flex flex-col divide-y divide-line">
        {keys.map((k) => {
          const changed = loadTemplate(k) !== DEFAULT_TEMPLATES[k];
          return (
            <div key={k} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">{TEMPLATE_INFO[k].label}{changed && <span className="ml-2 text-xs text-muted">(changed)</span>}</div>
                <div className="truncate text-xs text-muted">{loadTemplate(k).replace(/\s+/g, " ")}</div>
              </div>
              <Button size="sm" onClick={() => setEditing(k)}>Edit</Button>
            </div>
          );
        })}
      </div>
      {editing && (
        <TemplateModal
          key={editing}
          open
          title={TEMPLATE_INFO[editing].label}
          value={loadTemplate(editing)}
          defaultText={DEFAULT_TEMPLATES[editing]}
          help={TEMPLATE_INFO[editing].help}
          onClose={() => setEditing(null)}
          onSave={(t) => { saveTemplate(editing, t); setEditing(null); setTick((n) => n + 1); toast.success("Message saved on this device"); }}
        />
      )}
    </Card>
  );
}

/** Website address used by Staff & Permissions to add admins/staff (through the website's secure API). */
function WebsiteUrlField() {
  const { isAdmin } = useAuth();
  const { device, updateDevice } = useSettings();
  const toast = useToast();
  const [value, setValue] = useState(device?.websiteUrl ?? "");
  useEffect(() => setValue(device?.websiteUrl ?? ""), [device?.websiteUrl]);
  const save = useSubmit(async () => {
    const v = value.trim().replace(/\/+$/, "");
    if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v)) throw new Error("Enter the address like https://ckmotors.lk");
    await updateDevice({ websiteUrl: v });
    toast.success("Website address saved");
  });
  if (!isAdmin || !device) return null;
  return (
    <Field label="Website address" hint="Used to add administrators and staff from Staff & Permissions" error={save.error}>
      <div className="flex gap-2">
        <Input className="flex-1" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://ckmotors.lk" spellCheck={false} />
        <Button loading={save.busy} disabled={value.trim().replace(/\/+$/, "") === device.websiteUrl} onClick={() => void save.run()}>Save</Button>
      </div>
    </Field>
  );
}

function RegistersTab() {
  const { registers, refresh } = useRegister();
  const toast = useToast();
  const [name, setName] = useState("");
  const save = useSubmit(async (id: string | null, n: string, active: boolean) => {
    if (!n.trim()) throw new Error("Enter a register name.");
    throwIfError(await supabase.rpc("pos_save_register", { p_id: id, p_name: n.trim(), p_is_active: active }));
    if (!id) setName("");
    await refresh();
    toast.success("Register saved");
  });
  return (
    <Card title="Cash registers" subtitle="One register per cash drawer / counter. Each can have one open session at a time." className="max-w-xl">
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void save.run(null, name, true); }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Workshop Counter" maxLength={60} />
        <Button type="submit" variant="primary" loading={save.busy}>Add register</Button>
      </form>
      {save.error && <p className="mb-2 text-sm text-bad">{save.error}</p>}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {registers.map((r) => (
          <li key={r.id} className="flex items-center justify-between px-3 py-2 text-sm">
            <span className={r.is_active ? "font-medium" : "text-subtle line-through"}>{r.name}</span>
            <Button size="sm" variant="ghost" disabled={save.busy} onClick={() => void save.run(r.id, r.name, !r.is_active)}>{r.is_active ? "Deactivate" : "Activate"}</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AboutTab() {
  const info = useAsync(() => window.ck.app.info(), []);
  const { profile, posReady, isAdmin, isLimitedAdmin, signOut, session } = useAuth();
  const i = info.data;
  const [pwOpen, setPwOpen] = useState(false);
  return (
    <Card title="CK Motors POS" subtitle="Desktop point of sale for CK Motors Vehicle Service Center" actions={<Monitor className="size-5 text-subtle" />}>
      {i && (
        <KeyValue cols={2} items={[
          { label: "Version", value: i.version },
          { label: "Developed by", value: <DevCredit /> },
          { label: "Supabase project", value: SUPABASE_URL ? new URL(SUPABASE_URL).hostname : "—" },
          { label: "Signed in as", value: `${profile?.full_name ?? ""} (${isAdmin ? "Administrator" : isLimitedAdmin ? "Administrator, limited POS access" : "Staff"})` },
          { label: "POS database functions", value: posReady ? "Installed" : "Not installed — POS sales, register and finance modules are unavailable" },
          { label: "Session storage", value: i.encryptionAvailable ? "Encrypted with Windows (safeStorage)" : "Memory only — sign in again after restart" },
          { label: "Electron / Chromium", value: `${i.electron} / ${i.chrome}` },
          { label: "Log file", value: <span className="break-all">{i.logPath}</span> },
        ]} />
      )}
      <div className="mt-4 flex gap-2">
        <Button icon={<KeyRound className="size-4" />} onClick={() => setPwOpen(true)}>Change my password</Button>
        <Button icon={<FolderOpen className="size-4" />} onClick={() => void window.ck.app.openLogsFolder()}>Open logs folder</Button>
        {isAdmin && connectionSource === "device" && (
          <Button
            variant="danger"
            onClick={() => {
              const unsent = unsentCountFor(session?.user.id);
              const warn = unsent > 0 ? `\n\nWARNING: ${unsent} offline ${unsent === 1 ? "sale has" : "sales have"} not been sent yet. They are sent only after you sign in again on this same connection.` : "";
              if (!window.confirm("Disconnect this computer from the Supabase project? You will need the project URL and anon key to connect again." + warn)) return;
              void signOut().finally(() => window.ck.settings.set({ supabaseUrl: "", supabaseAnonKey: "" }).then(() => window.location.reload()));
            }}
          >
            Change connection
          </Button>
        )}
      </div>
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </Card>
  );
}

function SealCard({ inv, setInv }: { inv: InvoiceSettings; setInv: (v: InvoiceSettings) => void }) {
  const [removeWhite, setRemoveWhite] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const seal = inv.seal_image ?? "";

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const url = await prepareSealImage(file, removeWhite);
      setInv({ ...inv, seal_image: url, seal_on_invoice: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Card title="Business seal" subtitle="Your rubber stamp, printed on invoices">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="flex size-28 shrink-0 items-center justify-center rounded-lg border border-dashed border-line bg-white">
            {seal ? <img src={seal} alt="Business seal" className="max-h-24 max-w-24 -rotate-6" /> : <span className="px-2 text-center text-xs text-subtle">No seal yet</span>}
          </div>
          <div className="flex flex-col gap-2 text-sm text-muted">
            <p>Stamp the seal on white paper, take a clear photo (or scan it), crop it close to the seal, then choose the picture here.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<Stamp className="size-3.5" />} loading={busy} onClick={() => fileRef.current?.click()}>{seal ? "Change seal" : "Choose seal picture"}</Button>
              {seal && <Button size="sm" variant="ghost" onClick={() => setInv({ ...inv, seal_image: "", seal_on_invoice: false, seal_on_receipt: false })}>Remove</Button>}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void pick(e.target.files?.[0])} />
          </div>
        </div>
        <Checkbox label="Remove the white paper around the seal (recommended)" checked={removeWhite} onChange={setRemoveWhite} />
        <Checkbox label="Stamp the seal on A4 invoices and invoice PDFs" checked={Boolean(inv.seal_on_invoice) && Boolean(seal)} disabled={!seal} onChange={(v) => setInv({ ...inv, seal_on_invoice: v })} />
        <Checkbox label="Also stamp it on thermal receipts" checked={Boolean(inv.seal_on_receipt) && Boolean(seal)} disabled={!seal} onChange={(v) => setInv({ ...inv, seal_on_receipt: v })} />
        {error && <p className="text-sm text-bad">{error}</p>}
        <p className="text-xs text-subtle">Click “Save business settings” below to use it on every POS computer and phone. Voided invoices are never stamped.</p>
      </div>
    </Card>
  );
}
