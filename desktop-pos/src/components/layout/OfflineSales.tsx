import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, CloudUpload, RefreshCw, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { fmtDateTime, money } from "@/lib/format";
import { QUEUE_EVENT, loadQueue, markForRetry, removeFromQueue, shortRef, syncQueue, type QueuedSale } from "@/lib/offline";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Display";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";

const RETRY_MS = 30_000;

function useQueue() {
  const [list, setList] = useState<QueuedSale[]>(loadQueue);
  useEffect(() => {
    const update = () => setList(loadQueue());
    window.addEventListener(QUEUE_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(QUEUE_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return list;
}

/** Top-bar button for sales saved without internet. Also sends them automatically. */
export function OfflineSalesIndicator() {
  const { session } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const list = useQueue();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<QueuedSale | null>(null);
  const userId = session?.user.id;

  const send = useCallback(
    async (quiet: boolean, onlyKey?: string) => {
      if (!userId || !loadQueue().some((q) => !q.invoiceNumber && q.cashierId === userId)) return;
      setBusy(true);
      try {
        const r = await syncQueue(userId, onlyKey);
        if (r.sent.length) toast.success(`${r.sent.length} offline sale${r.sent.length === 1 ? "" : "s"} sent: ${r.sent.map((s) => s.invoiceNumber).join(", ")}`);
        if (r.failed.length) toast.error(`${r.failed.length} offline sale${r.failed.length === 1 ? " was" : "s were"} not accepted. Open “Offline sales” to see why.`);
        if (!quiet && r.offline) toast.info("Still no internet. The sales stay on this device and are sent later.");
      } finally {
        setBusy(false);
      }
    },
    [userId, toast],
  );

  useEffect(() => {
    void send(true);
    const onOnline = () => void send(true);
    window.addEventListener("online", onOnline);
    const timer = setInterval(() => void send(true), RETRY_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      clearInterval(timer);
    };
  }, [send]);

  const waiting = list.filter((q) => !q.invoiceNumber);
  const failed = waiting.filter((q) => q.status === "failed");
  if (!list.length) return null;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={
          "flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold md:px-3 " +
          (failed.length ? "bg-bad-bg text-bad" : waiting.length ? "bg-warn-bg text-warn" : "bg-ok-bg text-ok")
        }
        title="Sales saved without internet"
        aria-label={`Offline sales: ${failed.length ? `${failed.length} not accepted` : waiting.length ? `${waiting.length} waiting` : "all sent"}`}
      >
        {failed.length ? <AlertTriangle className="size-4" /> : waiting.length ? <CloudUpload className="size-4" /> : <CheckCircle2 className="size-4" />}
        <span className="hidden sm:inline">{waiting.length ? `Offline sales: ${waiting.length}` : "Offline sales sent"}</span>
        <span className="sm:hidden">{waiting.length || "✓"}</span>
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Offline sales"
        subtitle="Sales saved on this device while there was no internet"
        size="lg"
        footer={
          <>
            <span className="mr-auto text-xs text-muted">Sent automatically every 30 seconds while the internet works.</span>
            <Button onClick={() => setOpen(false)}>Close</Button>
            <Button variant="primary" icon={<RefreshCw className="size-4" />} loading={busy} disabled={!waiting.some((q) => q.status === "waiting" && q.cashierId === userId)} onClick={() => void send(false)}>Send now</Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          {list
            .slice()
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map((q) => (
              <div key={q.key} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="font-mono">{shortRef(q.key)}</b>
                  <span className="text-muted">{fmtDateTime(q.createdAt)}</span>
                  {q.invoiceNumber ? <Badge tone="ok">Sent: {q.invoiceNumber}</Badge> : q.status === "failed" ? <Badge tone="bad">Not accepted</Badge> : <Badge tone="warn">Waiting for internet</Badge>}
                  <span className="ml-auto font-semibold">{money(q.total)}</span>
                </div>
                <div className="mt-1 text-xs text-muted">
                  {q.customerName || "Walk-in"}{q.vehicle ? ` · ${q.vehicle}` : ""} · {q.lines.length} line{q.lines.length === 1 ? "" : "s"} · paid {money(q.paid)} · by {q.cashierName || "—"}
                </div>
                {!q.invoiceNumber && q.cashierId !== userId && (
                  <div className="mt-2 rounded-md bg-info-bg px-2 py-1.5 text-xs text-info">This sale is sent when <b>{q.cashierName || "the person who made it"}</b> signs in on this device, so the invoice shows the right cashier.</div>
                )}
                {q.status === "failed" && !q.invoiceNumber && (
                  <div className="mt-2 flex flex-col gap-2 rounded-md bg-bad-bg px-2 py-2 text-xs text-bad">
                    <span><b>Reason:</b> {q.error}</span>
                    <span className="text-ink">
                      Fix the problem (for example <b>Inventory → Adjust stock</b> if the stock was wrong, or open the cash register), then press <b>Try again</b>.
                      If the sale cannot be fixed, remove it and bill it again in the POS. Money already taken is not recorded until the sale is accepted.
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" icon={<RefreshCw className="size-3.5" />} disabled={q.cashierId !== userId || busy} onClick={() => { markForRetry(q.key); void send(false, q.key); }}>Try again</Button>
                      <Button size="sm" variant="ghost" onClick={() => { setOpen(false); navigate("/inventory"); }}>Open inventory</Button>
                      <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setRemoving(q)}>Remove</Button>
                    </div>
                  </div>
                )}
                {q.invoiceNumber && q.saleId && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" onClick={() => { setOpen(false); navigate(`/sales?open=${q.saleId}`); }}>Open invoice</Button>
                    <Button size="sm" variant="ghost" onClick={() => removeFromQueue(q.key)}>Hide</Button>
                  </div>
                )}
              </div>
            ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        title="Remove this offline sale?"
        danger
        confirmLabel="Remove sale"
        message={
          removing
            ? `${shortRef(removing.key)} (${money(removing.total)}) was never accepted by the server, so no invoice, payment or stock change exists for it. Removing it deletes it from this device only. Bill it again in the POS if the customer took the items.`
            : ""
        }
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) {
            window.ck.app.log("warn", `offline sale ${shortRef(removing.key)} removed by user (${removing.error ?? ""})`);
            removeFromQueue(removing.key);
          }
          setRemoving(null);
        }}
      />
    </>
  );
}
