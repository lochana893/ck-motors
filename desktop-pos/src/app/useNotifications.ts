import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";

export interface AppNotification {
  key: string;
  tone: "warn" | "bad" | "info" | "ok";
  title: string;
  detail: string;
  path: string;
}

/** Derived from live data (no extra tables): one entry per condition, so no duplicates. */
export function useNotifications(): { items: AppNotification[]; refresh: () => void } {
  const { session, can, posReady } = useAuth();
  const { session: reg } = useRegister();
  const [items, setItems] = useState<AppNotification[]>([]);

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
        const since = new Date(Date.now() - 24 * 3600_000).toISOString();
        const b = await supabase.from("bookings").select("id", { count: "exact", head: true }).gte("created_at", since);
        if (!b.error && b.count) next.push({ key: "bookings", tone: "info", title: `${b.count} new booking${b.count > 1 ? "s" : ""} (24h)`, detail: "From the website", path: "/workshop" });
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
    setItems(next);
  }, [session, can, posReady, reg]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(t);
  }, [refresh]);

  return { items, refresh };
}
