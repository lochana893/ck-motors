import { useState } from "react";
import { KeyRound, PlugZap, ShieldAlert } from "lucide-react";
import logoUrl from "@/assets/ck-logo-full.png";
import { normalizeSupabaseUrl, validateConnection } from "../../../shared/connection";
import { Button } from "@/components/ui/Button";
import { deviceWord, isAndroidApp } from "@/lib/device";
import { Field, Input, Textarea } from "@/components/ui/Form";

/** First-run screen: connect this computer to the CK Motors Supabase project. */
export function ConnectionSetup() {
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    setError(null);
    const problem = validateConnection(url, key);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      // Reachability check with the public key only (no data is read).
      const res = await fetch(`${normalizeSupabaseUrl(url)}/auth/v1/settings`, { headers: { apikey: key.trim() } });
      if (res.status === 401 || res.status === 403) throw new Error("The project rejected this key. Check that you copied the anon public key of the correct project.");
      if (!res.ok) throw new Error(`The project answered with an error (${res.status}).`);
      await window.ck.settings.set({ supabaseUrl: url.trim(), supabaseAnonKey: key.trim() });
      window.location.reload();
    } catch (e) {
      const msg = (e as Error).message || "Could not reach the project.";
      setError(/fetch|network/i.test(msg) ? "Could not reach the project. Check the internet connection and the URL." : msg.replace(/^Error invoking remote method '[^']+': (ZodError: )?/, ""));
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-canvas p-8">
      <div className="w-full max-w-xl rounded-2xl border border-line bg-card p-8 shadow-sm">
        <img src={logoUrl} alt="CK Motors" className="h-16" />
        <h1 className="mt-6 text-xl font-semibold">Connect this {deviceWord()}</h1>
        <p className="mt-1 text-sm text-muted">
          Enter the CK Motors Supabase project URL and its <b>anon public</b> key (Supabase → Project Settings → API). This is done once per {deviceWord()}.
        </p>
        <form className="mt-6 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <Field label="Project URL" required><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxxxxxxxxxx.supabase.co" autoFocus spellCheck={false} /></Field>
          <Field label="Anon public key" required><Textarea rows={3} value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} className="font-mono text-xs" placeholder="eyJhbGciOi…" /></Field>
          <div className="flex gap-2 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <span>Never enter the <b>service_role</b> or secret key. The POS refuses them — staff sign in with their own accounts and the database rules decide what they can see.</span>
          </div>
          {error && <p className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{error}</p>}
          <Button type="submit" variant="primary" size="lg" loading={busy} icon={<PlugZap className="size-4" />}>Connect</Button>
        </form>
        <p className="mt-4 flex items-center gap-1.5 text-xs text-subtle"><KeyRound className="size-3.5" /> Saved on this {deviceWord()} only. Sign-in sessions are encrypted with {isAndroidApp() ? "the Android Keystore" : "Windows"}.</p>
      </div>
    </div>
  );
}
