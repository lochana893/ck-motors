import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import { Bell, Boxes, Car, Clock, FileText, Menu, Search, User, Wifi, WifiOff } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useRegister } from "@/context/RegisterContext";
import { useNotifications } from "@/app/useNotifications";
import { useDebounced } from "@/hooks/useAsync";
import { pgSafe, searchParts } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import type { Part } from "@/lib/types";
import { money } from "@/lib/format";
import { OfflineSalesIndicator } from "./OfflineSales";

interface Hit { key: string; kind: "invoice" | "customer" | "vehicle" | "part"; title: string; detail: string; path: string }

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

function QuickSearch() {
  const navigate = useNavigate();
  const { posReady, can } = useAuth();
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const debounced = useDebounced(term, 250);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const t = pgSafe(debounced);
    if (t.length < 2) {
      setHits([]);
      return;
    }
    let live = true;
    const run = async () => {
      const out: Hit[] = [];
      const [inv, cust, veh, parts] = await Promise.all([
        posReady ? supabase.from("pos_sales").select("id, invoice_number, customer_name, total").or(`invoice_number.ilike.%${t}%,customer_name.ilike.%${t}%,vehicle_registration.ilike.%${t}%`).order("created_at", { ascending: false }).limit(5) : Promise.resolve({ data: [] }),
        supabase.from("profiles").select("id, full_name, phone").eq("role", "customer").or(`full_name.ilike.%${t}%,phone.ilike.%${t}%`).limit(5),
        supabase.from("vehicles").select("id, registration_number, brand, model").ilike("registration_number", `%${t}%`).limit(5),
        searchParts(t, 5, true).catch(() => [] as Part[]),
      ]);
      ((inv.data ?? []) as { id: string; invoice_number: string; customer_name: string | null; total: number }[]).forEach((r) =>
        out.push({ key: "i" + r.id, kind: "invoice", title: r.invoice_number, detail: `${r.customer_name ?? "Sale"} · ${money(r.total)}`, path: `/sales?open=${r.id}` }));
      ((cust.data ?? []) as { id: string; full_name: string; phone: string }[]).forEach((r) =>
        out.push({ key: "c" + r.id, kind: "customer", title: r.full_name || "Unnamed", detail: r.phone ?? "", path: `/customers?open=${r.id}` }));
      ((veh.data ?? []) as { id: string; registration_number: string; brand: string; model: string }[]).forEach((r) =>
        out.push({ key: "v" + r.id, kind: "vehicle", title: r.registration_number, detail: `${r.brand ?? ""} ${r.model ?? ""}`, path: `/vehicles?open=${r.id}` }));
      if (can("create_sales") || can("manage_inventory") || can("adjust_stock"))
        parts.forEach((r) =>
          out.push({ key: "p" + r.id, kind: "part", title: r.part_name, detail: `${r.part_number ?? ""} · ${r.quantity_in_stock} in stock`, path: `/inventory?open=${r.id}` }));
      if (live) {
        setHits(out);
        setActive(0);
      }
    };
    void run().catch(() => live && setHits([]));
    return () => {
      live = false;
    };
  }, [debounced, posReady, can]);

  const go = (h: Hit) => {
    navigate(h.path);
    setOpen(false);
    setTerm("");
    inputRef.current?.blur();
  };
  const icon = { invoice: FileText, customer: User, vehicle: Car, part: Boxes };

  return (
    <div className="relative w-full min-w-0 md:w-[420px]">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
      <input
        ref={inputRef}
        value={term}
        onChange={(e) => { setTerm(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && hits[active]) go(hits[active]!);
          if (e.key === "Escape") inputRef.current?.blur();
        }}
        placeholder="Search invoices, customers, vehicles, parts…"
        className="h-9 w-full rounded-md border border-line bg-card-2 pr-16 pl-9 text-sm text-ink placeholder:text-subtle focus:border-brand focus:bg-card focus:outline-none"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-line bg-card px-1.5 font-mono text-[10px] text-subtle">Ctrl K</kbd>
      {open && term.trim().length >= 2 && (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-line bg-card shadow-xl">
          {hits.length === 0 && <div className="px-4 py-3 text-sm text-muted">No matches</div>}
          {hits.map((h, i) => {
            const Icon = icon[h.kind];
            return (
              <button key={h.key} onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)} className={clsx("flex w-full items-center gap-3 px-4 py-2 text-left", i === active ? "bg-card-2" : "hover:bg-card-2")}>
                <Icon className="size-4 text-subtle" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{h.title}</span>
                  <span className="block truncate text-xs text-muted">{h.detail}</span>
                </span>
                <span className="text-[10px] tracking-wide text-subtle uppercase">{h.kind}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Topbar({ onMenu }: { onMenu?: () => void }) {
  const now = useClock();
  const online = useOnline();
  const navigate = useNavigate();
  const { posReady } = useAuth();
  const { session: reg, registers } = useRegister();
  const { items, dismiss, dismissAll } = useNotifications();
  const [bellOpen, setBellOpen] = useState(false);
  const regName = registers.find((r) => r.id === reg?.register_id)?.name;

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-card px-3 md:h-16 md:gap-4 md:px-6">
      <button onClick={onMenu} className="-ml-1 rounded-md p-2 text-ink hover:bg-card-2 md:hidden" aria-label="Open menu">
        <Menu className="size-5" />
      </button>
      <QuickSearch />
      <div className="hidden flex-1 md:block" />
      {posReady && (
        <button onClick={() => navigate("/register")} className={clsx("flex shrink-0 items-center gap-2 rounded-full px-2 py-1 text-xs font-semibold md:px-3", reg ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn")}>
          <span className={clsx("size-2 rounded-full", reg ? "bg-ok" : "bg-warn")} />
          <span className="hidden sm:inline">{reg ? `${regName ?? "Register"} open` : "Register closed"}</span>
        </button>
      )}
      {posReady && <OfflineSalesIndicator />}
      <span className={clsx("items-center gap-1.5 text-xs", online ? "hidden text-muted md:flex" : "flex font-semibold text-bad")} title={online ? "Online" : "Offline"}>
        {online ? <Wifi className="size-4" /> : <WifiOff className="size-4" />}
        {!online && "Offline"}
      </span>
      <div className="hidden items-center gap-2 text-right text-xs leading-tight text-muted lg:flex">
        <Clock className="size-4" />
        <div>
          <div className="font-semibold text-ink">{now.toLocaleTimeString("en-GB", { timeZone: "Asia/Colombo", hour: "2-digit", minute: "2-digit", hour12: true })}</div>
          <div>{now.toLocaleDateString("en-GB", { timeZone: "Asia/Colombo", weekday: "short", day: "2-digit", month: "short", year: "numeric" })}</div>
        </div>
      </div>
      <div className="relative">
        <button onClick={() => setBellOpen((o) => !o)} className="relative rounded-md p-2 text-muted hover:bg-card-2 hover:text-ink" aria-label="Notifications">
          <Bell className="size-5" />
          {items.length > 0 && <span className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white">{items.length}</span>}
        </button>
        {bellOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setBellOpen(false)} />
            <div className="fixed inset-x-2 top-14 z-40 mt-1 max-h-[75vh] overflow-y-auto rounded-xl border border-line bg-card shadow-2xl md:absolute md:inset-x-auto md:top-auto md:right-0 md:mt-2 md:w-96 md:overflow-hidden rounded-xl border border-line bg-card shadow-2xl">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <span className="text-sm font-semibold">Notifications</span>
                {items.length > 0 && <button onClick={() => { dismissAll(); setBellOpen(false); }} className="text-xs font-medium text-muted hover:text-ink">Clear all</button>}
              </div>
              {items.length === 0 && <div className="px-4 py-6 text-center text-sm text-muted">You're all caught up.</div>}
              {items.map((n) => (
                <button key={n.key} onClick={() => { dismiss(n); navigate(n.path); setBellOpen(false); }} className="flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left last:border-0 hover:bg-card-2">
                  <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", n.tone === "bad" && "bg-bad", n.tone === "warn" && "bg-warn", n.tone === "info" && "bg-info", n.tone === "ok" && "bg-ok")} />
                  <span>
                    <span className="block text-sm font-medium text-ink">{n.title}</span>
                    <span className="block text-xs text-muted">{n.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </header>
  );
}
