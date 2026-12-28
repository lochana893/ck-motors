import { useEffect, useRef, useState } from "react";
import { Ban, FileDown, MessageCircle, Printer, ReceiptText, Wallet } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useSettings } from "@/context/SettingsContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { loadSaleBundle } from "@/lib/api";
import { isSchemaMissing, throwIfError } from "@/lib/errors";
import { fmtDateTime, money, num, qty, round2 } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/ids";
import { supabase } from "@/lib/supabase";
import { PAY_METHOD_LABEL, type PayMethod, type Sale } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, ErrorBanner, KeyValue, Spinner, type Tone } from "@/components/ui/Display";
import { Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { useSaleDocs } from "./useSaleDocs";
import { WhatsAppModal } from "@/components/ui/WhatsAppModal";
import { invoiceMessage, invoicePhone } from "@/lib/messages";

export const SALE_STATUS_TONE: Record<Sale["status"], Tone> = { paid: "ok", partial: "warn", unpaid: "bad", voided: "neutral" };

export function SaleStatusBadge({ status }: { status: Sale["status"] }) {
  return <Badge tone={SALE_STATUS_TONE[status]}>{status === "partial" ? "Partly paid" : status[0]!.toUpperCase() + status.slice(1)}</Badge>;
}

export function SaleDetailModal({ saleId, onClose, onChanged }: { saleId: string | null; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const docs = useSaleDocs();
  const [tick, setTick] = useState(0);
  const [payOpen, setPayOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [justPaid, setJustPaid] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const { business } = useSettings();
  const bundle = useAsync(async () => (saleId ? loadSaleBundle(saleId) : null), [saleId, tick]);
  const b = bundle.data;
  useEffect(() => setJustPaid(false), [saleId]);

  const changed = () => {
    setTick((t) => t + 1);
    onChanged();
  };

  return (
    <>
      <Modal
        open={Boolean(saleId)}
        onClose={onClose}
        size="xl"
        title={b ? `Invoice ${b.sale.invoice_number}` : "Invoice"}
        subtitle={b ? fmtDateTime(b.sale.created_at) : undefined}
        footer={
          b && (
            <>
              {b.sale.status !== "voided" && can("void_sales") && (
                <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setVoidOpen(true)} className="mr-auto">Void sale</Button>
              )}
              {num(b.sale.balance) > 0 && b.sale.status !== "voided" && can("record_payments") && (
                <Button variant="success" icon={<Wallet className="size-4" />} onClick={() => setPayOpen(true)}>Record payment</Button>
              )}
              {b.sale.status !== "voided" && <Button icon={<MessageCircle className="size-4" />} onClick={() => setWaOpen(true)}>WhatsApp</Button>}
              <Button icon={<FileDown className="size-4" />} onClick={() => void docs.saveInvoicePdf(b)}>PDF</Button>
              <Button icon={<Printer className="size-4" />} onClick={() => void docs.printInvoice(b, { reprint: true })}>A4 invoice</Button>
              <Button variant="primary" icon={<ReceiptText className="size-4" />} onClick={() => void docs.printReceipt(b, { reprint: true })}>Reprint receipt</Button>
            </>
          )
        }
      >
        {bundle.loading && !b ? (
          <Spinner />
        ) : bundle.error ? (
          <ErrorBanner message={bundle.error} onRetry={bundle.reload} />
        ) : b ? (
          <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-6">
              <KeyValue
                cols={4}
                items={[
                  { label: "Customer", value: b.customer?.full_name || b.sale.customer_name || "Walk-in" },
                  { label: "Phone", value: b.customer?.phone || b.sale.customer_phone || "—" },
                  { label: "Vehicle", value: b.sale.vehicle_registration || "—" },
                  { label: "Cashier", value: b.cashierName },
                ]}
              />
              <SaleStatusBadge status={b.sale.status} />
            </div>
            {justPaid && b.sale.status !== "voided" && (
              <div className={"flex flex-col gap-2 rounded-md px-3 py-3 text-sm " + (b.sale.status === "paid" ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn")}>
                <p>
                  <b>Payment recorded.</b>{" "}
                  {b.sale.status === "paid"
                    ? "This invoice is now PAID. Give the customer the paid invoice:"
                    : `Still ${money(b.sale.balance)} to pay. Give the customer the updated invoice:`}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" icon={<Printer className="size-3.5" />} onClick={() => void docs.printInvoice(b)}>Print {b.sale.status === "paid" ? "paid" : "updated"} invoice</Button>
                  <Button size="sm" icon={<FileDown className="size-3.5" />} onClick={() => void docs.saveInvoicePdf(b)}>PDF (WhatsApp / email)</Button>
                  <Button size="sm" icon={<ReceiptText className="size-3.5" />} onClick={() => void docs.printReceipt(b)}>Receipt</Button>
                </div>
              </div>
            )}
            {b.sale.status === "voided" && (
              <div className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">Voided {fmtDateTime(b.sale.voided_at)} — {b.sale.void_reason}</div>
            )}
            {b.sale.service_record_id && <Badge tone="info" className="self-start">Workshop invoice (service record)</Badge>}
            <table className="w-full text-sm">
              <thead className="border-b border-line text-[11px] tracking-wide text-muted uppercase">
                <tr><th className="py-2 text-left">Item</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Discount</th><th className="text-right">Total</th></tr>
              </thead>
              <tbody>
                {b.items.map((i) => (
                  <tr key={i.id} className="border-b border-line">
                    <td className="py-2">{i.description}<div className="text-xs text-muted">{[i.part_number, i.line_type !== "part" ? i.line_type.replace("_", " ") : ""].filter(Boolean).join(" · ")}</div></td>
                    <td className="tabular text-right">{qty(i.quantity)}</td>
                    <td className="tabular text-right">{money(i.unit_price, false)}</td>
                    <td className="tabular text-right">{num(i.line_discount) > 0 ? money(i.line_discount, false) : "—"}</td>
                    <td className="tabular text-right font-medium">{money(i.line_total, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid grid-cols-2 gap-6">
              <div>
                <h4 className="mb-2 text-xs font-semibold tracking-wide text-subtle uppercase">Payments</h4>
                {b.payments.length === 0 && !b.laterDiscounts?.length ? <p className="text-sm text-muted">No payments recorded.</p> : (
                  <ul className="flex flex-col gap-1.5 text-sm">
                    {b.payments.map((p) => (
                      <li key={p.id} className="flex justify-between gap-3">
                        <span>{PAY_METHOD_LABEL[p.method]}{p.payment_kind === "refund" && <Badge tone="bad" className="ml-2">Refund</Badge>}<span className="ml-2 text-xs text-muted">{fmtDateTime(p.created_at)}{p.reference ? ` · ${p.reference}` : ""}</span></span>
                        <span className={"tabular " + (num(p.amount) < 0 ? "text-bad" : "")}>{money(p.amount)}</span>
                      </li>
                    ))}
                    {(b.laterDiscounts ?? []).map((x) => (
                      <li key={x.id} className="flex justify-between gap-3">
                        <span>Discount<span className="ml-2 text-xs text-muted">{fmtDateTime(x.created_at)} · {x.reason}</span></span>
                        <span className="tabular">-{money(x.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <dl className="flex flex-col gap-1.5 text-sm">
                <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular">{money(b.sale.subtotal)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Discount</dt><dd className="tabular">-{money(b.sale.discount_total)}</dd></div>
                <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd className="tabular">{money(b.sale.total)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Paid</dt><dd className="tabular">{money(b.sale.paid_total)}</dd></div>
                {b.sale.status !== "voided" && <div className="flex justify-between font-semibold text-brand"><dt>Balance</dt><dd className="tabular">{money(b.sale.balance)}</dd></div>}
              </dl>
            </div>
            {b.sale.notes && <p className="text-sm text-muted">Notes: {b.sale.notes}</p>}
          </div>
        ) : null}
      </Modal>
      {b && (
        <>
          <RecordPaymentModal open={payOpen} sale={b.sale} onClose={() => setPayOpen(false)} onDone={() => { setPayOpen(false); setJustPaid(true); changed(); }} />
          <VoidSaleModal open={voidOpen} sale={b.sale} onClose={() => setVoidOpen(false)} onDone={() => { setVoidOpen(false); changed(); }} />
          <WhatsAppModal
            key={waOpen ? `wa-${b.sale.id}-${b.sale.paid_total}` : "wa-closed"}
            open={waOpen}
            title={`Send invoice ${b.sale.invoice_number} on WhatsApp`}
            subtitle={b.customer?.full_name || b.sale.customer_name || "Walk-in customer"}
            phone={invoicePhone(b)}
            text={invoiceMessage(b, business)}
            note="To send the invoice itself, press PDF, save it, and attach it in WhatsApp."
            onClose={() => setWaOpen(false)}
          />
        </>
      )}
    </>
  );
}

export function RecordPaymentModal({ open, sale, onClose, onDone }: { open: boolean; sale: Sale; onClose: () => void; onDone: () => void }) {
  const { session } = useRegister();
  const { can } = useAuth();
  const toast = useToast();
  const canDiscount = can("apply_discounts");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [amount, setAmount] = useState("");
  const [amountEdited, setAmountEdited] = useState(false);
  const [discount, setDiscount] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const key = useRef(newIdempotencyKey());

  const balance = num(sale.balance);
  const d = round2(num(discount));
  const toPay = round2(Math.max(0, balance - d));

  useEffect(() => {
    if (open) {
      key.current = newIdempotencyKey();
      setAmount(String(num(sale.balance)));
      setAmountEdited(false);
      setDiscount("");
      setReason("");
      setReference("");
      setMethod(session ? "cash" : "card");
    }
  }, [open, sale.balance, session]);

  const changeDiscount = (v: string) => {
    setDiscount(v);
    // The amount follows the discount until the cashier types their own amount.
    if (!amountEdited) setAmount(String(round2(Math.max(0, balance - round2(num(v))))));
  };

  const submit = useSubmit(async () => {
    const a = round2(num(amount));
    if (d < 0) throw new Error("The discount cannot be negative.");
    if (d > 0 && !canDiscount) throw new Error("You do not have permission to give discounts.");
    if (d > balance) throw new Error(`The discount is more than the balance (${money(balance)}).`);
    if (d > 0 && reason.trim().length < 3) throw new Error("Write why the discount was given (for example: regular customer).");
    if (a < 0) throw new Error("The amount cannot be negative.");
    if (a <= 0 && d <= 0) throw new Error("Amount must be more than zero.");
    if (round2(a + d) > balance) throw new Error(`Amount plus discount is more than the balance (${money(balance)}). The most you can take is ${money(toPay)}.`);
    if (a > 0 && method === "cash" && !session) throw new Error("Open the cash register to take cash.");
    if (d > 0) {
      const r = await supabase.rpc("pos_settle_sale", {
        p_sale_id: sale.id, p_discount: d, p_discount_reason: reason.trim(), p_method: a > 0 ? method : null, p_amount: a,
        p_reference: a > 0 ? reference.trim() || null : null, p_register_session_id: a > 0 ? session?.id ?? null : null, p_idempotency_key: key.current,
      });
      if (r.error && isSchemaMissing(r.error)) {
        throw new Error("Discounts when taking payment need POS database file 6, which has not been installed yet. Ask the administrator, or take the payment without a discount for now.");
      }
      throwIfError(r);
    } else {
      throwIfError(
        await supabase.rpc("pos_add_payment", {
          p_sale_id: sale.id, p_method: method, p_amount: a, p_reference: reference.trim() || null,
          p_register_session_id: session?.id ?? null, p_idempotency_key: key.current,
        }),
      );
    }
    const parts = [a > 0 ? `Payment of ${money(a)}` : "", d > 0 ? `discount of ${money(d)}` : ""].filter(Boolean).join(" and ");
    toast.success(`${parts[0]!.toUpperCase()}${parts.slice(1)} recorded on ${sale.invoice_number}`);
    onDone();
  });

  const a = round2(num(amount));
  const left = round2(balance - d - a);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Record payment"
      subtitle={`${sale.invoice_number} · balance ${money(sale.balance)}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="success" loading={submit.busy} onClick={() => void submit.run()}>{a <= 0 && d > 0 ? "Give discount" : "Record payment"}</Button></>}
    >
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit.run(); }}>
        {canDiscount && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Discount (optional)" hint="Taken off the balance"><MoneyInput value={discount} onChange={(e) => changeDiscount(e.target.value)} placeholder="0.00" /></Field>
            {d > 0 && <Field label="Reason" required><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. regular customer" /></Field>}
          </div>
        )}
        <Field label="Method">
          <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            <option value="cash" disabled={!session}>Cash{!session ? " (register closed)" : ""}</option>
            <option value="card">Card</option>
            <option value="bank_transfer">Bank transfer</option>
          </Select>
        </Field>
        <Field label="Amount received" required><MoneyInput value={amount} onChange={(e) => { setAmount(e.target.value); setAmountEdited(true); }} data-autofocus /></Field>
        {method !== "cash" && <Field label="Reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} /></Field>}
        {d > 0 && (
          <dl className="flex flex-col gap-1 rounded-lg border border-line bg-canvas p-3 text-sm" data-testid="settle-summary">
            <div className="flex justify-between"><dt className="text-muted">Balance</dt><dd className="tabular">{money(balance)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Discount</dt><dd className="tabular">-{money(d)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Received now</dt><dd className="tabular">-{money(a)}</dd></div>
            <div className={"flex justify-between border-t border-line pt-1 font-semibold " + (left < 0 ? "text-bad" : "")}>
              <dt>{left <= 0 ? (left < 0 ? "Too much" : "Paid in full") : "Still to pay"}</dt><dd className="tabular">{money(Math.abs(left))}</dd>
            </div>
          </dl>
        )}
        {submit.error && <p className="text-sm text-bad">{submit.error}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export function VoidSaleModal({ open, sale, onClose, onDone }: { open: boolean; sale: Sale; onClose: () => void; onDone: () => void }) {
  const { session } = useRegister();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const submit = useSubmit(async () => {
    if (reason.trim().length < 3) throw new Error("Enter the reason for voiding this sale.");
    throwIfError(await supabase.rpc("pos_void_sale", { p_sale_id: sale.id, p_reason: reason.trim(), p_register_session_id: session?.id ?? null }));
    toast.success(`${sale.invoice_number} voided. Stock and payments were reversed.`);
    setReason("");
    onDone();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={`Void ${sale.invoice_number}?`}
      footer={<><Button onClick={onClose}>Keep sale</Button><Button variant="danger" loading={submit.busy} icon={<Ban className="size-4" />} onClick={() => void submit.run()}>Void sale</Button></>}
    >
      <div className="flex flex-col gap-3 text-sm text-muted">
        <p>The sale stays in the records, marked as voided. Spare parts are returned to stock and every payment is reversed with a refund entry{num(sale.paid_total) > 0 ? ` (${money(sale.paid_total)})` : ""}.</p>
        {!session && <p className="rounded-md bg-warn-bg px-3 py-2 text-warn">If this sale has cash payments, open the register first so the cash refund can be recorded.</p>}
        <Field label="Reason" required><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} data-autofocus /></Field>
        {submit.error && <p className="text-bad">{submit.error}</p>}
      </div>
    </Modal>
  );
}
