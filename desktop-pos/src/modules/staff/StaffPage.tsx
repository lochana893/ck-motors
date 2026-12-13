import { useEffect, useState } from "react";
import { Copy, KeyRound, Lock, Pencil, ShieldCheck, Unlock, UserCog, UserPlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useAsync, useSubmit } from "@/hooks/useAsync";
import { adminUsersRequest, type WebsiteUser } from "@/lib/adminUsers";
import { throwIfError } from "@/lib/errors";
import { fmtDate, titleCase } from "@/lib/format";
import { PERMISSION_GROUPS, PERMISSION_PRESETS, type Permission } from "@/lib/permissions";
import { supabase } from "@/lib/supabase";
import type { Profile } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Badge, Card, EmptyState, Notice, PageHeader } from "@/components/ui/Display";
import { DataTable } from "@/components/ui/DataTable";
import { Checkbox, Field, Input, Select } from "@/components/ui/Form";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";

type StaffRow = Profile & { perms: Permission[]; must_change_password?: boolean | null; limited: boolean };
type EditMode = "staff" | "limit" | "limited";
const MISSING = ["PGRST205", "42P01"];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function StaffPage() {
  const { profile: me, isAdmin, refreshPermissions } = useAuth();
  const [editing, setEditing] = useState<{ row: StaffRow; mode: EditMode } | null>(null);
  const [account, setAccount] = useState<StaffRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  const [tempPassword, setTempPassword] = useState<{ name: string; email: string; password: string } | null>(null);

  const staff = useAsync(async () => {
    const people = throwIfError(await supabase.from("profiles").select("id, full_name, email, phone, role, status, must_change_password, created_at").in("role", ["admin", "staff"]).order("role").order("full_name")) as StaffRow[];
    // Adding admins/staff works before the POS SQL files are applied; only POS permissions need them.
    const permRes = await supabase.from("pos_user_permissions").select("user_id, permission");
    const posReady = !permRes.error || !MISSING.includes(permRes.error.code ?? "");
    const perms = (posReady ? throwIfError(permRes) : []) as { user_id: string; permission: Permission }[];
    // Limiting administrators needs POS database file 5 (pos_admin_limits).
    const limRes = posReady ? await supabase.from("pos_admin_limits").select("user_id") : null;
    const limitsReady = Boolean(limRes) && (!limRes!.error || !MISSING.includes(limRes!.error.code ?? ""));
    const limited = new Set(((limitsReady ? throwIfError(limRes!) : []) as { user_id: string }[]).map((x) => x.user_id));
    return {
      posReady,
      limitsReady,
      rows: people.map<StaffRow>((p) => ({ ...p, limited: limited.has(p.id), perms: perms.filter((x) => x.user_id === p.id).map((x) => x.permission) })),
    };
  }, []);
  const posReady = staff.data?.posReady ?? true;
  const limitsReady = staff.data?.limitsReady ?? true;
  const access = (r: StaffRow) => {
    if (r.role === "admin" && !r.limited) return <span className="text-muted">Full access</span>;
    if (!posReady) return <span className="text-subtle">After POS database update</span>;
    const n = r.perms.length ? `${r.perms.length} permission${r.perms.length === 1 ? "" : "s"}` : "No access";
    return r.limited ? <span className="flex items-center gap-1.5"><Badge tone="warn">Limited admin</Badge><span className="text-muted">{n}</span></span> : r.perms.length ? n : <span className="text-subtle">No access</span>;
  };

  return (
    <div className="p-6">
      <PageHeader
        title="Staff & Permissions"
        subtitle="Add administrators and staff, and choose what each person can do in the POS. Administrators have full access unless you limit them."
        icon={<UserCog className="size-5" />}
        actions={isAdmin ? <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setCreating(true)}>Add admin / staff</Button> : undefined}
      />
      <div className="mb-4">
        <Notice>New accounts get a one-time temporary password. Give it to the person privately and ask them to change it after signing in. Inactive accounts cannot use the POS or the website admin area.</Notice>
        {posReady && !limitsReady && <div className="mt-2"><Notice tone="warn">To limit what an administrator can do, apply POS database file 5 (limited administrators).</Notice></div>}
        {posReady && limitsReady && <div className="mt-2"><Notice>A limited administrator can only use the POS screens you tick for them. On the website they still have administrator access. To keep someone out of the website admin area too, give them the Staff role.</Notice></div>}
      </div>
      <Card padded={false}>
        <DataTable
          rows={staff.data?.rows}
          loading={staff.loading}
          error={staff.error}
          onRetry={staff.reload}
          rowKey={(r) => r.id}
          onRowClick={(r) => isAdmin && setAccount(r)}
          empty={<EmptyState title="No staff accounts" />}
          columns={[
            { key: "n", header: "Name", cell: (r) => <div><div className="font-semibold">{r.full_name || "Unnamed"}{r.id === me?.id && <span className="ml-2 text-xs text-muted">(you)</span>}</div><div className="text-xs text-muted">{r.email}{r.phone ? ` · ${r.phone}` : ""}</div></div> },
            { key: "r", header: "Role", cell: (r) => <Badge tone={r.role === "admin" ? "brand" : "info"}>{titleCase(r.role)}</Badge> },
            { key: "s", header: "Account", cell: (r) => <div className="flex flex-wrap gap-1"><Badge tone={r.status === "active" ? "ok" : "neutral"}>{titleCase(r.status)}</Badge>{r.must_change_password && <Badge tone="warn">Temporary password</Badge>}</div> },
            { key: "p", header: "POS access", cell: access },
            { key: "j", header: "Since", cell: (r) => fmtDate(r.created_at) },
            {
              key: "e",
              header: "",
              cell: (r) => (
                <div className="flex justify-end gap-1">
                  {(r.role === "staff" || r.limited) && posReady && <Button size="sm" variant="ghost" icon={<ShieldCheck className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setEditing({ row: r, mode: r.limited ? "limited" : "staff" }); }}>Permissions</Button>}
                  {isAdmin && r.role === "admin" && !r.limited && r.id !== me?.id && posReady && limitsReady && <Button size="sm" variant="ghost" icon={<Lock className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setEditing({ row: r, mode: "limit" }); }}>Limit access</Button>}
                  {isAdmin && r.id !== me?.id && <Button size="sm" variant="ghost" icon={<KeyRound className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setResetting(r); }}>Reset password</Button>}
                  {isAdmin && <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setAccount(r); }}>Account</Button>}
                </div>
              ),
            },
          ]}
        />
      </Card>
      <PermissionEditor staff={editing?.row ?? null} mode={editing?.mode ?? "staff"} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); staff.reload(); void refreshPermissions(); }} />
      <CreateUserModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(u, password) => { setCreating(false); staff.reload(); setTempPassword({ name: u.full_name ?? "", email: u.email ?? "", password }); }}
        onPromoted={() => { setCreating(false); staff.reload(); }}
      />
      <AccountModal
        user={account}
        isMe={account?.id === me?.id}
        onClose={() => setAccount(null)}
        onSaved={() => { setAccount(null); staff.reload(); }}
        onReset={(u, password) => { setAccount(null); staff.reload(); setTempPassword({ name: u.full_name ?? "", email: u.email ?? "", password }); }}
      />
      <ResetPasswordDialog
        user={resetting}
        onClose={() => setResetting(null)}
        onDone={(u, password) => { setResetting(null); staff.reload(); setTempPassword({ name: u.full_name ?? "", email: u.email ?? "", password }); }}
      />
      <TempPasswordModal info={tempPassword} onClose={() => setTempPassword(null)} />
    </div>
  );
}

function CreateUserModal({ open, onClose, onCreated, onPromoted }: { open: boolean; onClose: () => void; onCreated: (u: WebsiteUser, password: string) => void; onPromoted: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ full_name: "", email: "", phone: "", role: "staff" as "admin" | "staff" });
  const [touched, setTouched] = useState(false);
  const [existing, setExisting] = useState<WebsiteUser | null>(null);
  const [newPassword, setNewPassword] = useState(false);
  useEffect(() => { if (open) { setForm({ full_name: "", email: "", phone: "", role: "staff" }); setTouched(false); setExisting(null); setNewPassword(false); } }, [open]);

  const nameError = !form.full_name.trim() ? "Full name is required" : null;
  const emailError = !EMAIL_RE.test(form.email.trim()) ? "Enter a valid email address" : null;

  const save = useSubmit(async () => {
    setTouched(true);
    if (nameError || emailError) return;
    setExisting(null);
    const email = form.email.trim().toLowerCase();
    try {
      const res = await adminUsersRequest<{ user: WebsiteUser; temporaryPassword: string }>({
        method: "POST",
        body: { full_name: form.full_name.trim(), email, phone: form.phone.trim() || undefined, role: form.role },
      });
      toast.success(`${form.role === "admin" ? "Administrator" : "Staff"} account created for ${res.user.full_name ?? form.full_name}`);
      onCreated(res.user, res.temporaryPassword);
    } catch (e) {
      if (!/already (been )?registered|already exists/i.test((e as Error).message)) throw e;
      // The email already has a website login (usually a customer who signed up on the website).
      const list = await adminUsersRequest<{ users: WebsiteUser[] }>({ method: "GET" });
      const found = list.users.find((u) => (u.email ?? "").trim().toLowerCase() === email);
      if (!found) throw new Error("This email already has a website login, but no matching profile was found. Check it in the website admin area (Users).");
      setNewPassword(false);
      setExisting(found);
    }
  });

  // Give an existing website account (customer) staff or admin access. Keeps their name, phone and password.
  const promote = useSubmit(async () => {
    if (!existing) return;
    const res = await adminUsersRequest<{ user: WebsiteUser }>({
      method: "PATCH",
      body: { id: existing.id, action: "update", full_name: existing.full_name || form.full_name.trim(), phone: existing.phone || form.phone.trim(), role: form.role, status: "active" },
    });
    let password = "";
    if (newPassword) {
      password = (await adminUsersRequest<{ temporaryPassword: string }>({ method: "PATCH", body: { id: existing.id, action: "reset" } })).temporaryPassword;
    }
    toast.success(`${res.user.full_name ?? existing.email} now has ${form.role === "admin" ? "administrator" : "staff"} access`);
    if (password) onCreated(res.user, password);
    else onPromoted();
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add administrator or staff"
      subtitle="The account is created on the website, so the same email and password work on the website and in the POS."
      footer={existing && existing.role === "customer"
        ? <><Button onClick={() => setExisting(null)}>Back</Button><Button variant="primary" loading={promote.busy} icon={<UserCog className="size-4" />} onClick={() => void promote.run()}>Give {form.role === "admin" ? "administrator" : "staff"} access</Button></>
        : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} disabled={Boolean(existing)} icon={<UserPlus className="size-4" />} onClick={() => void save.run()}>Create account</Button></>}
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        <Field label="Full name" required error={touched ? nameError : null}><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} autoFocus maxLength={120} /></Field>
        <Field label="Email (used to sign in)" required error={touched ? emailError : null}><Input type="email" value={form.email} onChange={(e) => { setForm({ ...form, email: e.target.value }); setExisting(null); }} maxLength={254} spellCheck={false} /></Field>
        <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={30} placeholder="07X XXX XXXX" /></Field>
        <Field label="Role" required hint={form.role === "admin" ? "Administrators have full access to the POS and the website admin area, including adding other admins. You can limit their POS access afterwards." : "Staff can sign in; choose their POS permissions after creating the account."}>
          <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "admin" | "staff" })}>
            <option value="staff">Staff</option>
            <option value="admin">Administrator</option>
          </Select>
        </Field>
        {save.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
        {existing && (
          <div className="flex flex-col gap-3 rounded-md border border-line bg-card p-3 text-sm">
            <p className="font-semibold">This email already has a website account</p>
            <p>
              {existing.full_name || "No name"} · {existing.email}{existing.phone ? ` · ${existing.phone}` : ""}
              <br />Role: <b>{titleCase(existing.role)}</b>{existing.status !== "active" ? ` (${existing.status})` : ""}
            </p>
            {existing.role === "customer" ? (
              <>
                <p>You can give this account {form.role === "admin" ? "administrator" : "staff"} access instead of creating a new one. Their vehicles, bookings and service history stay on the account. They keep their own password unless you tick the box below.</p>
                {form.role === "admin" && <Notice tone="warn">Administrators get full access to the POS and the website admin area.</Notice>}
                <Checkbox checked={newPassword} onChange={setNewPassword} label="Also give a new one-time password (use this if they forgot their password)" />
                {promote.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-bad">{promote.error}</p>}
              </>
            ) : (
              <p>This person is already {existing.role === "admin" ? "an administrator" : "a staff member"}{existing.status !== "active" ? ", but the account is disabled. Close this window and open Account on their row to activate it" : ". Close this window and find them in the list"}.</p>
            )}
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function AccountModal({ user, isMe, onClose, onSaved, onReset }: {
  user: StaffRow | null; isMe: boolean; onClose: () => void; onSaved: () => void; onReset: (u: StaffRow, password: string) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState({ full_name: "", phone: "", role: "staff" as "admin" | "staff", status: "active" as "active" | "disabled" });
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (user) {
      setForm({ full_name: user.full_name ?? "", phone: user.phone ?? "", role: user.role === "admin" ? "admin" : "staff", status: user.status === "active" ? "active" : "disabled" });
      setConfirmReset(false);
    }
  }, [user]);

  const save = useSubmit(async () => {
    if (!user) return;
    if (!form.full_name.trim()) throw new Error("Full name is required");
    // The website replaces name and phone on every update, so the current values are always sent.
    await adminUsersRequest({ method: "PATCH", body: { id: user.id, action: "update", full_name: form.full_name.trim(), phone: form.phone.trim(), role: form.role, status: form.status } });
    toast.success("Account updated");
    onSaved();
  });
  const reset = useSubmit(async () => {
    if (!user) return;
    const res = await adminUsersRequest<{ temporaryPassword: string }>({ method: "PATCH", body: { id: user.id, action: "reset" } });
    onReset(user, res.temporaryPassword);
  });

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      title={`Account · ${user?.full_name ?? ""}`}
      subtitle={user?.email ?? undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.busy} onClick={() => void save.run()}>Save changes</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Field label="Full name" required><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} maxLength={120} /></Field>
        <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={30} /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Role" hint={isMe ? "You cannot remove your own administrator access." : undefined}>
            <Select value={form.role} disabled={isMe} onChange={(e) => setForm({ ...form, role: e.target.value as "admin" | "staff" })}>
              <option value="staff">Staff</option>
              <option value="admin">Administrator</option>
            </Select>
          </Field>
          <Field label="Account status">
            <Select value={form.status} disabled={isMe} onChange={(e) => setForm({ ...form, status: e.target.value as "active" | "disabled" })}>
              <option value="active">Active</option>
              <option value="disabled">Disabled (cannot sign in)</option>
            </Select>
          </Field>
        </div>
        {save.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}

        {!isMe && (
          <div className="rounded-lg border border-line p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">Reset password</div>
                <div className="text-xs text-muted">Creates a new temporary password. The old password stops working immediately.</div>
              </div>
              {!confirmReset
                ? <Button size="sm" icon={<KeyRound className="size-3.5" />} onClick={() => setConfirmReset(true)}>Reset…</Button>
                : <Button size="sm" variant="danger" loading={reset.busy} onClick={() => void reset.run()}>Yes, reset password</Button>}
            </div>
            {reset.error && <p className="mt-2 text-sm text-bad">{reset.error}</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function TempPasswordModal({ info, onClose }: { info: { name: string; email: string; password: string } | null; onClose: () => void }) {
  const toast = useToast();
  const copy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.password);
      toast.success("Password copied");
    } catch {
      toast.error("Could not copy — select the password and copy it manually.");
    }
  };
  return (
    <Modal
      open={Boolean(info)}
      onClose={onClose}
      title="Temporary password"
      subtitle={info ? `${info.name} · ${info.email}` : undefined}
      footer={<Button variant="primary" onClick={onClose}>Done — I have saved it</Button>}
    >
      {info && (
        <div className="flex flex-col gap-4">
          <Notice tone="warn">This password is shown only once. Give it to {info.name || "the user"} privately (not in a group chat) and ask them to change it after their first sign-in.</Notice>
          <div className="flex items-center gap-2">
            <code className="flex-1 select-all rounded-lg border border-line bg-canvas px-4 py-3 font-mono text-lg tracking-wide">{info.password}</code>
            <Button icon={<Copy className="size-4" />} onClick={() => void copy()}>Copy</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function PermissionEditor({ staff, mode, onClose, onSaved }: { staff: StaffRow | null; mode: EditMode; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [sel, setSel] = useState<Set<Permission>>(new Set());
  const [confirmRestore, setConfirmRestore] = useState(false);
  useEffect(() => { if (staff) { setSel(new Set(staff.perms)); setConfirmRestore(false); } }, [staff]);

  const toggle = (p: Permission, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n; });
  const save = useSubmit(async () => {
    if (!staff) return;
    if (mode === "limit") {
      throwIfError(await supabase.rpc("pos_set_admin_limited", { p_user_id: staff.id, p_limited: true, p_permissions: [...sel] }));
      toast.success(`${staff.full_name ?? "Administrator"} is now a limited administrator`);
    } else {
      throwIfError(await supabase.rpc("pos_set_user_permissions", { p_user_id: staff.id, p_permissions: [...sel] }));
      toast.success(`Permissions saved for ${staff.full_name ?? "staff member"}`);
    }
    onSaved();
  });
  const restore = useSubmit(async () => {
    if (!staff) return;
    throwIfError(await supabase.rpc("pos_set_admin_limited", { p_user_id: staff.id, p_limited: false }));
    toast.success(`${staff.full_name ?? "Administrator"} has full access again`);
    onSaved();
  });
  const title = mode === "limit" ? `Limit administrator · ${staff?.full_name ?? ""}` : `POS permissions · ${staff?.full_name ?? ""}`;
  const subtitle = staff?.status !== "active"
    ? "This account is disabled, so it cannot sign in to the POS."
    : mode === "limit"
      ? "Tick only what this administrator may do in the POS. Everything else is blocked, including Staff & Permissions and Settings."
      : "Changes apply the next time this person signs in or refreshes.";

  return (
    <Modal
      open={Boolean(staff)}
      onClose={onClose}
      size="lg"
      title={title}
      subtitle={subtitle}
      footer={
        <>
          <div className="mr-auto flex flex-wrap gap-1.5">
            <span className="self-center text-xs text-muted">Presets:</span>
            {PERMISSION_PRESETS.map((p) => <Button key={p.name} size="sm" variant="ghost" onClick={() => setSel(new Set(p.permissions))}>{p.name}</Button>)}
            <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>None</Button>
          </div>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.busy} icon={mode === "limit" ? <Lock className="size-4" /> : undefined} onClick={() => void save.run()}>{mode === "limit" ? "Limit access" : "Save permissions"}</Button>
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
      {mode === "limit" && <div className="mt-4"><Notice tone="warn">On the website this person keeps administrator access. To remove that too, change their role to Staff in Account.</Notice></div>}
      {mode === "limited" && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-line p-3">
          <div>
            <div className="text-sm font-semibold">Restore full access</div>
            <div className="text-xs text-muted">This administrator gets every POS permission again.</div>
          </div>
          {!confirmRestore
            ? <Button size="sm" icon={<Unlock className="size-3.5" />} onClick={() => setConfirmRestore(true)}>Restore…</Button>
            : <Button size="sm" variant="danger" loading={restore.busy} onClick={() => void restore.run()}>Yes, give full access</Button>}
        </div>
      )}
      {save.error && <p className="mt-3 text-sm text-bad">{save.error}</p>}
      {restore.error && <p className="mt-3 text-sm text-bad">{restore.error}</p>}
    </Modal>
  );
}

/** Admin resets a forgotten password: the website makes a new temporary password, shown once. */
function ResetPasswordDialog({ user, onClose, onDone }: { user: StaffRow | null; onClose: () => void; onDone: (u: StaffRow, password: string) => void }) {
  const reset = useSubmit(async () => {
    if (!user) return;
    const res = await adminUsersRequest<{ temporaryPassword: string }>({ method: "PATCH", body: { id: user.id, action: "reset" } });
    onDone(user, res.temporaryPassword);
  });
  return (
    <ConfirmDialog
      open={Boolean(user)}
      title={`Reset password · ${user?.full_name ?? ""}`}
      message={<>A new temporary password is created for <b>{user?.email}</b>. Their old password stops working immediately. Give the new one to them privately; they will be asked to choose their own after signing in.</>}
      confirmLabel="Reset password"
      danger
      busy={reset.busy}
      error={reset.error}
      onConfirm={() => void reset.run()}
      onClose={onClose}
    />
  );
}
