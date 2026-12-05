import { useEffect, useState } from "react";
import clsx from "clsx";
import { useDebounced } from "@/hooks/useAsync";
import { searchParts } from "@/lib/api";
import { money } from "@/lib/format";
import type { Part } from "@/lib/types";
import { Badge } from "./Display";
import { SearchBox } from "./Toolbar";

/** Inline part search used by quotations, purchase orders and service records. */
export function PartSearch({ onPick, placeholder = "Search spare parts to add…", showCost }: { onPick: (p: Part) => void; placeholder?: string; showCost?: boolean }) {
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 200);
  const [results, setResults] = useState<Part[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!debounced.trim()) {
      setResults([]);
      return;
    }
    let live = true;
    searchParts(debounced, 12).then((r) => live && (setResults(r), setActive(0))).catch(() => live && setResults([]));
    return () => {
      live = false;
    };
  }, [debounced]);

  const pick = (p: Part) => {
    onPick(p);
    setTerm("");
    setResults([]);
  };

  return (
    <div className="relative">
      <SearchBox
        value={term}
        onChange={setTerm}
        placeholder={placeholder}
        className="w-full"
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter") { e.preventDefault(); if (results[active]) pick(results[active]!); }
        }}
      />
      {results.length > 0 && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-line bg-card shadow-xl">
          {results.map((p, i) => (
            <button key={p.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={clsx("flex w-full items-center gap-3 px-3 py-2 text-left text-sm", i === active ? "bg-card-2" : "hover:bg-card-2")}>
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.part_name}</span><span className="text-xs text-muted">{p.part_number}</span></span>
              <Badge tone={p.quantity_in_stock <= p.minimum_stock_level ? "warn" : "neutral"}>{p.quantity_in_stock} {p.unit}</Badge>
              <span className="tabular w-24 text-right">{money(showCost ? p.purchase_price : p.selling_price)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
