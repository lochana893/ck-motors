export const TIMEZONE = "Asia/Colombo";

const moneyFmt = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 3 });

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** "Rs. 12,500.00" */
export function money(value: unknown, withSymbol = true): string {
  const n = num(value);
  const s = moneyFmt.format(Math.abs(n));
  return `${n < 0 ? "-" : ""}${withSymbol ? "Rs. " : ""}${s}`;
}

export function qty(value: unknown): string {
  return intFmt.format(num(value));
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, day: "2-digit", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIMEZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
});
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit", hour12: true });

export function fmtDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + "T00:00:00+05:30") : new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : dateFmt.format(d);
}

export function fmtDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : dateTimeFmt.format(d);
}

export function fmtTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return timeFmt.format(new Date(value));
}

/** YYYY-MM-DD for "today" in Sri Lanka. */
export function todayLK(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function monthStart(isoDate: string): string {
  return isoDate.slice(0, 8) + "01";
}

/** Inclusive LK date range → UTC ISO bounds for timestamptz filtering. */
export function lkRangeToUtc(from: string, to: string): { gte: string; lt: string } {
  return {
    gte: new Date(from + "T00:00:00+05:30").toISOString(),
    lt: new Date(addDays(to, 1) + "T00:00:00+05:30").toISOString(),
  };
}

export function lkDateOf(ts: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date(ts));
}

export function titleCase(s: string | null | undefined): string {
  if (!s) return "";
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?";
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}
