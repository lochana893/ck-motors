import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Car, User, X } from "lucide-react";
import { customerVehicles, searchCustomers } from "@/lib/api";
import type { Profile, Vehicle } from "@/lib/types";
import { useDebounced } from "@/hooks/useAsync";
import { Input, Select } from "./Form";

/** Type-ahead search over registered customers (profiles with role = customer). */
export function CustomerPicker({ value, onChange, placeholder = "Search customer by name, phone or email…", autoFocus }: {
  value: Profile | null;
  onChange: (p: Profile | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const debounced = useDebounced(term, 220);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    searchCustomers(debounced)
      .then((r) => live && (setResults(r), setError(null), setActive(0)))
      .catch((e: Error) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [debounced, open]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (value) {
    return (
      <div className="flex h-9 items-center gap-2 rounded-md border border-line bg-card-2 px-3 text-sm">
        <User className="size-4 text-subtle" />
        <span className="flex-1 truncate">
          <b className="font-medium text-ink">{value.full_name || "Unnamed"}</b>
          <span className="ml-2 text-muted">{value.phone}</span>
        </span>
        <button className="text-subtle hover:text-ink" onClick={() => onChange(null)} aria-label="Clear customer">
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div ref={box} className="relative">
      <Input
        value={term}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setTerm(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && results[active]) { e.preventDefault(); onChange(results[active]!); setOpen(false); setTerm(""); }
        }}
      />
      {open && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-line bg-card shadow-xl">
          {loading && <div className="px-3 py-2 text-xs text-muted">Searching…</div>}
          {error && <div className="px-3 py-2 text-xs text-bad">{error}</div>}
          {!loading && !error && results.length === 0 && <div className="px-3 py-2 text-xs text-muted">No registered customers found.</div>}
          {results.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(r); setOpen(false); setTerm(""); }}
              className={clsx("flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm", i === active ? "bg-card-2" : "hover:bg-card-2")}
            >
              <span className="truncate font-medium text-ink">{r.full_name || "Unnamed"}</span>
              <span className="shrink-0 text-xs text-muted">{r.phone || r.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Select one of a customer's registered vehicles. */
export function VehicleSelect({ customerId, value, onChange }: { customerId: string | null; value: Vehicle | null; onChange: (v: Vehicle | null) => void }) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!customerId) {
      setVehicles([]);
      return;
    }
    let live = true;
    setLoading(true);
    customerVehicles(customerId)
      .then((v) => {
        if (!live) return;
        setVehicles(v);
        if (v.length === 1 && !value) onChange(v[0]!);
      })
      .catch(() => live && setVehicles([]))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  return (
    <div className="relative">
      <Car className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
      <Select
        className="pl-9"
        disabled={!customerId || loading}
        value={value?.id ?? ""}
        onChange={(e) => onChange(vehicles.find((v) => v.id === e.target.value) ?? null)}
      >
        <option value="">{!customerId ? "Select a customer first" : loading ? "Loading…" : vehicles.length ? "No vehicle" : "Customer has no vehicles"}</option>
        {vehicles.map((v) => (
          <option key={v.id} value={v.id}>
            {v.registration_number} — {[v.brand, v.model].filter(Boolean).join(" ")}
          </option>
        ))}
      </Select>
    </div>
  );
}
