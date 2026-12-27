import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import clsx from "clsx";
import {
  AlertTriangle, Banknote, Barcode, Camera, CheckCircle2, FileClock, FileDown, FileText, MessageCircle, Minus, PackageSearch, Plus, Printer, ReceiptText,
  ShoppingCart, Trash2, WifiOff, Wrench, X,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useSettings } from "@/context/SettingsContext";
import { useToast } from "@/context/ToastContext";
import { useDebounced } from "@/hooks/useAsync";
import { findPartByCode, loadSaleBundle, loadServiceRecord, partsByIds, profilesByIds, searchParts, vehiclesByIds, type SaleBundle } from "@/lib/api";
import { friendlyError } from "@/lib/errors";
import { money, num, qty, round2 } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/ids";
import { supabase } from "@/lib/supabase";
import type { Part, Profile, Quotation, QuotationItem, ServiceRecord, Vehicle } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/Button";
import { Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/Form";
import { Badge, Notice, Tabs } from "@/components/ui/Display";
import { Modal } from "@/components/ui/Modal";
import { CustomerPicker, VehicleSelect } from "@/components/ui/Pickers";
import { cartProblems, cartTotals, lineTotal, partLine, type CartLine, type LineType } from "./cart";
import { PaymentModal, type PaymentResult } from "./PaymentModal";
import { isPhone } from "@/lib/device";
import { CameraScanner, hasCamera } from "@/components/ui/CameraScanner";
import { addToQueue, findCachedPartByCode, isNetworkError, liveOrCached, refreshPartsCache, searchCachedParts, shortRef, type QueuedSale } from "@/lib/offline";
import { offlineReceiptHtml } from "@/print/documents";
import { usePrint } from "@/print/usePrint";
import { useSaleDocs } from "../sales/useSaleDocs";
import { WhatsAppModal } from "@/components/ui/WhatsAppModal";
import { invoiceMessage, invoicePhone } from "@/lib/messages";

interface WorkshopBill {
  record: ServiceRecord;
  parts: { part_name: string; part_number: string | null; quantity: number; unit_price: number }[];
  customer: Profile | null;
  vehicle: Vehicle | null;
}

export function PosPage() {
  const { can, session: authSession, profile } = useAuth();
  const { session: registerSession } = useRegister();
  const { print, branding } = usePrint();
  const { device, business } = useSettings();
  const [waOpen, setWaOpen] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const docs = useSaleDocs();

  // ------------------------------------------------------------ cart state
  const [lines, setLines] = useState<CartLine[]>([]);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [customerMode, setCustomerMode] = useState<"registered" | "walkin">("walkin");
  const [customer, setCustomer] = useState<Profile | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [walkName, setWalkName] = useState("");
  const [walkPhone, setWalkPhone] = useState("");
  const [walkReg, setWalkReg] = useState("");
  const [notes, setNotes] = useState("");
  const [quotationId, setQuotationId] = useState<string | null>(null);
  const [workshop, setWorkshop] = useState<WorkshopBill | null>(null);
  // Idempotency key lives until the sale succeeds or the cart is cleared, so retries never duplicate.
  const [saleKey, setSaleKey] = useState(newIdempotencyKey);

  // ------------------------------------------------------------ search
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 180);
  const [results, setResults] = useState<Part[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const [payOpen, setPayOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [lineModal, setLineModal] = useState<LineType | null>(null);
  const [linePrefill, setLinePrefill] = useState<LinePrefill | null>(null);
  /** Opens "Part not in stock" with the part name / price filled in. */
  const openOtherPart = useCallback((prefill: LinePrefill | null) => {
    setLinePrefill(prefill);
    setLineModal("custom");
    setTerm("");
    setResults([]);
  }, []);
  const [busy, setBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [done, setDone] = useState<{ bundle: SaleBundle; tendered: number; change: number } | null>(null);
  const [offlineDone, setOfflineDone] = useState<(QueuedSale & { tendered: number; change: number }) | null>(null);
  const [offlineSearch, setOfflineSearch] = useState(false);

  // Keep a copy of the parts list on this device so the POS can still search without internet.
  useEffect(() => {
    void refreshPartsCache().catch(() => { /* offline now: the saved copy is used */ });
  }, []);
  const submitting = useRef(false);

  const totals = useMemo(() => {
    if (workshop) {
      const r = workshop.record;
      const subtotal = round2(num(r.labour_cost) + workshop.parts.reduce((s, p) => s + num(p.quantity) * num(p.unit_price), 0) + num(r.additional_cost));
      return { subtotal, lineDiscounts: 0, discount: num(r.discount), total: num(r.total_cost) };
    }
    return cartTotals(lines, orderDiscount);
  }, [lines, orderDiscount, workshop]);

  const problems = useMemo(() => (workshop ? [] : cartProblems(lines, orderDiscount, (p) => can(p as never))), [lines, orderDiscount, workshop, can]);

  const resetSale = useCallback(() => {
    setLines([]);
    setOrderDiscount(0);
    setCustomer(null);
    setVehicle(null);
    setWalkName("");
    setWalkPhone("");
    setWalkReg("");
    setNotes("");
    setQuotationId(null);
    setWorkshop(null);
    setCustomerMode("walkin");
    setSaleKey(newIdempotencyKey());
    setPayError(null);
    setTimeout(() => searchRef.current?.focus(), 30);
  }, []);

  // ------------------------------------------------------------ load quotation / service record from URL
  useEffect(() => {
    const qid = params.get("quotation");
    const srid = params.get("serviceRecord");
    const cid = params.get("customer");
    if (!qid && !srid && !cid) return;
    let live = true;
    (async () => {
      try {
        if (srid) {
          const { record, parts } = await loadServiceRecord(srid);
          const [people, vehicles] = await Promise.all([profilesByIds([record.user_id]), vehiclesByIds([record.vehicle_id])]);
          if (!live) return;
          resetSale();
          setWorkshop({ record, parts, customer: people.get(record.user_id) ?? null, vehicle: vehicles.get(record.vehicle_id) ?? null });
          setCustomer(people.get(record.user_id) ?? null);
          setVehicle(vehicles.get(record.vehicle_id) ?? null);
          setCustomerMode("registered");
        } else if (qid) {
          const q = (await supabase.from("pos_quotations").select("*").eq("id", qid).single()).data as Quotation | null;
          const items = ((await supabase.from("pos_quotation_items").select("*").eq("quotation_id", qid).order("line_no")).data ?? []) as QuotationItem[];
          if (!q || !live) return;
          const partIds = items.map((i) => i.inventory_part_id).filter(Boolean) as string[];
          const parts = [...(await partsByIds(partIds)).values()];
          resetSale();
          setQuotationId(q.id);
          setLines(
            items.map((i) => {
              const part = parts.find((p) => p.id === i.inventory_part_id) ?? null;
              return {
                key: crypto.randomUUID(),
                line_type: i.line_type,
                part,
                description: i.description,
                part_number: i.part_number,
                quantity: num(i.quantity),
                unit_price: num(i.unit_price),
                line_discount: num(i.line_discount),
              };
            }),
          );
          const lineDisc = items.reduce((s, i) => s + num(i.line_discount), 0);
          setOrderDiscount(round2(num(q.discount_total) - lineDisc));
          if (q.customer_id) {
            const people = await profilesByIds([q.customer_id]);
            setCustomer(people.get(q.customer_id) ?? null);
            setCustomerMode("registered");
            if (q.vehicle_id) setVehicle((await vehiclesByIds([q.vehicle_id])).get(q.vehicle_id) ?? null);
          } else {
            setWalkName(q.customer_name ?? "");
            setWalkPhone(q.customer_phone ?? "");
            setWalkReg(q.vehicle_registration ?? "");
          }
          toast.info(`Loaded quotation ${q.quotation_number}. Check prices and stock before taking payment.`);
        } else if (cid) {
          const people = await profilesByIds([cid]);
          if (!live || !people.get(cid)) return;
          setCustomerMode("registered");
          setCustomer(people.get(cid)!);
          setVehicle(null);
        }
      } catch (err) {
        toast.error(friendlyError(err));
      } finally {
        setParams({}, { replace: true });
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // ------------------------------------------------------------ part search
  useEffect(() => {
    if (!debounced.trim()) {
      setResults([]);
      return;
    }
    let live = true;
    setSearching(true);
    liveOrCached(() => searchParts(debounced, 20), () => searchCachedParts(debounced, 20))
      .then((r) => live && (setResults(r.value), setActive(0), setOfflineSearch(r.offline)))
      .catch((e: Error) => live && toast.error(e.message))
      .finally(() => live && setSearching(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const addPart = useCallback(
    (part: Part) => {
      if (workshop) return;
      if (part.quantity_in_stock <= 0) {
        if (can("custom_lines")) {
          openOtherPart({ description: part.part_name, part_number: part.part_number, price: num(part.selling_price), note: `${part.part_name} shows 0 in stock. You can still bill it here at your own price. It is not deducted from inventory stock.` });
        } else {
          toast.error(`${part.part_name} is out of stock.`);
        }
        return;
      }
      setLines((prev) => {
        const existing = prev.find((l) => l.part?.id === part.id && l.line_type === "part");
        if (existing) {
          if (existing.quantity + 1 > part.quantity_in_stock) {
            toast.error(`Only ${part.quantity_in_stock} ${part.part_name} in stock.`);
            return prev;
          }
          return prev.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l));
        }
        return [...prev, partLine(part)];
      });
      setTerm("");
      setResults([]);
      searchRef.current?.focus();
    },
    [toast, workshop, can, openOtherPart],
  );

  const onSearchKey = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Escape") { setTerm(""); setResults([]); }
    else if (e.key === "Enter") {
      e.preventDefault();
      await applyCode(term.trim(), results[active] ?? null);
    }
  };

  /** A scanned or typed code: exact part-number match first, else the highlighted result, else "part not in stock". */
  const applyCode = async (code: string, fallback: Part | null) => {
    if (!code) return;
    try {
      const exact = (await liveOrCached(() => findPartByCode(code), () => findCachedPartByCode(code))).value;
      if (exact) return addPart(exact);
    } catch (err) {
      return toast.error((err as Error).message);
    }
    if (fallback) addPart(fallback);
    else if (can("custom_lines")) openOtherPart({ description: code, part_number: null, price: null, note: `"${code}" is not in the inventory. Add it with your own price. It is not deducted from inventory stock.` });
    else toast.error(`No part found for "${code}"`);
  };

  // ------------------------------------------------------------ keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (payOpen || lineModal || done || offlineDone || scanOpen) return;
      if (e.key === "F2") { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === "F4" && !workshop) { e.preventDefault(); setLineModal("service"); }
      if (e.key === "F6" && !workshop && can("custom_lines")) { e.preventDefault(); openOtherPart(null); }
      if (e.key === "F8") { e.preventDefault(); if (lines.length || workshop) resetSale(); }
      if (e.key === "F9") { e.preventDefault(); openPay(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const hasCustomer = customerMode === "registered" ? Boolean(customer) : Boolean(walkName.trim() && walkPhone.trim());
  const canPay = (workshop || lines.length > 0) && problems.length === 0 && totals.total >= 0;

  function openPay() {
    if (!canPay) {
      if (problems[0]) toast.error(problems[0]);
      return;
    }
    setPayError(null);
    setPayOpen(true);
  }

  // ------------------------------------------------------------ complete sale
  const complete = async (r: PaymentResult) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setPayError(null);
    let payload: Record<string, unknown> = {};
    const queueOffline = (pr: PaymentResult): QueuedSale => {
      const name = customerMode === "registered" && customer ? customer.full_name : walkName.trim() || null;
      const paid = round2(pr.payments.reduce((a, p) => a + num((p as { amount?: number }).amount), 0));
      const at = new Date();
      const stamp = at.toLocaleString("en-GB", { timeZone: "Asia/Colombo" });
      return {
        key: saleKey,
        // The invoice date will be the time it is sent, so the real sale time goes in the notes.
        payload: { ...payload, notes: [payload.notes, `Billed offline ${stamp} (${shortRef(saleKey)})`].filter(Boolean).join(" · ").slice(0, 500) },
        createdAt: at.toISOString(),
        cashierId: authSession!.user.id,
        cashierName: profile?.full_name ?? "",
        registerSessionId: registerSession?.id ?? null,
        customerName: name ?? null,
        vehicle: (customerMode === "registered" ? vehicle?.registration_number : walkReg.trim()) || null,
        lines: workshop
          ? [{ description: `Workshop service record ${workshop.record.service_date}`, part_number: null, quantity: 1, unit_price: totals.total, line_discount: 0 }]
          : lines.map((l) => ({ description: l.description, part_number: l.part_number, quantity: l.quantity, unit_price: l.unit_price, line_discount: l.line_discount })),
        orderDiscount: workshop ? 0 : orderDiscount,
        total: totals.total,
        paid,
        status: "waiting",
        tries: 0,
      };
    };
    try {
      payload = {
        idempotency_key: saleKey,
        register_session_id: registerSession?.id ?? null,
        notes: notes.trim() || null,
        payments: r.payments,
      };
      if (workshop) {
        payload.service_record_id = workshop.record.id;
      } else {
        payload.items = lines.map((l) => ({
          line_type: l.line_type,
          inventory_part_id: l.part?.id ?? null,
          description: l.description,
          part_number: l.part_number,
          quantity: l.quantity,
          unit_price: l.unit_price,
          line_discount: l.line_discount,
        }));
        payload.order_discount = orderDiscount;
        if (quotationId) payload.quotation_id = quotationId;
        if (customerMode === "registered" && customer) {
          payload.customer_id = customer.id;
          payload.vehicle_id = vehicle?.id ?? null;
        } else {
          payload.customer_name = walkName.trim() || null;
          payload.customer_phone = walkPhone.trim() || null;
          payload.vehicle_registration = walkReg.trim() || null;
        }
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) throw new TypeError("Failed to fetch");
      const { data, error } = await supabase.rpc("pos_create_sale", { payload });
      if (error) throw error;
      const result = data as { sale_id: string; invoice_number: string; duplicate: boolean };
      window.ck.app.log("info", `sale ${result.invoice_number} created${result.duplicate ? " (idempotent replay)" : ""}`);
      const bundle = await loadSaleBundle(result.sale_id);
      setPayOpen(false);
      setDone({ bundle, tendered: r.tendered, change: r.change });
      setSaleKey(newIdempotencyKey());
      if (device?.silentReceipt && device.receiptPrinter) {
        void docs.printReceipt(bundle, { tendered: r.tendered, change: r.change });
      }
    } catch (err) {
      if (isNetworkError(err) && authSession) {
        // No internet: keep the sale on this device and send it automatically later with the
        // same key, so the server creates it exactly once.
        try {
          const q = queueOffline(r);
          addToQueue(q);
          setPayOpen(false);
          setOfflineDone({ ...q, tendered: r.tendered, change: r.change });
          setSaleKey(newIdempotencyKey());
          window.ck.app.log("warn", `sale saved offline as ${shortRef(q.key)}`);
          return;
        } catch {
          /* storage full or unavailable: show the normal error */
        }
      }
      // The key is kept: retrying after a network error returns the same sale instead of duplicating it.
      setPayError(friendlyError(err));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const creditHint = workshop
    ? "Partial payment is allowed for registered customers."
    : "To leave a balance, select a registered customer or enter the walk-in name and phone number.";

  // ------------------------------------------------------------ render
  return (
    <div className="flex min-h-0 flex-col gap-3 p-3 md:h-full md:flex-row md:gap-4 md:p-4">
      {/* LEFT: search + cart */}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card p-3 shadow-xs md:flex-nowrap">
          <div className="relative w-full md:w-auto md:flex-1">
            <Barcode className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-subtle" />
            <input
              ref={searchRef}
              autoFocus={!isPhone()}
              disabled={Boolean(workshop)}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => void onSearchKey(e)}
              placeholder={workshop ? "Workshop invoice — items come from the service record" : "Scan barcode or search part name / part number…"}
              className="h-12 w-full rounded-lg border border-line bg-card-2 pr-20 pl-11 text-base text-ink placeholder:text-subtle focus:border-brand focus:bg-card focus:ring-2 focus:ring-brand/15 focus:outline-none disabled:opacity-60"
            />
            {hasCamera() && !workshop ? (
              <button
                type="button"
                onClick={() => setScanOpen(true)}
                className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1 rounded-md border border-line bg-card px-2 py-1.5 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
                title="Scan a barcode with the camera"
              >
                <Camera className="size-4" /><span className="hidden sm:inline">Camera</span>
              </button>
            ) : (
              <kbd className="absolute top-1/2 right-3 hidden -translate-y-1/2 rounded md:block border border-line bg-card px-1.5 font-mono text-[10px] text-subtle">F2</kbd>
            )}
            {(results.length > 0 || (term.trim() && debounced.trim() === term.trim() && !workshop)) && (
              <div className="absolute z-20 mt-1 max-h-[420px] w-full overflow-y-auto rounded-lg border border-line bg-card shadow-2xl">
                {searching && results.length === 0 && <div className="px-4 py-3 text-sm text-muted">Searching…</div>}
                {offlineSearch && <div className="border-b border-line bg-warn-bg px-4 py-1.5 text-xs text-warn">No internet: showing the parts list saved on this {isPhone() ? "phone" : "computer"}. Stock is checked again when the sale is sent.</div>}
                {!searching && results.length === 0 && !can("custom_lines") && <div className="px-4 py-3 text-sm text-muted">No part found for “{term.trim()}”.</div>}
                {results.map((p, i) => (
                  <button
                    key={p.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => addPart(p)}
                    className={clsx("flex w-full items-center gap-4 border-b border-line px-4 py-2.5 text-left last:border-0", i === active ? "bg-brand-50 dark:bg-brand/10" : "hover:bg-card-2")}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-ink">{p.part_name}</div>
                      <div className="text-xs text-muted">{[p.part_number, p.brand, p.category].filter(Boolean).join(" · ")}</div>
                    </div>
                    <Badge tone={p.quantity_in_stock <= 0 ? "bad" : p.quantity_in_stock <= p.minimum_stock_level ? "warn" : "ok"}>
                      {p.quantity_in_stock} {p.unit}
                    </Badge>
                    <div className="tabular w-28 text-right font-semibold">{money(p.selling_price)}</div>
                  </button>
                ))}
                {!searching && can("custom_lines") && (
                  <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => openOtherPart({ description: term.trim(), part_number: null, price: null, note: null })}
                    className="flex w-full items-center gap-3 border-t border-line bg-card-2 px-4 py-3 text-left text-sm hover:bg-brand-50 dark:hover:bg-brand/10"
                  >
                    <Plus className="size-4 shrink-0 text-brand" />
                    <span>
                      {results.length === 0 ? <>No part found. </> : null}
                      Add <b>“{term.trim()}”</b> as a part not in stock, with your own price
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
          <Button size="lg" className="flex-1 md:flex-none" icon={<Wrench className="size-4" />} onClick={() => setLineModal("service")} disabled={Boolean(workshop)} kbd="F4">Service</Button>
          {can("custom_lines") && (
            <Button size="lg" className="flex-1 md:flex-none" icon={<Plus className="size-4" />} onClick={() => openOtherPart(null)} disabled={Boolean(workshop)} kbd="F6">Part not in stock</Button>
          )}
        </div>

        <div className="flex min-h-[220px] flex-1 flex-col overflow-hidden rounded-xl border border-line bg-card shadow-xs md:min-h-0">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShoppingCart className="size-4 text-brand" />
              {workshop ? "Workshop invoice" : "Cart"}
              {!workshop && <span className="text-muted">({lines.length} {lines.length === 1 ? "line" : "lines"})</span>}
              {quotationId && <Badge tone="info">From quotation</Badge>}
            </div>
            {(lines.length > 0 || workshop) && (
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={resetSale} kbd="F8">Clear</Button>
            )}
          </div>

          {workshop ? (
            <div className="flex-1 overflow-y-auto">
              <div className="border-b border-line bg-info-bg px-4 py-2.5 text-sm text-info">
                Billing service record from {workshop.record.service_date}. Parts were already deducted from stock when the service record was created, so they are not deducted again.
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {num(workshop.record.labour_cost) > 0 && <WsRow label={`Labour — ${workshop.record.services_performed}`} q={1} p={workshop.record.labour_cost} />}
                  {workshop.parts.map((p, i) => <WsRow key={i} label={p.part_name} sub={p.part_number} q={p.quantity} p={p.unit_price} />)}
                  {num(workshop.record.additional_cost) > 0 && <WsRow label="Additional charges" q={1} p={workshop.record.additional_cost} />}
                </tbody>
              </table>
            </div>
          ) : lines.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-muted">
              <PackageSearch className="size-12 text-subtle" />
              <div className="text-sm font-medium text-ink">Scan a barcode or search for a spare part</div>
              <div className="hidden text-xs md:block">F2 search · F4 service charge · F9 payment</div>
            </div>
          ) : (
            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[780px] text-sm md:min-w-0">
                <thead className="sticky top-0 bg-card-2 text-[11px] tracking-wide text-muted uppercase">
                  <tr>
                    <th className="px-4 py-2 text-left">Item</th>
                    <th className="w-36 px-2 py-2 text-center">Qty</th>
                    <th className="w-36 px-2 py-2 text-right">Unit price</th>
                    <th className="w-32 px-2 py-2 text-right">Discount</th>
                    <th className="w-32 px-2 py-2 text-right">Total</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <CartRow
                      key={l.key}
                      line={l}
                      canPrice={can("change_prices") || l.line_type !== "part"}
                      canDiscount={can("apply_discounts")}
                      onChange={(patch) => setLines((prev) => prev.map((x) => (x.key === l.key ? { ...x, ...patch } : x)))}
                      onRemove={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {problems.length > 0 && (
            <div className="border-t border-line bg-warn-bg px-4 py-2 text-xs text-warn">
              <AlertTriangle className="mr-1.5 inline size-3.5" />
              {problems[0]}{problems.length > 1 && ` (+${problems.length - 1} more)`}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: customer + totals */}
      <div className="flex w-full shrink-0 flex-col gap-3 md:w-[380px] xl:w-[420px]">
        <div className="rounded-xl border border-line bg-card p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-semibold">Customer & vehicle</span>
            {!workshop && (
              <Tabs value={customerMode} onChange={(v) => { setCustomerMode(v); setCustomer(null); setVehicle(null); }} tabs={[{ key: "walkin", label: "Walk-in" }, { key: "registered", label: "Registered" }]} />
            )}
          </div>
          {customerMode === "registered" ? (
            <div className="flex flex-col gap-2.5">
              {workshop ? (
                <div className="rounded-md bg-card-2 px-3 py-2 text-sm">
                  <b>{workshop.customer?.full_name}</b> <span className="text-muted">{workshop.customer?.phone}</span>
                  <div className="text-xs text-muted">{workshop.vehicle?.registration_number} {workshop.vehicle?.brand} {workshop.vehicle?.model}</div>
                </div>
              ) : (
                <>
                  <CustomerPicker value={customer} onChange={(c) => { setCustomer(c); setVehicle(null); }} />
                  <VehicleSelect customerId={customer?.id ?? null} value={vehicle} onChange={setVehicle} />
                  <p className="text-xs text-subtle">New customer accounts are created on the website admin. <button className="underline" onClick={() => setCustomerMode("walkin")}>Use walk-in</button></p>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <Input placeholder="Name (optional)" value={walkName} onChange={(e) => setWalkName(e.target.value)} maxLength={120} />
              <Input placeholder="Phone (optional)" value={walkPhone} onChange={(e) => setWalkPhone(e.target.value)} maxLength={20} />
              <Input className="col-span-2 uppercase" placeholder="Vehicle reg. no. (optional), e.g. WP CAB-1234" value={walkReg} onChange={(e) => setWalkReg(e.target.value.toUpperCase())} maxLength={20} />
            </div>
          )}
          <Textarea className="mt-2.5" rows={2} placeholder="Invoice notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </div>

        <div className="flex flex-1 flex-col rounded-xl border border-line bg-card p-4 shadow-xs">
          <dl className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular">{money(totals.subtotal)}</dd></div>
            {totals.lineDiscounts > 0 && <div className="flex justify-between"><dt className="text-muted">Line discounts</dt><dd className="tabular">-{money(totals.lineDiscounts)}</dd></div>}
            {workshop ? (
              totals.discount > 0 && <div className="flex justify-between"><dt className="text-muted">Discount (service record)</dt><dd className="tabular">-{money(totals.discount)}</dd></div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Invoice discount</dt>
                <dd className="w-36">
                  <MoneyInput
                    value={orderDiscount || ""}
                    placeholder="0.00"
                    disabled={!can("apply_discounts")}
                    title={can("apply_discounts") ? undefined : "Needs the Apply discounts permission"}
                    onChange={(e) => setOrderDiscount(Math.max(0, num(e.target.value)))}
                    className="h-8"
                  />
                </dd>
              </div>
            )}
          </dl>
          <div className="mt-4 rounded-xl bg-side px-5 py-4 text-white">
            <div className="text-xs tracking-[0.14em] text-white/50 uppercase">Total payable</div>
            <div className="tabular mt-1 text-4xl font-bold tracking-tight">{money(totals.total)}</div>
          </div>
          {!registerSession && (
            <Notice tone="warn">
              Register is closed — only card / bank / credit sales are possible. <Link className="font-semibold underline" to="/register">Open register</Link>
            </Notice>
          )}
          <div className="flex-1" />
          <Button variant="primary" size="xl" className="mt-3 w-full" icon={<Banknote className="size-5" />} disabled={!canPay} onClick={openPay} kbd="F9">
            Take payment
          </Button>
          {!hasCustomer && !workshop && <p className="mt-2 text-center text-xs text-subtle">To give an unpaid invoice, enter the customer's name and phone (or choose a registered customer).</p>}
        </div>
      </div>

      <PaymentModal
        open={payOpen}
        total={totals.total}
        registerOpen={Boolean(registerSession)}
        allowCredit={hasCustomer || Boolean(workshop)}
        creditHint={creditHint}
        walkIn={workshop ? null : { name: walkName, phone: walkPhone, setName: setWalkName, setPhone: setWalkPhone, isWalkIn: customerMode === "walkin", useWalkIn: () => setCustomerMode("walkin") }}
        busy={busy}
        error={payError}
        onClose={() => setPayOpen(false)}
        onConfirm={(r) => void complete(r)}
      />

      <CameraScanner
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onCode={(code) => { setScanOpen(false); setTerm(""); void applyCode(code, null); }}
      />

      <AddLineModal
        type={lineModal}
        prefill={linePrefill}
        onClose={() => { setLineModal(null); setLinePrefill(null); }}
        onAdd={(l) => {
          setLines((prev) => [...prev, l]);
          setLineModal(null);
          setLinePrefill(null);
          searchRef.current?.focus();
        }}
      />

      <Modal
        open={Boolean(done)}
        onClose={() => { setDone(null); resetSale(); }}
        title={done && num(done.bundle.sale.balance) > 0 ? (num(done.bundle.sale.paid_total) > 0 ? "Invoice saved: part paid" : "Invoice saved: UNPAID") : "Sale completed"}
        size="md"
        footer={<Button variant="primary" size="lg" autoFocus onClick={() => { setDone(null); resetSale(); }} kbd="Enter">New sale</Button>}
      >
        {done && (
          <div className="flex flex-col items-center gap-4 text-center">
            {num(done.bundle.sale.balance) > 0 ? <FileClock className="size-14 text-warn" /> : <CheckCircle2 className="size-14 text-ok" />}
            <div>
              <div className="text-sm text-muted">Invoice</div>
              <div className="text-2xl font-bold tracking-tight" data-selectable>{done.bundle.sale.invoice_number}</div>
            </div>
            <div className="grid w-full grid-cols-3 gap-3 text-sm">
              <Stat label="Total" value={money(done.bundle.sale.total)} />
              <Stat label="Paid" value={money(done.bundle.sale.paid_total)} />
              {done.change > 0 ? <Stat label="Change" value={money(done.change)} strong /> : <Stat label="Balance" value={money(done.bundle.sale.balance)} strong={num(done.bundle.sale.balance) > 0} />}
            </div>
            {num(done.bundle.sale.balance) > 0 && (
              <p className="rounded-md bg-warn-bg px-3 py-2 text-left text-sm text-warn">
                Give this invoice to the customer. It is printed as <b>{num(done.bundle.sale.paid_total) > 0 ? "PARTIALLY PAID" : "UNPAID"}</b> with the amount due. When they pay, open it from <b>Sales</b> (or <b>Payments → Outstanding invoices</b>), press <b>Record payment</b>, then print the PAID invoice.
              </p>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <Button icon={<ReceiptText className="size-4" />} onClick={() => void docs.printReceipt(done.bundle, { tendered: done.tendered, change: done.change })}>Print receipt</Button>
              <Button icon={<Printer className="size-4" />} onClick={() => void docs.printInvoice(done.bundle)}>A4 invoice</Button>
              <Button icon={<FileDown className="size-4" />} onClick={() => void docs.saveInvoicePdf(done.bundle)}>Save PDF</Button>
              <Button icon={<MessageCircle className="size-4" />} onClick={() => setWaOpen(true)}>WhatsApp</Button>
              <Button variant="ghost" icon={<FileText className="size-4" />} onClick={() => { const id = done.bundle.sale.id; setDone(null); resetSale(); navigate(`/sales?open=${id}`); }}>Open in history</Button>
            </div>
          </div>
        )}
      </Modal>

      {done && (
        <WhatsAppModal
          key={waOpen ? `wa-${done.bundle.sale.id}` : "wa-closed"}
          open={waOpen}
          title={`Send invoice ${done.bundle.sale.invoice_number} on WhatsApp`}
          subtitle={done.bundle.customer?.full_name || done.bundle.sale.customer_name || "Walk-in customer"}
          phone={invoicePhone(done.bundle)}
          text={invoiceMessage(done.bundle, business)}
          note="To send the invoice itself, press Save PDF and attach the file in WhatsApp."
          onClose={() => setWaOpen(false)}
        />
      )}

      <OfflineDoneModal
        sale={offlineDone}
        onClose={() => { setOfflineDone(null); resetSale(); }}
        onPrint={() => {
          if (!offlineDone) return;
          void print(offlineReceiptHtml({
            ref: shortRef(offlineDone.key),
            createdAt: offlineDone.createdAt,
            cashierName: offlineDone.cashierName,
            customerName: offlineDone.customerName,
            vehicle: offlineDone.vehicle,
            lines: offlineDone.lines,
            orderDiscount: offlineDone.orderDiscount,
            total: offlineDone.total,
            paid: offlineDone.paid,
          }, branding), "receipt");
        }}
      />
    </div>
  );
}

function OfflineDoneModal({ sale, onClose, onPrint }: { sale: (QueuedSale & { tendered: number; change: number }) | null; onClose: () => void; onPrint: () => void }) {
  return (
    <Modal
      open={Boolean(sale)}
      onClose={onClose}
      title="Saved without internet"
      size="md"
      footer={<Button variant="primary" size="lg" autoFocus onClick={onClose} kbd="Enter">New sale</Button>}
    >
      {sale && (
        <div className="flex flex-col items-center gap-4 text-center">
          <WifiOff className="size-14 text-warn" />
          <div>
            <div className="text-sm text-muted">Reference</div>
            <div className="text-2xl font-bold tracking-tight" data-selectable>{shortRef(sale.key)}</div>
          </div>
          <div className="grid w-full grid-cols-3 gap-3 text-sm">
            <Stat label="Total" value={money(sale.total)} />
            <Stat label="Paid" value={money(sale.paid)} />
            {sale.change > 0 ? <Stat label="Change" value={money(sale.change)} strong /> : <Stat label="Balance" value={money(sale.total - sale.paid)} strong={sale.total - sale.paid > 0} />}
          </div>
          <p className="rounded-md bg-warn-bg px-3 py-2 text-left text-sm text-warn">
            The internet is not working, so this sale is <b>kept on this device</b>. It is sent by itself as soon as the internet is back, and the
            invoice number is given then (see <b>Offline sales</b> at the top). You can print a <b>temporary receipt</b> for the customer now.
            Keep this app open or open it again later, signed in as <b>{sale.cashierName || "you"}</b>.
          </p>
          <Button icon={<ReceiptText className="size-4" />} onClick={onPrint}>Print temporary receipt</Button>
        </div>
      )}
    </Modal>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg bg-card-2 px-3 py-2">
      <div className="text-xs text-muted">{label}</div>
      <div className={clsx("tabular font-semibold", strong && "text-lg text-brand")}>{value}</div>
    </div>
  );
}

function WsRow({ label, sub, q, p }: { label: string; sub?: string | null; q: number; p: number }) {
  return (
    <tr className="border-b border-line">
      <td className="px-4 py-2.5">
        <div className="font-medium">{label}</div>
        {sub && <div className="text-xs text-muted">{sub}</div>}
      </td>
      <td className="tabular px-2 text-center">{qty(q)}</td>
      <td className="tabular px-2 text-right">{money(p)}</td>
      <td className="tabular px-4 text-right font-semibold">{money(num(q) * num(p))}</td>
    </tr>
  );
}

function CartRow({ line, canPrice, canDiscount, onChange, onRemove }: {
  line: CartLine; canPrice: boolean; canDiscount: boolean; onChange: (p: Partial<CartLine>) => void; onRemove: () => void;
}) {
  const max = line.part ? line.part.quantity_in_stock : 9999;
  const step = line.line_type === "part" ? 1 : 0.5;
  return (
    <tr className="border-b border-line">
      <td className="px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="font-medium text-ink">{line.description}</span>
          {line.line_type !== "part" && <Badge tone={line.line_type === "custom" ? "warn" : "info"}>{line.line_type === "custom" ? "not in stock" : line.line_type}</Badge>}
        </div>
        <div className="text-xs text-muted">
          {line.part_number}
          {line.part && <span className="ml-2">· {line.part.quantity_in_stock} in stock</span>}
        </div>
      </td>
      <td className="px-2">
        <div className="flex items-center justify-center gap-1">
          <IconButton label="Decrease" onClick={() => onChange({ quantity: Math.max(step, round2(line.quantity - step)) })}><Minus className="size-3.5" /></IconButton>
          <input
            type="number"
            min={step}
            max={max}
            step={step}
            value={line.quantity}
            onChange={(e) => onChange({ quantity: Math.max(0, num(e.target.value)) })}
            className="tabular h-8 w-16 rounded-md border border-line bg-card text-center text-sm focus:border-brand focus:outline-none"
            aria-label="Quantity"
          />
          <IconButton label="Increase" disabled={line.quantity + step > max} onClick={() => onChange({ quantity: round2(line.quantity + step) })}><Plus className="size-3.5" /></IconButton>
        </div>
      </td>
      <td className="px-2 text-right">
        {canPrice ? (
          <input
            type="number"
            min={0}
            step="0.01"
            value={line.unit_price}
            onChange={(e) => onChange({ unit_price: Math.max(0, num(e.target.value)) })}
            className="tabular h-8 w-28 rounded-md border border-line bg-card px-2 text-right text-sm focus:border-brand focus:outline-none"
            aria-label="Unit price"
          />
        ) : (
          <span className="tabular">{money(line.unit_price, false)}</span>
        )}
      </td>
      <td className="px-2 text-right">
        {canDiscount ? (
          <input
            type="number"
            min={0}
            step="0.01"
            value={line.line_discount || ""}
            placeholder="0.00"
            onChange={(e) => onChange({ line_discount: Math.max(0, num(e.target.value)) })}
            className="tabular h-8 w-24 rounded-md border border-line bg-card px-2 text-right text-sm focus:border-brand focus:outline-none"
            aria-label="Line discount"
          />
        ) : (
          <span className="text-subtle">—</span>
        )}
      </td>
      <td className="tabular px-2 text-right font-semibold">{money(lineTotal(line), false)}</td>
      <td className="pr-3">
        <IconButton label="Remove line" onClick={onRemove} className="hover:text-bad"><X className="size-4" /></IconButton>
      </td>
    </tr>
  );
}

export interface LinePrefill {
  description: string;
  part_number: string | null;
  price: number | null;
  note: string | null;
}

function AddLineModal({ type, prefill, onClose, onAdd }: { type: LineType | null; prefill: LinePrefill | null; onClose: () => void; onAdd: (l: CartLine) => void }) {
  const [kind, setKind] = useState<LineType>("service");
  const [description, setDescription] = useState("");
  const [partNo, setPartNo] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isPart = type === "custom";

  useEffect(() => {
    if (type) {
      setKind(type === "custom" ? "custom" : "service");
      setDescription(prefill?.description ?? "");
      setPartNo(prefill?.part_number ?? "");
      setQuantity("1");
      setPrice(prefill?.price != null ? String(prefill.price) : "");
      setError(null);
    }
  }, [type, prefill]);

  const submit = () => {
    const q = num(quantity);
    const p = num(price);
    if (!description.trim()) return setError(isPart ? "Enter the part or item name." : "Enter a description.");
    if (q <= 0) return setError("Quantity must be more than zero.");
    if (price === "" || p < 0) return setError("Enter a valid price.");
    onAdd({
      key: crypto.randomUUID(), line_type: kind, part: null, description: description.trim(),
      part_number: isPart ? partNo.trim() || null : null, quantity: q, unit_price: round2(p), line_discount: 0,
    });
  };

  return (
    <Modal
      open={Boolean(type)}
      onClose={onClose}
      size="sm"
      title={isPart ? "Part or item not in stock" : "Add service / labour charge"}
      subtitle={isPart ? "Bill any part or item with your own price" : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit}>Add to cart</Button></>}
    >
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {isPart && (
          <Notice>{prefill?.note || "Use this for a part you bought from outside or that is not in the inventory list. It is printed on the invoice like any other part, but it is not deducted from inventory stock."}</Notice>
        )}
        {!isPart && (
          <Field label="Type">
            <Select value={kind} onChange={(e) => setKind(e.target.value as LineType)}>
              <option value="service">Service charge</option>
              <option value="labour">Labour</option>
            </Select>
          </Field>
        )}
        <Field label={isPart ? "Part / item name" : "Description"} required>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={isPart ? "e.g. Brake pads (front) – Vitz" : "e.g. Full service labour"} maxLength={200} data-autofocus={!prefill?.description || undefined} />
        </Field>
        {isPart && (
          <Field label="Part number (optional)"><Input value={partNo} onChange={(e) => setPartNo(e.target.value)} maxLength={80} /></Field>
        )}
        <div className="grid grid-cols-2 gap-3 keep-cols">
          <Field label="Quantity"><Input type="number" inputMode="decimal" min="0.5" step="0.5" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          <Field label="Unit price (Rs.)" required><MoneyInput value={price} onChange={(e) => setPrice(e.target.value)} data-autofocus={prefill?.description ? true : undefined} /></Field>
        </div>
        {price !== "" && num(quantity) > 0 && <p className="text-right text-sm text-muted">Line total: <b className="text-ink">{money(round2(num(quantity) * num(price)))}</b></p>}
        {error && <p className="text-sm text-bad">{error}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
