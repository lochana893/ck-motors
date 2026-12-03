import { useEffect, useMemo, useState } from "react";
import { Ban, Copy, Download, Receipt, Settings2, Wallet } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { listAccounts, listExpenseCategories, listSuppliers, listTechnicians, profilesByIds } from "@/lib/api";
import { saveCsv } from "@/lib/csv";
import { throwIfError } from "@/lib/errors";
import { addDays, fmtDate, fmtDateTime, money, num, round2, titleCase, todayLK } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { PAY_METHOD_LABEL, type Expense, type ExpenseCategory, type PayMethod } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, KeyValue, PageHeader, StatCard } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { DateRangePicker, SearchBox, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";

const STATUS_TONE = { unpaid: "warn", paid: "ok", voided: "neutral" } as const;

export function ExpensesPage() {
  const { can } = useAuth();
  const [range, setRange] = useState<DateRange>(presetRange("month"));
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [term, setTerm] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ from: Expense | null } | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const cats = useAsync(listExpenseCategories, []);

  const list = useAsync(async () => {
    let q = supabase.from("pos_expenses").select("*").gte("expense_date", range.from).lte("expense_date", range.to).order("expense_date", { ascending: false }).order("created_at", { ascending: false }).limit(2000);
    if (status) q = q.eq("status", status);
    if (category) q = q.eq("category_id", category);
    return throwIfError(await q) as Expense[];
  }, [range.from, range.to, status, category]);

  const catName = (id: string) => cats.data?.find((c) => c.id === id)?.name ?? "—";
  const rows = useMemo(() => {
    const t = term.trim().toLowerCase();
    return (list.data ?? []).filter((e) => !t || [e.expense_number, e.description, e.payee, catName(e.category_id)].some((v) => v?.toLowerCase().includes(t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data, term, cats.data]);
  const totals = useMemo(() => {
    const live = rows.filter((e) => e.status !== "voided");
    return { all: round2(live.reduce((s, e) => s + num(e.amount), 0)), paid: round2(live.filter((e) => e.status === "paid").reduce((s, e) => s + num(e.amount), 0)), unpaid: round2(live.filter((e) => e.status === "unpaid").reduce((s, e) => s + num(e.amount), 0)) };
  }, [rows]);
  const open = list.data?.find((e) => e.id === openId) ?? null;

  return (
    <div className="p-6">
      <PageHeader
        title="Expenses"
        subtitle="Workshop running costs. Expenses start unpaid unless you pay them now — nothing is marked paid automatically."
        icon={<Receipt className="size-5" />}
        actions={
          <>
            <Button icon={<Download className="size-4" />} disabled={!rows.length} onClick={() => void saveCsv(`expenses-${range.from}-to-${range.to}`, rows, [
              { header: "No.", value: (r) => r.expense_number },
              { header: "Date", value: (r) => r.expense_date },
              { header: "Category", value: (r) => catName(r.category_id) },
              { header: "Description", value: (r) => r.description },
              { header: "Payee", value: (r) => r.payee },
              { header: "Amount", value: (r) => num(r.amount).toFixed(2) },
              { header: "Status", value: (r) => r.status },
              { header: "Method", value: (r) => (r.payment_method ? PAY_METHOD_LABEL[r.payment_method] : "") },
              { header: "Paid at", value: (r) => fmtDateTime(r.paid_at) },
            ])}>Export CSV</Button>
            {can("manage_finance") && <Button icon={<Settings2 className="size-4" />} onClick={() => setCatsOpen(true)}>Categories</Button>}
            {can("create_expenses") && <Button variant="primary" icon={<Receipt className="size-4" />} onClick={() => setCreating({ from: null })}>Add expense</Button>}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-3 gap-3">
        <StatCard label="Expenses in period" value={money(totals.all)} />
        <StatCard label="Paid" value={money(totals.paid)} tone="ok" />
        <StatCard label="Unpaid" value={money(totals.unpaid)} tone={totals.unpaid > 0 ? "warn" : "default"} />
      </div>
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Description, payee, number…" />
          <DateRangePicker value={range} onChange={setRange} />
          <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option><option value="unpaid">Unpaid</option><option value="paid">Paid</option><option value="voided">Voided</option></Select>
          <Select className="w-44" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        </Toolbar>
        <DataTable
          rows={rows}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          empty={<EmptyState title="No expenses in this period" />}
          columns={[
            { key: "n", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.expense_number}</span> },
            { key: "d", header: "Date", cell: (r) => fmtDate(r.expense_date) },
            { key: "c", header: "Category", cell: (r) => catName(r.category_id) },
            { key: "desc", header: "Description", cell: (r) => <div>{r.description}{r.is_recurring && <Badge tone="info" className="ml-2">{titleCase(r.recurrence ?? "recurring")}</Badge>}<div className="text-xs text-muted">{r.payee}</div></div> },
            { key: "a", header: "Amount", align: "right", cell: (r) => <span className={r.status === "voided" ? "text-subtle line-through" : ""}>{money(r.amount)}</span> },
            { key: "s", header: "Status", cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{titleCase(r.status)}</Badge> },
          ]}
        />
      </Card>
      <ExpenseDetail expense={open} catName={catName} onClose={() => setOpenId(null)} onDuplicate={(e) => { setOpenId(null); setCreating({ from: e }); }} onChanged={list.reload} />
      <ExpenseEditor state={creating} categories={cats.data ?? []} onClose={() => setCreating(null)} onSaved={() => { setCreating(null); list.reload(); }} />
      <CategoriesModal open={catsOpen} categories={cats.data ?? []} onClose={() => setCatsOpen(false)} onChanged={cats.reload} />
    </div>
  );
}

function PayFields({ method, setMethod, account, setAccount, fromRegister, setFromRegister }: {
  method: PayMethod; setMethod: (m: PayMethod) => void; account: string; setAccount: (a: string) => void; fromRegister: boolean; setFromRegister: (v: boolean) => void;
}) {
  const { session } = useRegister();
  const { can } = useAuth();
  const accounts = useAsync(async () => (can("view_financials") ? listAccounts() : []), []);
  return (
    <>
      <Field label="Payment method">
        <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="card">Card</option></Select>
      </Field>
      {(accounts.data?.length ?? 0) > 0 ? (
        <Field label="Paid from account">
          <Select value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Default for method</option>
            {accounts.data!.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
      ) : <div />}
      {method === "cash" && (
        <div className="col-span-2">
          <Checkbox label="Paid from the cash drawer" checked={fromRegister} onChange={setFromRegister} hint={session ? "Recorded as cash out on the open register session" : "No register is open on this computer — untick if the cash came from elsewhere"} />
        </div>
      )}
    </>
  );
}

function ExpenseEditor({ state, categories, onClose, onSaved }: { state: { from: Expense | null } | null; categories: ExpenseCategory[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { session } = useRegister();
  const suppliers = useAsync(() => listSuppliers(true), []);
  const techs = useAsync(listTechnicians, []);
  const [f, setF] = useState({ category_id: "", expense_date: todayLK(), amount: "", description: "", payee: "", supplier_id: "", technician_id: "", is_recurring: false, recurrence: "monthly", notes: "" });
  const [payNow, setPayNow] = useState(false);
  const [method, setMethod] = useState<PayMethod>("cash");
  const [account, setAccount] = useState("");
  const [fromRegister, setFromRegister] = useState(true);

  useEffect(() => {
    if (!state) return;
    const e = state.from;
    const nextDate = e?.recurrence === "weekly" ? addDays(e.expense_date, 7) : e?.recurrence === "yearly" ? addDays(e.expense_date, 365) : e ? addMonth(e.expense_date) : todayLK();
    setF(e ? {
      category_id: e.category_id, expense_date: nextDate, amount: String(num(e.amount)), description: e.description, payee: e.payee ?? "", supplier_id: e.supplier_id ?? "",
      technician_id: e.technician_id ?? "", is_recurring: e.is_recurring, recurrence: e.recurrence ?? "monthly", notes: e.notes ?? "",
    } : { category_id: "", expense_date: todayLK(), amount: "", description: "", payee: "", supplier_id: "", technician_id: "", is_recurring: false, recurrence: "monthly", notes: "" });
    setPayNow(false);
    setMethod("cash");
    setAccount("");
    setFromRegister(Boolean(session));
  }, [state, session]);

  const save = useSubmit(async () => {
    if (!f.category_id) throw new Error("Choose a category.");
    if (num(f.amount) <= 0) throw new Error("Enter the amount.");
    if (!f.description.trim()) throw new Error("Enter a description.");
    if (payNow && method === "cash" && fromRegister && !session) throw new Error("Open the cash register, or untick “Paid from the cash drawer”.");
    const res = throwIfError(await supabase.rpc("pos_create_expense", {
      payload: {
        category_id: f.category_id, expense_date: f.expense_date, amount: round2(num(f.amount)), description: f.description.trim(), payee: f.payee.trim() || null,
        supplier_id: f.supplier_id || null, technician_id: f.technician_id || null, is_recurring: f.is_recurring, recurrence: f.is_recurring ? f.recurrence : null, notes: f.notes.trim() || null,
        pay_now: payNow, payment_method: payNow ? method : null, account_id: payNow ? account || null : null,
        register_session_id: payNow && method === "cash" && fromRegister ? session?.id ?? null : null, from_register: payNow && method === "cash" && fromRegister,
      },
    })) as { expense_number: string };
    toast.success(`Expense ${res.expense_number} saved${payNow ? " and paid" : " (unpaid)"}`);
    onSaved();
  });

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      size="lg"
      title={state?.from ? `Repeat ${state.from.expense_number}` : "Add expense"}
      subtitle={state?.from ? "A new, separate expense is created from the recurring one. It is not paid until you pay it." : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>{payNow ? "Save and pay" : "Save as unpaid"}</Button></>}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Category" required>
          <Select value={f.category_id} onChange={set("category_id")}><option value="">Choose…</option>{categories.filter((c) => c.is_active || c.id === f.category_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        </Field>
        <Field label="Date" required><Input type="date" value={f.expense_date} max={todayLK()} onChange={set("expense_date")} /></Field>
        <Field label="Description" required className="col-span-2"><Input value={f.description} onChange={set("description")} maxLength={200} placeholder="e.g. CEB electricity bill – November" /></Field>
        <Field label="Amount" required><MoneyInput value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Payee"><Input value={f.payee} onChange={set("payee")} maxLength={120} /></Field>
        <Field label="Supplier (optional)"><Select value={f.supplier_id} onChange={set("supplier_id")}><option value="">—</option>{(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.supplier_name}</option>)}</Select></Field>
        <Field label="Technician (optional)" hint="For wages, commissions or advances"><Select value={f.technician_id} onChange={set("technician_id")}><option value="">—</option>{(techs.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</Select></Field>
        <div className="flex items-center gap-4">
          <Checkbox label="Recurring expense" checked={f.is_recurring} onChange={(v) => setF({ ...f, is_recurring: v })} />
          {f.is_recurring && <Select className="w-32" value={f.recurrence} onChange={set("recurrence")}><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></Select>}
        </div>
        <Field label="Notes" className="col-span-2"><Textarea rows={2} value={f.notes} onChange={set("notes")} maxLength={500} /></Field>
        <div className="col-span-2 rounded-lg border border-line p-3">
          <Checkbox label="Pay this expense now" checked={payNow} onChange={setPayNow} hint="Leave unticked to record a bill that will be paid later." />
          {payNow && <div className="mt-3 grid grid-cols-2 gap-4"><PayFields method={method} setMethod={setMethod} account={account} setAccount={setAccount} fromRegister={fromRegister} setFromRegister={setFromRegister} /></div>}
        </div>
      </div>
      {save.error && <p className="mt-3 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
    </Modal>
  );
}

function addMonth(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}

function ExpenseDetail({ expense, catName, onClose, onDuplicate, onChanged }: { expense: Expense | null; catName: (id: string) => string; onClose: () => void; onDuplicate: (e: Expense) => void; onChanged: () => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const { session } = useRegister();
  const [mode, setMode] = useState<"view" | "pay" | "void">("view");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [account, setAccount] = useState("");
  const [fromRegister, setFromRegister] = useState(true);
  const [reason, setReason] = useState("");
  const people = useAsync(async () => (expense ? profilesByIds([(expense as Expense & { created_by?: string }).created_by ?? ""]) : new Map()), [expense?.id]);

  useEffect(() => {
    setMode("view"); setMethod("cash"); setAccount(""); setFromRegister(Boolean(session)); setReason("");
  }, [expense?.id, session]);

  const pay = useSubmit(async () => {
    if (!expense) return;
    if (method === "cash" && fromRegister && !session) throw new Error("Open the cash register, or untick “Paid from the cash drawer”.");
    throwIfError(await supabase.rpc("pos_pay_expense", { p_expense_id: expense.id, p_method: method, p_account_id: account || null, p_register_session_id: method === "cash" && fromRegister ? session?.id ?? null : null, p_from_register: method === "cash" && fromRegister }));
    toast.success(`${expense.expense_number} paid`);
    onChanged();
    onClose();
  });
  const voidIt = useSubmit(async () => {
    if (!expense) return;
    if (reason.trim().length < 3) throw new Error("Enter the reason for voiding.");
    throwIfError(await supabase.rpc("pos_void_expense", { p_expense_id: expense.id, p_reason: reason.trim() }));
    toast.success(`${expense.expense_number} voided`);
    onChanged();
    onClose();
  });

  const e = expense;
  const createdBy = (e as (Expense & { created_by?: string }) | null)?.created_by;
  return (
    <Modal
      open={Boolean(e)}
      onClose={onClose}
      size="md"
      title={e ? `Expense ${e.expense_number}` : "Expense"}
      subtitle={e ? `${fmtDate(e.expense_date)} · ${catName(e.category_id)}` : undefined}
      footer={e && (mode === "view" ? (
        <>
          {e.status !== "voided" && can("manage_finance") && <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setMode("void")} className="mr-auto">Void</Button>}
          {e.is_recurring && can("create_expenses") && <Button icon={<Copy className="size-4" />} onClick={() => onDuplicate(e)}>Repeat for next period</Button>}
          {e.status === "unpaid" && can("create_expenses") && <Button variant="success" icon={<Wallet className="size-4" />} onClick={() => setMode("pay")}>Pay expense</Button>}
        </>
      ) : mode === "pay" ? (
        <><Button onClick={() => setMode("view")}>Back</Button><Button variant="success" loading={pay.busy} onClick={() => void pay.run()}>Pay {money(e.amount)}</Button></>
      ) : (
        <><Button onClick={() => setMode("view")}>Back</Button><Button variant="danger" loading={voidIt.busy} onClick={() => void voidIt.run()}>Void expense</Button></>
      ))}
    >
      {e && (
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between">
            <div><div className="text-lg font-semibold">{e.description}</div><div className="text-sm text-muted">{e.payee}</div></div>
            <div className="text-right"><div className="tabular text-xl font-bold">{money(e.amount)}</div><Badge tone={STATUS_TONE[e.status]}>{titleCase(e.status)}</Badge></div>
          </div>
          <KeyValue cols={2} items={[
            { label: "Paid", value: e.paid_at ? `${fmtDateTime(e.paid_at)} · ${e.payment_method ? PAY_METHOD_LABEL[e.payment_method] : ""}` : "Not paid" },
            { label: "Recorded by", value: createdBy ? people.data?.get(createdBy)?.full_name ?? "—" : "—" },
            { label: "Recurring", value: e.is_recurring ? titleCase(e.recurrence ?? "") : "No" },
            { label: "Recorded", value: fmtDateTime(e.created_at) },
          ]} />
          {e.notes && <p className="text-sm text-muted">Notes: {e.notes}</p>}
          {e.status === "voided" && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">Voided — {e.void_reason}</p>}
          {mode === "pay" && <div className="grid grid-cols-2 gap-4 rounded-lg border border-line p-3"><PayFields method={method} setMethod={setMethod} account={account} setAccount={setAccount} fromRegister={fromRegister} setFromRegister={setFromRegister} /></div>}
          {mode === "void" && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted">The expense stays on record, marked voided.{e.status === "paid" ? " A reversing entry is posted to the account it was paid from." : ""}</p>
              <Field label="Reason" required><Textarea rows={2} value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={300} data-autofocus /></Field>
            </div>
          )}
          {(pay.error || voidIt.error) && <p className="text-sm text-bad">{pay.error || voidIt.error}</p>}
        </div>
      )}
    </Modal>
  );
}

function CategoriesModal({ open, categories, onClose, onChanged }: { open: boolean; categories: ExpenseCategory[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const save = useSubmit(async (id: string | null, n: string, active: boolean) => {
    if (!n.trim()) throw new Error("Enter a category name.");
    throwIfError(await supabase.rpc("pos_save_expense_category", { p_id: id, p_name: n.trim(), p_is_active: active }));
    if (!id) setName("");
    toast.success("Category saved");
    onChanged();
  });
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Expense categories" subtitle="Categories are never deleted; deactivate ones you no longer use.">
      <div className="flex flex-col gap-3">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void save.run(null, name, true); }}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category" maxLength={60} />
          <Button type="submit" variant="primary" loading={save.busy}>Add</Button>
        </form>
        {save.error && <p className="text-sm text-bad">{save.error}</p>}
        <ul className="flex max-h-80 flex-col divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {categories.map((c) => (
            <li key={c.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <span className={c.is_active ? "" : "text-subtle line-through"}>{c.name}</span>
              <Button size="sm" variant="ghost" disabled={save.busy} onClick={() => void save.run(c.id, c.name, !c.is_active)}>{c.is_active ? "Deactivate" : "Activate"}</Button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
