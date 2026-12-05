import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { addDays, monthStart, todayLK } from "@/lib/format";
import { Input, Select } from "./Form";

export function SearchBox({ value, onChange, placeholder = "Search…", autoFocus, className, inputRef, onKeyDown }: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; className?: string;
  inputRef?: React.Ref<HTMLInputElement>; onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  return (
    <div className={"relative max-w-full " + (className ?? "w-full sm:w-72")}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
      <Input ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} onKeyDown={onKeyDown} className="pl-9" />
    </div>
  );
}

export interface DateRange { from: string; to: string }

export function presetRange(preset: string): DateRange {
  const t = todayLK();
  switch (preset) {
    case "today": return { from: t, to: t };
    case "yesterday": return { from: addDays(t, -1), to: addDays(t, -1) };
    case "7d": return { from: addDays(t, -6), to: t };
    case "30d": return { from: addDays(t, -29), to: t };
    case "90d": return { from: addDays(t, -89), to: t };
    case "month": return { from: monthStart(t), to: t };
    case "lastmonth": {
      const end = addDays(monthStart(t), -1);
      return { from: monthStart(end), to: end };
    }
    case "year": return { from: t.slice(0, 4) + "-01-01", to: t };
    default: return { from: addDays(t, -29), to: t };
  }
}

export function DateRangePicker({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
      <Select className="w-full sm:w-36" value="" onChange={(e) => e.target.value && onChange(presetRange(e.target.value))} aria-label="Date preset">
        <option value="">Quick range…</option>
        <option value="today">Today</option>
        <option value="yesterday">Yesterday</option>
        <option value="7d">Last 7 days</option>
        <option value="30d">Last 30 days</option>
        <option value="month">This month</option>
        <option value="lastmonth">Last month</option>
        <option value="year">This year</option>
      </Select>
      <Input type="date" className="min-w-0 flex-1 sm:w-38 sm:flex-none" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} aria-label="From date" />
      <span className="text-subtle">–</span>
      <Input type="date" className="min-w-0 flex-1 sm:w-38 sm:flex-none" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} aria-label="To date" />
    </div>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">{children}</div>;
}
