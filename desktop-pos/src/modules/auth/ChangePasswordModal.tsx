import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { useSubmit } from "@/hooks/useAsync";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Display";
import { Field, Input } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";

/** Lets the signed-in user replace their (temporary) password. */
export function ChangePasswordModal({ open, onClose, temporary }: { open: boolean; onClose: (changed: boolean) => void; temporary?: boolean }) {
  const { profile } = useAuth();
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  useEffect(() => { if (open) { setPw(""); setPw2(""); } }, [open]);

  const save = useSubmit(async () => {
    if (pw.length < 8) throw new Error("Use at least 8 characters.");
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new Error("Use both letters and numbers.");
    if (pw !== pw2) throw new Error("The two passwords do not match.");
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) throw new Error(error.message);
    if (profile?.must_change_password) {
      // Clear the website's "temporary password" flag. If the database does not allow it,
      // the password is still changed; an admin will just keep seeing the badge.
      await supabase.from("profiles").update({ must_change_password: false }).eq("id", profile.id);
    }
    toast.success("Your password has been changed");
    onClose(true);
  });

  return (
    <Modal
      open={open}
      onClose={() => onClose(false)}
      title="Change your password"
      subtitle={profile?.email ?? undefined}
      footer={<><Button onClick={() => onClose(false)}>{temporary ? "Later" : "Cancel"}</Button><Button variant="primary" icon={<KeyRound className="size-4" />} loading={save.busy} onClick={() => void save.run()}>Change password</Button></>}
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        {temporary && <Notice tone="warn">You signed in with a temporary password. Please choose your own password now.</Notice>}
        <Field label="New password" required hint="At least 8 characters, with letters and numbers"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="new-password" /></Field>
        <Field label="Repeat new password" required><Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></Field>
        {save.error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{save.error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
