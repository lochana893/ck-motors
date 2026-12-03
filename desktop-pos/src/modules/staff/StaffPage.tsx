import { useEffect, useState } from "react";
import { ShieldCheck, UserCog } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { throwIfError } from "@/lib/errors";
import { fmtDate, titleCase } from "@/lib/format";
import { PERMISSION_GROUPS, PERMISSION_PRESETS, type Permission } from "@/lib/permissions";
import { supabase } from "@/lib/supabase";
import type { Profile } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, Notice, PageHeader } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";

type StaffRow = Profile & { perms: Permission[] };

export function StaffPage() {
  const { profile: me, refreshPermissions } = useAuth();
  const [editing, setEditing] = useState<StaffRow | null>(null);

  const staff = useAsync(async () => {
    const people = throwIfError(await supabase.from("profiles").select("id, full_name, email, phone, role, status, created_at").in("role", ["admin", "staff"]).order("role").order("full_name")) as Profile[];
    const perms = throwIfError(await supabase.from("pos_user_permissions").select("user_id, permission")) as { user_id: string; permission: Permission }[];
    return people.map<StaffRow>((p) => ({ ...p, perms: perms.filter((x) => x.user_id === p.id).map((x) => x.permission) }));
  }, []);

  return (
    <div className="p-6">
      <PageHeader title="Staff & Permissions" subtitle="Choose what each staff member can do in the POS. Administrators always have full access." icon={<UserCog className="size-5" />} />
      <div className="mb-4">
        <Notice>Staff accounts are created and deactivated on the website (Admin → Staff). Inactive accounts cannot use the POS even if they have permissions.</Notice>
      </div>
      <Card padded={false}>
        <DataTable
          rows={staff.data}
          loading={staff.loading}
          error={staff.error}
          onRetry={staff.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => r.role === "staff" && setEditing(r)}
          empty={<EmptyState title="No staff accounts" />}
          columns={[
            { key: "n", header: "Name", cell: (r) => <div><div className="font-semibold">{r.full_name || "Unnamed"}{r.id === me?.id && <span className="ml-2 text-xs text-muted">(you)</span>}</div><div className="text-xs text-muted">{r.email}</div></div> },
            { key: "r", header: "Role", cell: (r) => <Badge tone={r.role === "admin" ? "brand" : "info"}>{titleCase(r.role)}</Badge> },
            { key: "s", header: "Account", cell: (r) => <Badge tone={r.status === "active" ? "ok" : "neutral"}>{titleCase(r.status)}</Badge> },
            { key: "p", header: "POS access", cell: (r) => (r.role === "admin" ? <span className="text-muted">Full access</span> : r.perms.length ? `${r.perms.length} permissions` : <span className="text-subtle">No access</span>) },
            { key: "j", header: "Since", cell: (r) => fmtDate(r.created_at) },
            { key: "e", header: "", cell: (r) => (r.role === "staff" ? <Button size="sm" variant="ghost" icon={<ShieldCheck className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setEditing(r); }}>Permissions</Button> : null) },
          ]}
        />
      </Card>
      <PermissionEditor staff={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); staff.reload(); void refreshPermissions(); }} />
    </div>
  );
}

function PermissionEditor({ staff, onClose, onSaved }: { staff: StaffRow | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [sel, setSel] = useState<Set<Permission>>(new Set());
  useEffect(() => { if (staff) setSel(new Set(staff.perms)); }, [staff]);

  const toggle = (p: Permission, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n; });
  const save = useSubmit(async () => {
    if (!staff) return;
    throwIfError(await supabase.rpc("pos_set_user_permissions", { p_user_id: staff.id, p_permissions: [...sel] }));
    toast.success(`Permissions saved for ${staff.full_name ?? "staff member"}`);
    onSaved();
  });

  return (
    <Modal
      open={Boolean(staff)}
      onClose={onClose}
      size="lg"
      title={`POS permissions · ${staff?.full_name ?? ""}`}
      subtitle={staff?.status !== "active" ? "This account is inactive on the website, so it cannot sign in to the POS." : "Changes apply the next time this person signs in or refreshes."}
      footer={
        <>
          <div className="mr-auto flex flex-wrap gap-1.5">
            <span className="self-center text-xs text-muted">Presets:</span>
            {PERMISSION_PRESETS.map((p) => <Button key={p.name} size="sm" variant="ghost" onClick={() => setSel(new Set(p.permissions))}>{p.name}</Button>)}
            <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>None</Button>
          </div>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save permissions</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-5">
        {PERMISSION_GROUPS.map((g) => (
          <fieldset key={g.title} className="rounded-lg border border-line p-3">
            <legend className="px-1 text-xs font-semibold tracking-wide text-subtle uppercase">{g.title}</legend>
            <div className="flex flex-col gap-2.5">
              {g.items.map((i) => (
                <Checkbox key={i.key} label={i.label} hint={i.hint} checked={sel.has(i.key)} disabled={i.key === "manage_users"} onChange={(v) => toggle(i.key, v)} />
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      {save.error && <p className="mt-3 text-sm text-bad">{save.error}</p>}
    </Modal>
  );
}
