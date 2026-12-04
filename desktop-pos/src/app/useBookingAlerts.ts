import { useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { supabase } from "@/lib/supabase";

export const BOOKINGS_CHANGED = "ck:bookings-changed";

/**
 * Live alert for new website bookings. The website's database already writes a row to
 * admin_notifications (type "new_booking") for every booking; this listens for those rows
 * (Supabase Realtime, filtered by RLS to active staff) and shows a toast plus a Windows
 * notification. Nothing is written.
 */
export function useBookingAlerts() {
  const { session, can } = useAuth();
  const toast = useToast();
  const enabled = Boolean(session) && can("manage_workshop");

  useEffect(() => {
    if (!enabled) return;
    const channel = supabase
      .channel("ck-booking-alerts")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_notifications" }, (payload) => {
        const row = payload.new as { type?: string; title?: string; message?: string; booking_id?: string | null };
        if (row.type !== "new_booking") return;
        window.dispatchEvent(new CustomEvent(BOOKINGS_CHANGED));
        toast.info(row.message || "New booking received from the website");
        try {
          if ("Notification" in window && Notification.permission !== "denied") {
            const n = new Notification(row.title || "New Service Booking", { body: row.message ?? "", silent: false });
            n.onclick = () => {
              window.focus();
              window.location.hash = row.booking_id ? `#/bookings?open=${row.booking_id}` : "#/bookings";
            };
          }
        } catch {
          // Windows notifications unavailable: the in-app toast is enough.
        }
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [enabled, toast]);
}
