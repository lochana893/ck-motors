import { useEffect, useState } from "react";
import { ArrowLeftRight, Landmark, Pencil, Plus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { listAccounts, profilesByIds } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { fmtDateTime, lkRangeToUtc, money, num, round2, titleCase } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import type { Account } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, Notice, PageHeader } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { DateRangePicker, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";

interface Txn { id: number; account_id: string; amount: number; txn_type: string; memo: string | null; created_by: string | null; created_at: string }

export function AccountsPage() {
  const { can } = useAuth();
  const accounts = useAsync(listAccounts, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [range, setRange] = useState<DateRange>(presetRange("month"));
  const [transfer, setTransfer] = useState(false);
  const [editing, setEditing] = useState<{ account: Account | null } | null>(null);

  useEffect(() => {
    if (!selected && accounts.data?.length) setSelected(accounts.data[0]!.id);
  }, [accounts.data, selected]);

  const ledger = useAsync(async () => {
    if (!selected) return { rows: [] as (Txn & { by: string; running: number })[], opening: 0 };
    const { gte, lt } = lkRangeToUtc(range.from, range.to);
    const [rows, before] = await Promise.all([
      supabase.from("pos_account_transactions").select("*").eq("account_id", selected).gte("created_at", gte).lt("created_at", lt).order("created_at").order("id").limit(5000).then((r) => throwIfError(r) as Txn[]),
      supabase.from("pos_account_transactions").select("amount").eq("account_id", selected).lt("created_at", gte).limit(100000).then((r) => throwIfError(r) as { amount: number }[]),
    ]);
    const acct = accounts.data?.find((a) => a.id === selected);
    const opening = round2(num(acct?.opening_balance) + before.reduce((s, r) => s + num(r.amount), 0));
    const people = await profilesByIds(rows.map((r) => r.created_by ?? ""));
    let run = opening;
    const out = rows.map((r) => {
      run = round2(run + num(r.amount));
      return { ...r, by: r.created_by ? people.get(r.created_by)?.full_name ?? "—" : "—", running: run };
    });
    return { rows: out.reverse(), opening };
  }, [selected, range.from, range.to, accounts.data]);

  const total = round2((accounts.data ?? []).filter((a) => a.is_active).reduce((s, a) => s + num(a.balance), 0));
  const acct = accounts.data?.find((a) => a.id === selected);

  return (
    <div className="p-6">
      <PageHeader
        title="Financial Accounts"
        subtitle="Cash drawer, card settlements and bank balances, built only from POS transactions recorded in this system."
        icon={<Landmark className="size-5" />}
        actions={can("manage_finance") && (
          <>
            <Button icon={<Plus className="size-4" />} onClick={() => setEditing({ account: null })}>Add account</Button>
            <Button variant="primary" icon={<ArrowLeftRight className="size-4" />} onClick={() => setTransfer(true)}>Transfer funds</Button>
          </>
        )}
      />
      <div className="mb-4"><Notice>Balances start from each account's opening balance plus POS activity. Payments taken on the website before the POS was installed are not included.</Notice></div>
      <div className="mb-4 grid grid-cols-4 gap-3">
        {(accounts.data ?? []).map((a) => (
          <button key={a.id} type="button" onClick={() => setSelected(a.id)} className={"rounded-xl border bg-card p-4 text-left shadow-xs transition " + (selected === a.id ? "border-brand ring-2 ring-brand/20" : "border-line hover:border-subtle")}>
            <div className="flex items-center justify-between text-xs text-muted"><span>{titleCase(a.account_type)}</span>{!a.is_active && <Badge>Inactive</Badge>}</div>
            <div className="mt-1 font-semibold">{a.name}</div>
            <div className={"tabular mt-2 text-xl font-bold " + (num(a.balance) < 0 ? "text-bad" : "")}>{money(a.balance)}</div>
          </button>
        ))}
        <div className="rounded-xl border border-dashed border-line p-4">
          <div className="text-xs text-muted">All active accounts</div>
          <div className="tabular mt-3 text-xl font-bold">{money(total)}</div>
        </div>
      </div>
      <Card
        padded={false}
        title={acct ? `${acct.name} ledger` : "Ledger"}
        actions={
          <div className="flex gap-2">
            {acct && can("manage_finance") && <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing({ account: acct })}>Edit account</Button>}
            <Button size="sm" disabled={!ledger.data?.rows.length} onClick={() => void saveCsv(`ledger-${acct?.name ?? "account"}-${range.from}-to-${range.to}`, ledger.data?.rows ?? [], [
              { header: "Date", value: (r) => fmtDateTime(r.created_at) },
              { header: "Type", value: (r) => titleCase(r.txn_type) },
              { header: "Memo", value: (r) => r.memo },
              { header: "Amount", value: (r) => num(r.amount).toFixed(2) },
              { header: "Balance", value: (r) => r.running.toFixed(2) },
              { header: "By", value: (r) => r.by },
            ])}>Export CSV</Button>
          </div>
        }
      >
        <Toolbar>
          <DateRangePicker value={range} onChange={setRange} />
          {ledger.data && <span className="ml-auto text-sm text-muted">Opening balance for period <b className="tabular text-ink">{money(ledger.data.opening)}</b></span>}
        </Toolbar>
        <DataTable
          rows={ledger.data?.rows}
          loading={ledger.loading || accounts.loading}
          error={ledger.error || accounts.error}
          onRetry={() => { accounts.reload(); ledger.reload(); }}
          rowKey={(r) => String(r.id)}
          empty={<EmptyState title="No transactions in this period" />}
          columns={[
            { key: "d", header: "Date", cell: (r) => fmtDateTime(r.created_at) },
            { key: "t", header: "Type", cell: (r) => <Badge tone={num(r.amount) >= 0 ? "ok" : "neutral"}>{titleCase(r.txn_type)}</Badge> },
            { key: "m", header: "Memo", cell: (r) => <span className="text-muted">{r.memo ?? ""}</span> },
            { key: "b", header: "By", cell: (r) => r.by },
            { key: "in", header: "In", align: "right", cell: (r) => (num(r.amount) > 0 ? money(r.amount) : "") },
            { key: "out", header: "Out", align: "right", cell: (r) => (num(r.amount) < 0 ? money(-num(r.amount)) : "") },
            { key: "bal", header: "Balance", align: "right", cell: (r) => <span className="font-medium">{money(r.running)}</span> },
          ]}
        />
      </Card>
      <TransferModal open={transfer} accounts={accounts.data ?? []} onClose={() => setTransfer(false)} onDone={() => { setTransfer(false); accounts.reload(); }} />
      <AccountEditor state={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); accounts.reload(); }} />
    </div>
  );
}

function TransferModal({ open, accounts, onClose, onDone }: { open: boolean; accounts: Account[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  useEffect(() => { if (open) { setFrom(""); setTo(""); setAmount(""); setMemo(""); } }, [open]);

  const submit = useSubmit(async () => {
    if (!from || !to || from === to) throw new Error("Choose two different accounts.");
    if (num(amount) <= 0) throw new Error("Enter the amount.");
    if (memo.trim().length < 3) throw new Error("Describe the transfer (e.g. Cash banked at BOC).");
    throwIfError(await supabase.rpc("pos_transfer_funds", { p_from_account: from, p_to_account: to, p_amount: round2(num(amount)), p_memo: memo.trim() }));
    toast.success(`Transferred ${money(amount)}`);
    onDone();
  });
  const active = accounts.filter((a) => a.is_active);

  return (
    <Modal open={open} onClose={onClose} size="sm" title="Transfer funds" subtitle="Moves money between accounts, e.g. banking the day's cash."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={submit.busy} onClick={() => void submit.run()}>Transfer</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="From"><Select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose…</option>{active.map((a) => <option key={a.id} value={a.id}>{a.name} ({money(a.balance)})</option>)}</Select></Field>
        <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{active.filter((a) => a.id !== from).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
        <Field label="Amount" required><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Memo" required><Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} /></Field>
        {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
      </div>
    </Modal>
  );
}

function AccountEditor({ state, onClose, onSaved }: { state: { account: Account | null } | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: "", account_type: "bank", opening_balance: "", notes: "", is_active: true });
  const editing = state?.account ?? null;
  useEffect(() => {
    if (!state) return;
    const a = state.account;
    setF(a ? { name: a.name, account_type: a.account_type, opening_balance: String(num(a.opening_balance)), notes: "", is_active: a.is_active } : { name: "", account_type: "bank", opening_balance: "", notes: "", is_active: true });
  }, [state]);

  const save = useSubmit(async () => {
    if (!f.name.trim()) throw new Error("Enter the account name.");
    throwIfError(await supabase.rpc("pos_save_account", { p_account: { id: editing?.id ?? null, name: f.name.trim(), account_type: f.account_type, opening_balance: editing ? undefined : round2(num(f.opening_balance)), notes: f.notes.trim() || null, is_active: f.is_active } }));
    toast.success("Account saved");
    onSaved();
  });

  return (
    <Modal open={Boolean(state)} onClose={onClose} size="sm" title={editing ? `Edit ${editing.name}` : "Add account"}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} placeholder="e.g. BOC Current Account" /></Field>
        <Field label="Type"><Select value={f.account_type} onChange={(e) => setF({ ...f, account_type: e.target.value })}>{["cash", "bank", "card", "mobile", "other"].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
        {!editing && <Field label="Opening balance" hint="The real balance on the day you start using this account in the POS. It cannot be changed later."><MoneyInput value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} /></Field>}
        <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={300} /></Field>
        {editing && <Checkbox label="Active" checked={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} />}
        {save.error && <p className="text-sm text-bad">{save.error}</p>}
      </div>
    </Modal>
  );
}
