import { useEffect, useMemo, useRef, useState } from "react";
import { Banknote, CreditCard, Landmark, AlertTriangle, FileClock } from "lucide-react";
import { Link } from "react-router-dom";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Field, Input, MoneyInput } from "@/components/ui/Form";
import { money, num, round2 } from "@/lib/format";
import type { PayMethod } from "@/lib/types";

export interface PaymentResult {
  payments: { method: PayMethod; amount: number; reference?: string }[];
  tendered: number;
  change: number;
  balance: number;
}

export interface WalkInFields {
  name: string;
  phone: string;
  setName: (v: string) => void;
  setPhone: (v: string) => void;
  isWalkIn: boolean;
  useWalkIn: () => void;
}

export function PaymentModal({ open, total, registerOpen, allowCredit, creditHint, walkIn, busy, error, onClose, onConfirm }: {
  open: boolean;
  total: number;
  registerOpen: boolean;
  allowCredit: boolean;
  creditHint: string;
  walkIn?: WalkInFields | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (r: PaymentResult) => void;
}) {
  const [cash, setCash] = useState("");
  const [card, setCard] = useState("");
  const [cardRef, setCardRef] = useState("");
  const [bank, setBank] = useState("");
  const [bankRef, setBankRef] = useState("");
  const cashRef = useRef<HTMLInputElement>(null);
  const [askWho, setAskWho] = useState(false);

  useEffect(() => {
    if (open) {
      setCash(registerOpen ? String(total) : "");
      setCard("");
      setCardRef("");
      setBank("");
      setBankRef("");
      setAskWho(false);
      setTimeout(() => cashRef.current?.select(), 50);
    }
  }, [open, total, registerOpen]);

  const calc = useMemo(() => {
    const cardAmt = round2(Math.max(0, num(card)));
    const bankAmt = round2(Math.max(0, num(bank)));
    const nonCash = round2(cardAmt + bankAmt);
    const tendered = round2(Math.max(0, num(cash)));
    const remainingForCash = Math.max(0, round2(total - nonCash));
    const cashApplied = round2(Math.min(tendered, remainingForCash));
    const change = round2(tendered - cashApplied);
    const paid = round2(nonCash + cashApplied);
    const balance = round2(total - paid);
    return { cardAmt, bankAmt, nonCash, tendered, cashApplied, change, paid, balance };
  }, [cash, card, bank, total]);

  const overNonCash = calc.nonCash > total + 0.001;
  const creditBlocked = calc.balance > 0 && !allowCredit;
  const canConfirm = !busy && !overNonCash && !creditBlocked && (calc.paid > 0 || calc.balance > 0) && !(calc.tendered > 0 && !registerOpen);

  const submit = () => {
    if (!canConfirm) return;
    const payments: PaymentResult["payments"] = [];
    if (calc.cashApplied > 0) payments.push({ method: "cash", amount: calc.cashApplied });
    if (calc.cardAmt > 0) payments.push({ method: "card", amount: calc.cardAmt, reference: cardRef.trim() || undefined });
    if (calc.bankAmt > 0) payments.push({ method: "bank_transfer", amount: calc.bankAmt, reference: bankRef.trim() || undefined });
    onConfirm({ payments, tendered: calc.tendered, change: calc.change, balance: calc.balance });
  };

  const quick = [total, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000, Math.ceil(total / 5000) * 5000].filter((v, i, a) => v > 0 && a.indexOf(v) === i);

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      dismissable={!busy}
      size="lg"
      title="Take payment"
      subtitle="Split across cash, card and bank transfer if needed."
      footer={
        <>
          <Button onClick={onClose} disabled={busy} className="mr-auto">Back to cart</Button>
          <Button
            variant="secondary"
            size="lg"
            icon={<FileClock className="size-4" />}
            disabled={busy || total <= 0}
            title="Give the customer an invoice marked UNPAID. No money is recorded."
            onClick={() => {
              if (allowCredit) onConfirm({ payments: [], tendered: 0, change: 0, balance: total });
              else setAskWho(true);
            }}
          >
            Unpaid invoice (pay later)
          </Button>
          <Button variant="success" size="lg" loading={busy} disabled={!canConfirm} onClick={submit} kbd="Enter">
            {calc.balance > 0 ? "Complete credit sale" : "Complete sale"}
          </Button>
        </>
      }
    >
      <div
        className="grid grid-cols-[1fr_280px] gap-6"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            submit();
          }
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border border-line p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><Banknote className="size-4 text-ok" /> Cash</div>
            {!registerOpen ? (
              <div className="flex items-center gap-2 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">
                <AlertTriangle className="size-4" /> Cash needs an open register. <Link to="/register" className="font-semibold underline">Open register</Link>
              </div>
            ) : (
              <>
                <Field label="Cash tendered">
                  <MoneyInput ref={cashRef} value={cash} onChange={(e) => setCash(e.target.value)} className="h-11 text-lg" />
                </Field>
                <div className="mt-2 flex flex-wrap gap-2">
                  {quick.map((q) => (
                    <button key={q} onClick={() => setCash(String(q))} className="rounded-md border border-line bg-card-2 px-2.5 py-1 text-xs font-medium hover:border-brand">
                      {money(q)}
                    </button>
                  ))}
                  <button onClick={() => setCash("")} className="rounded-md px-2 py-1 text-xs text-muted hover:text-ink">Clear</button>
                </div>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="rounded-lg border border-line p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><CreditCard className="size-4 text-info" /> Card</div>
              <div className="flex flex-col gap-2">
                <MoneyInput value={card} placeholder="0.00" onChange={(e) => setCard(e.target.value)} />
                <Input value={cardRef} placeholder="Approval code / last 4" onChange={(e) => setCardRef(e.target.value)} maxLength={60} />
              </div>
            </div>
            <div className="rounded-lg border border-line p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><Landmark className="size-4 text-navy" /> Bank transfer</div>
              <div className="flex flex-col gap-2">
                <MoneyInput value={bank} placeholder="0.00" onChange={(e) => setBank(e.target.value)} />
                <Input value={bankRef} placeholder="Transfer reference" onChange={(e) => setBankRef(e.target.value)} maxLength={60} />
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-xl bg-side p-5 text-white">
          <div className="text-xs tracking-wide text-white/50 uppercase">Amount due</div>
          <div className="tabular text-3xl font-bold">{money(total)}</div>
          <div className="my-3 h-px bg-white/10" />
          <Row label="Cash applied" value={money(calc.cashApplied)} />
          <Row label="Card" value={money(calc.cardAmt)} />
          <Row label="Bank transfer" value={money(calc.bankAmt)} />
          <div className="my-2 h-px bg-white/10" />
          <Row label="Paid now" value={money(calc.paid)} strong />
          {calc.change > 0 && <Row label="CHANGE" value={money(calc.change)} big tone="ok" />}
          {calc.balance > 0 && <Row label="Balance (credit)" value={money(calc.balance)} big tone="warn" />}
          {overNonCash && <p className="mt-2 rounded bg-bad/20 p-2 text-xs text-red-200">Card + bank cannot exceed the amount due.</p>}
          {creditBlocked && <p className="mt-2 rounded bg-warn/20 p-2 text-xs text-amber-100">{creditHint}</p>}
        </div>
      </div>
      {askWho && (
        <div className={"mt-4 flex flex-col gap-3 rounded-lg border-2 p-4 text-sm " + (allowCredit ? "border-ok bg-ok-bg" : "border-warn bg-warn-bg")} role="alert">
          <p className={"font-semibold " + (allowCredit ? "text-ok" : "text-warn")}>{allowCredit ? "Ready: the invoice will be saved as UNPAID." : "Who is this unpaid invoice for?"}</p>
          {walkIn && walkIn.isWalkIn ? (
            <>
              <p className="text-ink">Customer name and phone number, so the balance can be collected later.</p>
              <div className="grid grid-cols-2 gap-3 keep-cols">
                <Input placeholder="Customer name" value={walkIn.name} onChange={(e) => walkIn.setName(e.target.value)} maxLength={120} autoFocus />
                <Input placeholder="Phone number" inputMode="tel" value={walkIn.phone} onChange={(e) => walkIn.setPhone(e.target.value)} maxLength={20} />
              </div>
            </>
          ) : !allowCredit ? (
            <p className="text-ink">
              Choose the registered customer in the cart (Back to cart → Customer &amp; vehicle), or{" "}
              {walkIn && <button type="button" className="font-semibold text-brand underline" onClick={walkIn.useWalkIn}>use a walk-in name and phone instead</button>}.
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button variant="success" icon={<FileClock className="size-4" />} loading={busy} disabled={!allowCredit || total <= 0} onClick={() => onConfirm({ payments: [], tendered: 0, change: 0, balance: total })}>Save unpaid invoice</Button>
          </div>
        </div>
      )}
      <p className="mt-4 rounded-md bg-card-2 px-3 py-2 text-xs text-muted">
        Only enter the money you actually received now. If the customer will pay later, press <b>Unpaid invoice (pay later)</b>: the invoice is printed as UNPAID and nothing is added to cash or income until you record the payment.

      </p>
      {error && <p className="mt-4 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad" role="alert">{error}</p>}
    </Modal>
  );
}

function Row({ label, value, strong, big, tone }: { label: string; value: string; strong?: boolean; big?: boolean; tone?: "ok" | "warn" }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={big ? "text-sm font-semibold" : "text-sm text-white/65"}>{label}</span>
      <span className={["tabular", strong && "font-semibold", big && "text-xl font-bold", tone === "ok" && "text-emerald-300", tone === "warn" && "text-amber-300"].filter(Boolean).join(" ")}>{value}</span>
    </div>
  );
}
