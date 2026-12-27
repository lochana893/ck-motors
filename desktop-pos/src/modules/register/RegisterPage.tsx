import { useMemo, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Banknote, Lock, LockOpen, MessageCircle, Printer, FileDown, Calculator } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useToast } from "@/context/ToastContext";
import { useSettings } from "@/context/SettingsContext";
import { WhatsAppModal } from "@/components/ui/WhatsAppModal";
import { summaryMessage } from "@/lib/messages";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { loadRegisterSummary, profilesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { fmtDateTime, money, num, round2, titleCase } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { pendingForSession } from "@/lib/offline";
import type { RegisterSession, RegisterSummary } from "@/lib/types";
import { PAY_METHOD_LABEL } from "@/lib/types";
import { usePrint } from "@/print/usePrint";
import { zReportHtml } from "@/print/documents";
import { Button } from "@/components/ui/Button";
import { Card, Badge, EmptyState, ErrorBanner, PageHeader, Spinner, StatCard } from "@/components/ui/Display";
import { Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { DataTable } from "@/components/ui/DataTable";

const DENOMINATIONS = [5000, 2000, 1000, 500, 100, 50, 20, 10, 5, 2, 1];

export function RegisterPage() {
  const { can } = useAuth();
  const { registers, registerId, setRegisterId, session, loading, refresh } = useRegister();
  const toast = useToast();
  const { print, pdf, branding } = usePrint();
  const [moveType, setMoveType] = useState<"cash_in" | "cash_out" | null>(null);
  const [closing, setClosing] = useState(false);
  const [zView, setZView] = useState<RegisterSummary | null>(null);
  const [waSummary, setWaSummary] = useState<RegisterSummary | null>(null);
  const { business } = useSettings();
  const [tick, setTick] = useState(0);

  const summary = useAsync(async () => (session ? loadRegisterSummary(session.id) : null), [session?.id, tick]);
  const movements = useAsync(async () => {
    if (!session) return [];
    return throwIfError(
      await supabase.from("pos_cash_movements").select("*").eq("session_id", session.id).order("created_at", { ascending: false }),
    ) as { id: string; movement_type: string; amount: number; reason: string | null; created_at: string }[];
  }, [session?.id, tick]);

  const history = useAsync(async () => {
    const rows = throwIfError(
      await supabase.from("pos_register_sessions").select("*").order("opened_at", { ascending: false }).limit(200),
    ) as RegisterSession[];
    const people = await profilesByIds(rows.flatMap((r) => [r.opened_by, r.closed_by ?? ""]));
    return rows.map((r) => ({ ...r, opened_name: people.get(r.opened_by)?.full_name ?? "—", closed_name: r.closed_by ? people.get(r.closed_by)?.full_name ?? "—" : "" }));
  }, [tick]);

  const reloadAll = async () => {
    await refresh();
    setTick((t) => t + 1);
  };

  const printZ = (z: RegisterSummary, mode: "receipt" | "a4") => print(zReportHtml(z, branding, mode), mode);

  return (
    <div className="p-6">
      <PageHeader
        title="Cash Register"
        subtitle="Open and close the cash drawer, record cash in / out, and print X / Z reports."
        icon={<Banknote className="size-5" />}
        actions={
          registers.length > 1 && (
            <Select className="w-52" value={registerId} onChange={(e) => void setRegisterId(e.target.value)} aria-label="Register">
              {registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          )
        }
      />

      {loading ? (
        <Spinner />
      ) : !session ? (
        <OpenRegisterCard registerId={registerId} registerName={registers.find((r) => r.id === registerId)?.name ?? ""} canOpen={can("open_register")} onOpened={reloadAll} />
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_380px]">
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard label="Opening cash" value={money(session.opening_float)} hint={fmtDateTime(session.opened_at)} icon={<LockOpen className="size-4" />} tone="ok" />
              <StatCard label="Expected in drawer" value={summary.data ? money(summary.data.expected_cash) : "…"} hint="Opening + cash in − cash out" icon={<Banknote className="size-4" />} tone="brand" />
              <StatCard label="Sales this session" value={summary.data ? String(summary.data.sales_count) : "…"} hint={summary.data ? money(summary.data.sales_total) : ""} />
              <StatCard label="Discounts given" value={summary.data ? money(summary.data.discount_total) : "…"} hint={summary.data ? `${summary.data.voided_count} voided` : ""} />
            </div>
            <Card title="Cash movements this session" padded={false}>
              <DataTable
                rows={movements.data}
                loading={movements.loading}
                error={movements.error}
                onRetry={movements.reload}
                rowKey={(r) => r.id}
                columns={[
                  { key: "t", header: "Time", cell: (r) => fmtDateTime(r.created_at) },
                  { key: "k", header: "Type", cell: (r) => <Badge tone={num(r.amount) < 0 ? "bad" : "ok"}>{titleCase(r.movement_type)}</Badge> },
                  { key: "r", header: "Reason / reference", cell: (r) => r.reason ?? "—" },
                  { key: "a", header: "Amount", align: "right", cell: (r) => <span className={num(r.amount) < 0 ? "text-bad" : ""}>{money(r.amount)}</span> },
                ]}
              />
            </Card>
          </div>
          <div className="flex flex-col gap-4">
            <Card title={registers.find((r) => r.id === session.register_id)?.name ?? "Register"} actions={<Badge tone="ok">Open</Badge>}>
              <div className="flex flex-col gap-2">
                <Button disabled={!can("cash_movements")} icon={<ArrowDownCircle className="size-4 text-ok" />} onClick={() => setMoveType("cash_in")}>Cash in</Button>
                <Button disabled={!can("cash_movements")} icon={<ArrowUpCircle className="size-4 text-bad" />} onClick={() => setMoveType("cash_out")}>Cash out / paid out</Button>
                <Button disabled={!summary.data} icon={<Printer className="size-4" />} onClick={() => summary.data && void printZ(summary.data, "receipt")}>Print X report</Button>
                <Button disabled={!summary.data} icon={<MessageCircle className="size-4" />} onClick={() => summary.data && setWaSummary(summary.data)}>Send X report on WhatsApp</Button>
                <Button variant="primary" disabled={!can("close_register")} icon={<Lock className="size-4" />} onClick={() => setClosing(true)}>Close register</Button>
              </div>
            </Card>
            {summary.data && (
              <Card title="Payments this session">
                {Object.keys(summary.data.payments_by_method).length === 0 ? (
                  <p className="text-sm text-muted">No payments yet.</p>
                ) : (
                  <dl className="flex flex-col gap-2 text-sm">
                    {Object.entries(summary.data.payments_by_method).map(([k, v]) => (
                      <div key={k} className="flex justify-between"><dt className="text-muted">{PAY_METHOD_LABEL[k as keyof typeof PAY_METHOD_LABEL] ?? k}</dt><dd className="tabular font-medium">{money(v)}</dd></div>
                    ))}
                  </dl>
                )}
              </Card>
            )}
            {summary.error && <ErrorBanner message={summary.error} onRetry={summary.reload} />}
          </div>
        </div>
      )}

      <Card title="Register history" className="mt-6" padded={false}>
        <DataTable
          rows={history.data}
          loading={history.loading}
          error={history.error}
          onRetry={history.reload}
          rowKey={(r) => r.id}
          onRowClick={async (r) => {
            try {
              setZView(await loadRegisterSummary(r.id));
            } catch (e) {
              toast.error((e as Error).message);
            }
          }}
          empty={<EmptyState title="No register sessions yet" message="Open the register to start taking cash." />}
          columns={[
            { key: "o", header: "Opened", cell: (r) => <div>{fmtDateTime(r.opened_at)}<div className="text-xs text-muted">{r.opened_name}</div></div> },
            { key: "c", header: "Closed", cell: (r) => (r.closed_at ? <div>{fmtDateTime(r.closed_at)}<div className="text-xs text-muted">{r.closed_name}</div></div> : <Badge tone="ok">Open</Badge>) },
            { key: "f", header: "Opening", align: "right", cell: (r) => money(r.opening_float) },
            { key: "e", header: "Expected", align: "right", cell: (r) => (r.expected_cash === null ? "—" : money(r.expected_cash)) },
            { key: "n", header: "Counted", align: "right", cell: (r) => (r.counted_cash === null ? "—" : money(r.counted_cash)) },
            {
              key: "v", header: "Variance", align: "right",
              cell: (r) => (r.variance === null ? "—" : <span className={num(r.variance) < 0 ? "font-semibold text-bad" : num(r.variance) > 0 ? "font-semibold text-warn" : "text-ok"}>{money(r.variance)}</span>),
            },
          ]}
        />
      </Card>

      {session && (
        <CashMoveModal type={moveType} sessionId={session.id} onClose={() => setMoveType(null)} onDone={() => { setMoveType(null); toast.success("Cash movement recorded"); void reloadAll(); }} />
      )}
      {session && summary.data && (
        <CloseRegisterModal
          open={closing}
          session={session}
          expected={summary.data.expected_cash}
          onClose={() => setClosing(false)}
          onClosed={(z) => {
            setClosing(false);
            setZView(z);
            toast.success("Register closed");
            void reloadAll();
          }}
        />
      )}
      <Modal
        open={Boolean(zView)}
        onClose={() => setZView(null)}
        title={zView?.status === "closed" ? "Z report" : "X report"}
        subtitle={zView ? `${zView.register_name} · ${fmtDateTime(zView.opened_at)}` : ""}
        footer={zView && (
          <>
            <Button className="mr-auto" icon={<MessageCircle className="size-4" />} onClick={() => setWaSummary(zView)}>Send on WhatsApp</Button>
            <Button icon={<FileDown className="size-4" />} onClick={() => void pdf(zReportHtml(zView, branding, "a4"), "a4", `Z-report-${zView.opened_at.slice(0, 10)}.pdf`)}>Save PDF</Button>
            <Button icon={<Printer className="size-4" />} onClick={() => void printZ(zView, "a4")}>Print A4</Button>
            <Button variant="primary" icon={<Printer className="size-4" />} onClick={() => void printZ(zView, "receipt")}>Print receipt</Button>
          </>
        )}
      >
        {zView && <ZSummary z={zView} />}
      </Modal>
      <WhatsAppModal
        key={waSummary ? `wa-${waSummary.session_id}-${waSummary.status}` : "wa-closed"}
        open={Boolean(waSummary)}
        title="Send the register report on WhatsApp"
        subtitle="For example to the owner"
        pickContact
        text={waSummary ? summaryMessage(waSummary, business) : ""}
        onClose={() => setWaSummary(null)}
      />
    </div>
  );
}

function ZSummary({ z }: { z: RegisterSummary }) {
  const row = (label: string, value: string, strong?: boolean) => (
    <div className="flex justify-between py-1 text-sm"><span className={strong ? "font-semibold" : "text-muted"}>{label}</span><span className={"tabular " + (strong ? "font-semibold" : "")}>{value}</span></div>
  );
  return (
    <div className="grid grid-cols-2 gap-6">
      <div>
        <h4 className="mb-1 text-xs font-semibold tracking-wide text-subtle uppercase">Session</h4>
        {row("Opened", `${fmtDateTime(z.opened_at)} · ${z.opened_by_name ?? ""}`)}
        {row("Closed", z.closed_at ? `${fmtDateTime(z.closed_at)} · ${z.closed_by_name ?? ""}` : "Still open")}
        {row("Sales", `${z.sales_count} · ${money(z.sales_total)}`)}
        {row("Discounts", money(z.discount_total))}
        {row("Voided sales", String(z.voided_count))}
        <h4 className="mt-4 mb-1 text-xs font-semibold tracking-wide text-subtle uppercase">Payments</h4>
        {Object.entries(z.payments_by_method).map(([k, v]) => row(PAY_METHOD_LABEL[k as keyof typeof PAY_METHOD_LABEL] ?? k, money(v)))}
      </div>
      <div>
        <h4 className="mb-1 text-xs font-semibold tracking-wide text-subtle uppercase">Cash drawer</h4>
        {Object.entries(z.cash_by_type).map(([k, v]) => row(titleCase(k), money(v)))}
        <div className="my-2 h-px bg-line" />
        {row("Expected cash", money(z.expected_cash), true)}
        {row("Counted cash", z.counted_cash === null ? "—" : money(z.counted_cash))}
        {row("Variance", z.variance === null ? "—" : money(z.variance), true)}
        {z.closing_notes && <p className="mt-2 text-sm text-muted">Notes: {z.closing_notes}</p>}
      </div>
    </div>
  );
}

function OpenRegisterCard({ registerId, registerName, canOpen, onOpened }: { registerId: string; registerName: string; canOpen: boolean; onOpened: () => void }) {
  const [amount, setAmount] = useState("");
  const toast = useToast();
  const submit = useSubmit(async () => {
    if (!registerId) throw new Error("No active register is configured. Add one in Settings.");
    if (amount === "" || num(amount) < 0) throw new Error("Enter the opening cash amount (0 or more).");
    throwIfError(await supabase.rpc("pos_open_register", { p_register_id: registerId, p_opening_float: round2(num(amount)) }));
    toast.success(`${registerName} opened`);
    onOpened();
  });
  return (
    <Card className="mx-auto max-w-lg">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex size-14 items-center justify-center rounded-full bg-warn-bg text-warn"><Lock className="size-7" /></div>
        <h2 className="text-lg font-semibold">{registerName || "Register"} is closed</h2>
        <p className="text-sm text-muted">Count the cash in the drawer and enter it to start the session. Cash sales need an open register.</p>
        {canOpen ? (
          <form className="mt-2 flex w-full max-w-xs flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit.run(); }}>
            <Field label="Opening cash"><MoneyInput autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className="h-11 text-lg" /></Field>
            {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
            <Button type="submit" variant="primary" size="lg" loading={submit.busy} icon={<LockOpen className="size-4" />}>Open register</Button>
          </form>
        ) : (
          <p className="rounded-md bg-card-2 px-3 py-2 text-sm text-muted">You do not have permission to open the register.</p>
        )}
      </div>
    </Card>
  );
}

function CashMoveModal({ type, sessionId, onClose, onDone }: { type: "cash_in" | "cash_out" | null; sessionId: string; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const submit = useSubmit(async () => {
    if (num(amount) <= 0) throw new Error("Amount must be more than zero.");
    if (reason.trim().length < 3) throw new Error("Enter a reason.");
    throwIfError(await supabase.rpc("pos_register_cash_movement", { p_session_id: sessionId, p_type: type, p_amount: round2(num(amount)), p_reason: reason.trim() }));
    setAmount("");
    setReason("");
    onDone();
  });
  return (
    <Modal
      open={Boolean(type)}
      onClose={onClose}
      size="sm"
      title={type === "cash_in" ? "Cash in" : "Cash out / paid out"}
      subtitle={type === "cash_in" ? "Add cash to the drawer (e.g. change float top-up)." : "Remove cash from the drawer (e.g. bank deposit, small purchase)."}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={submit.busy} onClick={() => void submit.run()}>Record</Button></>}
    >
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit.run(); }}>
        <Field label="Amount" required><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} data-autofocus /></Field>
        <Field label="Reason" required><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder={type === "cash_in" ? "e.g. Float top-up from owner" : "e.g. Deposited to BOC"} /></Field>
        {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function CloseRegisterModal({ open, session, expected, onClose, onClosed }: { open: boolean; session: RegisterSession; expected: number; onClose: () => void; onClosed: (z: RegisterSummary) => void }) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [manual, setManual] = useState("");
  const [useCounter, setUseCounter] = useState(true);
  const [notes, setNotes] = useState("");
  const counted = useMemo(
    () => (useCounter ? round2(DENOMINATIONS.reduce((s, d) => s + d * Math.max(0, Math.floor(num(counts[d]))), 0)) : round2(num(manual))),
    [counts, manual, useCounter],
  );
  const variance = round2(counted - num(expected));
  const pending = open ? pendingForSession(session.id) : [];
  const submit = useSubmit(async () => {
    if (pendingForSession(session.id).length) throw new Error("Sales saved without internet for this register have not been sent yet. Connect to the internet and wait until “Offline sales” shows them as sent, then close the register.");
    if (Math.abs(variance) > 0.001 && notes.trim().length < 3) throw new Error("There is a cash difference. Add a note explaining it.");
    const z = throwIfError(await supabase.rpc("pos_close_register", { p_session_id: session.id, p_counted_cash: counted, p_notes: notes.trim() || null })) as RegisterSummary;
    onClosed(z);
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Close register"
      subtitle="Count the cash in the drawer. The difference is recorded on the Z report."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={submit.busy} icon={<Lock className="size-4" />} onClick={() => void submit.run()}>Close register</Button></>}
    >
      {pending.length > 0 && (
        <p className="mb-4 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">
          {pending.length} sale{pending.length === 1 ? " was" : "s were"} saved on this device without internet and {pending.length === 1 ? "is" : "are"} not sent yet. Their cash is not in “Expected cash” until they are sent. Close the register after they are sent.
        </p>
      )}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_260px]">
        <div>
          <div className="mb-3 flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-semibold"><Calculator className="size-4" /> Cash count</span>
            <button className="text-xs text-info underline" onClick={() => setUseCounter((u) => !u)}>{useCounter ? "Enter total instead" : "Use note/coin counter"}</button>
          </div>
          {useCounter ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {DENOMINATIONS.map((d) => (
                <div key={d} className="flex items-center gap-2">
                  <span className="tabular w-16 text-right text-sm text-muted">Rs. {d}</span>
                  <span className="text-subtle">×</span>
                  <Input type="number" min={0} step={1} className="tabular w-20 text-right" value={counts[d] ?? ""} onChange={(e) => setCounts((c) => ({ ...c, [d]: e.target.value }))} aria-label={`Rs ${d} count`} />
                  <span className="tabular flex-1 text-right text-sm">{money(d * Math.max(0, Math.floor(num(counts[d]))), false)}</span>
                </div>
              ))}
            </div>
          ) : (
            <Field label="Counted cash total"><MoneyInput value={manual} onChange={(e) => setManual(e.target.value)} className="h-11 text-lg" /></Field>
          )}
          <Field label="Closing notes" className="mt-4"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="Required if there is a difference" /></Field>
        </div>
        <div className="flex flex-col gap-3 rounded-xl bg-side p-5 text-white">
          <div className="text-xs tracking-wide text-white/50 uppercase">Expected cash</div>
          <div className="tabular text-2xl font-bold">{money(expected)}</div>
          <div className="text-xs tracking-wide text-white/50 uppercase">Counted</div>
          <div className="tabular text-2xl font-bold">{money(counted)}</div>
          <div className="h-px bg-white/10" />
          <div className="text-xs tracking-wide text-white/50 uppercase">Variance</div>
          <div className={"tabular text-2xl font-bold " + (variance < 0 ? "text-red-300" : variance > 0 ? "text-amber-300" : "text-emerald-300")}>{money(variance)}</div>
          <div className="text-xs text-white/50">{variance < 0 ? "Cash short" : variance > 0 ? "Cash over" : "Balanced"}</div>
        </div>
      </div>
      {submit.error && <p className="mt-4 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{submit.error}</p>}
    </Modal>
  );
}
