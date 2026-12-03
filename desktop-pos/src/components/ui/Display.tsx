import type { ReactNode } from "react";
import clsx from "clsx";
import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { Button } from "./Button";

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="flex items-center gap-3">
        {icon && <div className="flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand dark:bg-brand/15">{icon}</div>}
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, padded = true, subtitle }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean;
}) {
  return (
    <section className={clsx("rounded-xl border border-line bg-card shadow-xs", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            {title && <h3 className="text-sm font-semibold text-ink">{title}</h3>}
            {subtitle && <p className="text-xs text-subtle">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={clsx(padded && "p-5")}>{children}</div>
    </section>
  );
}

export function StatCard({ label, value, hint, icon, tone = "default", estimate }: {
  label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: "default" | "brand" | "ok" | "warn" | "bad" | "info"; estimate?: boolean;
}) {
  const toneCls = {
    default: "bg-card-2 text-muted",
    brand: "bg-brand-50 text-brand dark:bg-brand/15",
    ok: "bg-ok-bg text-ok",
    warn: "bg-warn-bg text-warn",
    bad: "bg-bad-bg text-bad",
    info: "bg-info-bg text-info",
  }[tone];
  return (
    <div className="rounded-xl border border-line bg-card p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium tracking-wide text-muted uppercase">{label}</span>
        {icon && <span className={clsx("flex size-8 items-center justify-center rounded-lg", toneCls)}>{icon}</span>}
      </div>
      <div className="tabular mt-2 text-2xl font-semibold tracking-tight text-ink">{value}</div>
      <div className="mt-1 flex items-center gap-2 text-xs text-subtle">
        {estimate && <Badge tone="warn">Estimate</Badge>}
        {hint}
      </div>
    </div>
  );
}

export type Tone = "neutral" | "ok" | "warn" | "bad" | "info" | "brand";
export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        tone === "neutral" && "bg-card-2 text-muted ring-1 ring-line",
        tone === "ok" && "bg-ok-bg text-ok",
        tone === "warn" && "bg-warn-bg text-warn",
        tone === "bad" && "bg-bad-bg text-bad",
        tone === "info" && "bg-info-bg text-info",
        tone === "brand" && "bg-brand-50 text-brand dark:bg-brand/15",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ label = "Loading…", className }: { label?: string; className?: string }) {
  return (
    <div className={clsx("flex items-center justify-center gap-2 py-10 text-sm text-muted", className)}>
      <Loader2 className="size-4 animate-spin" /> {label}
    </div>
  );
}

export function EmptyState({ title, message, icon, action }: { title: string; message?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-card-2 text-subtle">{icon ?? <Inbox className="size-6" />}</div>
      <p className="mt-1 text-sm font-semibold text-ink">{title}</p>
      {message && <p className="max-w-sm text-sm text-muted">{message}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-bad/30 bg-bad-bg px-4 py-3 text-sm text-bad">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span className="flex-1">{message}</span>
      {onRetry && (
        <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Notice({ tone = "info", children, icon }: { tone?: "info" | "warn"; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className={clsx("flex items-start gap-3 rounded-lg px-4 py-3 text-sm", tone === "info" ? "bg-info-bg text-info" : "bg-warn-bg text-warn")}>
      {icon ?? <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
      <div className="flex-1">{children}</div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-card-2 p-0.5">
      {tabs.map((t) => (
        <button
          key={t.key}
          onClick={() => onChange(t.key)}
          className={clsx(
            "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            value === t.key ? "bg-card text-ink shadow-xs" : "text-muted hover:text-ink",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function KeyValue({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 2 | 3 | 4 }) {
  return (
    <dl className={clsx("grid gap-x-6 gap-y-3", cols === 2 && "grid-cols-2", cols === 3 && "grid-cols-3", cols === 4 && "grid-cols-4")}>
      {items.map((i) => (
        <div key={i.label}>
          <dt className="text-xs text-subtle">{i.label}</dt>
          <dd className="mt-0.5 text-sm text-ink" data-selectable>{i.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
