import { useMemo, useState } from "react";
import { ScrollText } from "lucide-react";
import { useAsync, useDebounced } from "@/hooks/useAsync";
import { profilesByIds } from "@/lib/api";
import { throwIfError } from "@/lib/errors";
import { fmtDateTime, lkRangeToUtc, titleCase } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Select } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { DateRangePicker, SearchBox, Toolbar, presetRange, type DateRange } from "@/components/ui/Toolbar";

interface AuditRow { id: number; actor_id: string | null; action: string; entity: string; entity_id: string | null; old_value: unknown; new_value: unknown; created_at: string }

export function AuditPage() {
  const [range, setRange] = useState<DateRange>(presetRange("7d"));
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [term, setTerm] = useState("");
  const debounced = useDebounced(term, 300);
  const [open, setOpen] = useState<(AuditRow & { actor: string }) | null>(null);

  const logs = useAsync(async () => {
    const { gte, lt } = lkRangeToUtc(range.from, range.to);
    let q = supabase.from("audit_logs").select("*").gte("created_at", gte).lt("created_at", lt).order("created_at", { ascending: false }).limit(2000);
    if (entity) q = q.eq("entity", entity);
    if (action) q = q.ilike("action", `%${action}%`);
    if (debounced.trim()) q = q.ilike("entity_id", `%${debounced.trim().replace(/[%_]/g, "")}%`);
    const rows = throwIfError(await q) as AuditRow[];
    const people = await profilesByIds(rows.map((r) => r.actor_id ?? ""));
    return rows.map((r) => ({ ...r, actor: r.actor_id ? people.get(r.actor_id)?.full_name ?? r.actor_id.slice(0, 8) : "System" }));
  }, [range.from, range.to, entity, action, debounced]);

  const entities = useMemo(() => [...new Set((logs.data ?? []).map((r) => r.entity))].sort(), [logs.data]);

  return (
    <div className="p-6">
      <PageHeader title="Audit Logs" subtitle="Read-only history of changes recorded by the database (website and POS). Entries cannot be edited or deleted." icon={<ScrollText className="size-5" />} />
      <Card padded={false}>
        <Toolbar>
          <SearchBox value={term} onChange={setTerm} placeholder="Record ID…" />
          <DateRangePicker value={range} onChange={setRange} />
          <Select className="w-48" value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Table"><option value="">All tables</option>{[...new Set([...entities, entity].filter(Boolean))].map((e) => <option key={e} value={e}>{e}</option>)}</Select>
          <Select className="w-36" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action"><option value="">All actions</option><option value="insert">Insert</option><option value="update">Update</option><option value="delete">Delete</option></Select>
        </Toolbar>
        <DataTable
          rows={logs.data}
          loading={logs.loading}
          error={logs.error}
          onRetry={logs.reload}
          rowKey={(r) => String(r.id)}
          onRowClick={setOpen}
          empty={<EmptyState title="No audit entries" message="Audit logs are visible to active administrators only." />}
          columns={[
            { key: "d", header: "When", cell: (r) => fmtDateTime(r.created_at) },
            { key: "u", header: "User", cell: (r) => r.actor },
            { key: "a", header: "Action", cell: (r) => <Badge tone={/delete/i.test(r.action) ? "bad" : /insert|create/i.test(r.action) ? "ok" : "info"}>{titleCase(r.action)}</Badge> },
            { key: "e", header: "Table", cell: (r) => <span className="font-mono text-xs">{r.entity}</span> },
            { key: "id", header: "Record", cell: (r) => <span className="font-mono text-xs text-muted">{r.entity_id ?? ""}</span> },
            { key: "c", header: "Changed fields", cell: (r) => <span className="line-clamp-1 text-xs text-muted">{changedKeys(r).join(", ")}</span> },
          ]}
        />
      </Card>
      <Modal open={Boolean(open)} onClose={() => setOpen(null)} size="xl" title={open ? `${titleCase(open.action)} · ${open.entity}` : ""} subtitle={open ? `${fmtDateTime(open.created_at)} · ${open.actor}` : undefined}>
        {open && (
          <div className="grid grid-cols-2 gap-4">
            <JsonBlock title="Before" value={open.old_value} highlight={changedKeys(open)} />
            <JsonBlock title="After" value={open.new_value} highlight={changedKeys(open)} />
          </div>
        )}
      </Modal>
    </div>
  );
}

function changedKeys(r: AuditRow): string[] {
  const o = (r.old_value ?? {}) as Record<string, unknown>;
  const n = (r.new_value ?? {}) as Record<string, unknown>;
  if (!r.old_value || !r.new_value) return [];
  return Object.keys({ ...o, ...n }).filter((k) => k !== "updated_at" && JSON.stringify(o[k]) !== JSON.stringify(n[k]));
}

function JsonBlock({ title, value, highlight }: { title: string; value: unknown; highlight: string[] }) {
  const obj = (value ?? null) as Record<string, unknown> | null;
  return (
    <div>
      <h4 className="mb-2 text-xs font-semibold tracking-wide text-subtle uppercase">{title}</h4>
      {!obj ? <p className="text-sm text-muted">—</p> : (
        <dl className="max-h-[60vh] overflow-auto rounded-lg border border-line font-mono text-xs">
          {Object.entries(obj).map(([k, v]) => (
            <div key={k} className={"grid grid-cols-[160px_1fr] gap-2 border-b border-line px-3 py-1.5 " + (highlight.includes(k) ? "bg-warn-bg" : "")}>
              <dt className="text-muted">{k}</dt>
              <dd className="break-all">{v === null ? <span className="text-subtle">null</span> : typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
