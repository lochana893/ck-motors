import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { todayLK } from "@/lib/format";
import { BOOKINGS_CHANGED } from "@/app/useBookingAlerts";

export interface AppNotification {
  key: string;
  tone: "warn" | "bad" | "info" | "ok";
  title: string;
  detail: string;
  path: string;
}

// A dismissed notification stays hidden until its text changes (e.g. "1 job card" becomes
// "2 job cards"), so new work always shows again. Remembered on this computer, per user.
const signature = (n: AppNotification) => `${n.key}|${n.title}`;
const storageKey = (userId: string) => `ck.dismissedNotifications.${userId}`;

function readDismissed(userId: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, 100) : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(userId: string, set: Set<string>) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify([...set]));
  } catch {
    // Storage unavailable: dismissals last until the app is closed.
  }
}

/** Derived from live data (no extra tables): one entry per condition, so no duplicates. */
export function useNotifications(): { items: AppNotification[]; refresh: () => void; dismiss: (n: AppNotification) => void; dismissAll: () => void } {
  const { session, can, posReady } = useAuth();
  const { session: reg } = useRegister();
  const [all, setAll] = useState<AppNotification[]>([]);
  const userId = session?.user.id ?? "";
  const [dismissed, setDismissed] = useState<Set<string>>(() => (userId ? readDismissed(userId) : new Set()));
  useEffect(() => { setDismissed(userId ? readDismissed(userId) : new Set()); }, [userId]);

  const refresh = useCallback(async () => {
    if (!session) return;
    const next: AppNotification[] = [];
    try {
      if (can("manage_inventory") || can("adjust_stock") || can("manage_purchases")) {
        const { data } = await supabase.from("inventory_parts").select("id, quantity_in_stock, minimum_stock_level").eq("is_active", true).limit(5000);
        const low = (data ?? []).filter((p: { quantity_in_stock: number; minimum_stock_level: number }) => p.quantity_in_stock <= p.minimum_stock_level);
        if (low.length) next.push({ key: "low", tone: "warn", title: `${low.length} spare part${low.length > 1 ? "s" : ""} low on stock`, detail: "At or below minimum stock level", path: "/inventory?filter=low" });
      }
      if (can("manage_workshop")) {
        const { data } = await supabase.from("job_cards").select("status").in("status", ["draft", "booked", "ready"]);
        const rows = (data ?? []) as { status: string }[];
        const pending = rows.filter((r) => r.status !== "ready").length;
        const ready = rows.filter((r) => r.status === "ready").length;
        if (pending) next.push({ key: "pending-jobs", tone: "info", title: `${pending} job card${pending > 1 ? "s" : ""} waiting to start`, detail: "Draft or booked", path: "/workshop?status=pending" });
        if (ready) next.push({ key: "ready-jobs", tone: "ok", title: `${ready} vehicle${ready > 1 ? "s" : ""} ready for delivery`, detail: "Completed jobs awaiting collection", path: "/workshop?status=ready" });
        const pb = await supabase.from("bookings").select("id", { count: "exact", head: true }).eq("status", "pending");
        if (!pb.error && pb.count) next.push({ key: "pending-bookings", tone: "warn", title: `${pb.count} booking${pb.count > 1 ? "s" : ""} waiting for confirmation`, detail: "From the website — confirm or reschedule", path: "/bookings?filter=pending" });
        const tb = await supabase.from("bookings").select("id", { count: "exact", head: true }).eq("booking_date", todayLK()).in("status", ["pending", "confirmed"]);
        if (!tb.error && tb.count) next.push({ key: "today-bookings", tone: "info", title: `${tb.count} booked vehicle${tb.count > 1 ? "s" : ""} expected today`, detail: "Open a job card when each vehicle arrives", path: "/bookings?filter=today" });
      }
      if (posReady && (can("record_payments") || can("view_financials"))) {
        const { count } = await supabase.from("pos_sales").select("id", { count: "exact", head: true }).in("status", ["partial", "unpaid"]);
        if (count) next.push({ key: "unpaid", tone: "bad", title: `${count} unpaid invoice${count > 1 ? "s" : ""}`, detail: "Outstanding customer balances", path: "/payments" });
      }
      if (reg && Date.now() - new Date(reg.opened_at).getTime() > 16 * 3600_000) {
        next.push({ key: "register", tone: "bad", title: "Cash register not closed", detail: "Opened more than 16 hours ago — close it and print the Z report", path: "/register" });
      }
    } catch (err) {
      window.ck.app.log("warn", `notifications: ${(err as Error).message}`);
    }
    setAll(next);
  }, [session, can, posReady, reg]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 60_000);
    const onBooking = () => void refresh();
    window.addEventListener(BOOKINGS_CHANGED, onBooking);
    return () => { clearInterval(t); window.removeEventListener(BOOKINGS_CHANGED, onBooking); };
  }, [refresh]);

  // Forget dismissals for conditions that no longer exist, so the list cannot grow forever.
  useEffect(() => {
    if (!userId || all.length === 0) return;
    const live = new Set(all.map(signature));
    const kept = new Set([...dismissed].filter((s) => live.has(s)));
    if (kept.size !== dismissed.size) {
      setDismissed(kept);
      writeDismissed(userId, kept);
    }
  }, [all, dismissed, userId]);

  const update = useCallback((add: AppNotification[]) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      for (const n of add) next.add(signature(n));
      if (userId) writeDismissed(userId, next);
      return next;
    });
  }, [userId]);

  const items = useMemo(() => all.filter((n) => !dismissed.has(signature(n))), [all, dismissed]);
  const dismiss = useCallback((n: AppNotification) => update([n]), [update]);
  const dismissAll = useCallback(() => update(all), [update, all]);

  return { items, refresh, dismiss, dismissAll };
}
