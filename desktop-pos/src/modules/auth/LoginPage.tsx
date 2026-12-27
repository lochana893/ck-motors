import { DEV_CREDIT } from "@/print/documents";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ExternalLink, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import logoUrl from "@/assets/ck-logo-full.png";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import { deviceWord } from "@/lib/device";
import { Field, Input } from "@/components/ui/Form";

const schema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(6, "Password is too short"),
});
type FormValues = z.infer<typeof schema>;

export function LoginPage({ version }: { version: string }) {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [forgot, setForgot] = useState(false);
  const websiteUrl = useWebsiteUrl();
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await signIn(v.email, v.password);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <div className="flex h-full">
      <div className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-side p-12 text-white lg:flex">
        <div className="absolute -top-40 -right-40 size-[520px] rounded-full bg-brand/20 blur-3xl" />
        <div className="absolute -bottom-48 -left-32 size-[460px] rounded-full bg-navy/40 blur-3xl" />
        <div className="relative">
          <div className="text-xs font-semibold tracking-[0.3em] text-white/50 uppercase">CK Motors Vehicle Service Center</div>
          <h1 className="mt-6 text-4xl leading-tight font-bold">
            Point of Sale &<br />Workshop Management
          </h1>
          <p className="mt-4 max-w-md text-white/60">Billing, cash register, job cards, spare parts, purchasing and finance — connected to the CK Motors system in real time.</p>
        </div>
        <div className="relative grid grid-cols-3 gap-4 text-sm">
          {[["Billing", "Fast keyboard POS"], ["Workshop", "Job cards & service records"], ["Finance", "Cash, expenses, reports"]].map(([t, d]) => (
            <div key={t} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="font-semibold">{t}</div>
              <div className="mt-1 text-xs text-white/50">{d}</div>
            </div>
          ))}
        </div>
        <div className="relative text-xs text-white/40">Imbulgoda, Akuressa · Sri Lanka</div>
      </div>

      <div className="flex flex-1 items-center justify-center bg-canvas p-8">
        <div className="w-full max-w-sm">
          <img src={logoUrl} alt="CK Motors — Drive with confidence" className="mx-auto mb-8 w-64 rounded-lg bg-white p-2" />
          <div className="rounded-2xl border border-line bg-card p-7 shadow-sm">
            <h2 className="text-lg font-semibold">Staff sign in</h2>
            <p className="mt-1 text-sm text-muted">Use your CK Motors admin or staff account.</p>
            <form className="mt-6 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
              <Field label="Email" error={formState.errors.email?.message}>
                <div className="relative">
                  <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
                  <Input type="email" autoComplete="username" autoFocus className="h-11 pl-9" invalid={!!formState.errors.email} {...register("email")} />
                </div>
              </Field>
              <Field label="Password" error={formState.errors.password?.message}>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
                  <Input type={show ? "text" : "password"} autoComplete="current-password" className="h-11 pr-10 pl-9" invalid={!!formState.errors.password} {...register("password")} />
                  <button type="button" onClick={() => setShow((s) => !s)} className="absolute top-1/2 right-3 -translate-y-1/2 text-subtle hover:text-ink" aria-label={show ? "Hide password" : "Show password"}>
                    {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </Field>
              {error && <div className="rounded-md bg-bad-bg px-3 py-2 text-sm text-bad" role="alert">{error}</div>}
              <Button type="submit" variant="primary" size="lg" loading={formState.isSubmitting} className="mt-1 w-full">Sign in</Button>
            </form>
            <button type="button" onClick={() => setForgot((f) => !f)} className="mt-4 flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
              <KeyRound className="size-3.5" /> Forgot password?
            </button>
            {forgot && (
              <div className="mt-3 rounded-lg border border-line bg-card-2 p-3 text-sm text-muted">
                <p><b className="text-ink">Staff:</b> ask an administrator. They can reset it in <b>Staff &amp; Permissions → Reset password</b> and give you a temporary password.</p>
                <p className="mt-2"><b className="text-ink">Administrators:</b> reset it by email on the website, or ask another administrator.</p>
                <a href={`${websiteUrl}/forgot-password`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 font-medium text-brand hover:underline">
                  Open the website reset page <ExternalLink className="size-3.5" />
                </a>
              </div>
            )}
          </div>
          <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-subtle">
            <ShieldCheck className="size-3.5" /> Session encrypted on this {deviceWord()} · v{version}
          </p>
          <p className="mt-1 text-center text-[11px] text-subtle">{DEV_CREDIT}</p>
        </div>
      </div>
    </div>
  );
}

/** Website address from this device's settings (default https://ckmotors.lk). */
function useWebsiteUrl() {
  const [url, setUrl] = useState("https://ckmotors.lk");
  useEffect(() => {
    void window.ck.settings.get().then((d) => { if (/^https:\/\//.test(d.websiteUrl)) setUrl(d.websiteUrl.replace(/\/+$/, "")); }).catch(() => {});
  }, []);
  return url;
}
