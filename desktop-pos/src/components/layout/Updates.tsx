import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, RefreshCw, Sparkles, X } from "lucide-react";
import type { UpdateInfo, UpdateProgress } from "../../../shared/ipc-types";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Display";
import { fmtDate } from "@/lib/format";
import { isAndroidApp } from "@/lib/device";

const LAST_CHECK_KEY = "ck.update.lastCheck";
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

function mb(bytes: number) {
  return bytes > 0 ? `${(bytes / 1048576).toFixed(1)} MB` : "";
}

/** Check / install state shared by the top banner and the Settings card. */
function useUpdater() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => window.ck.updates?.onProgress(setProgress), []);

  const check = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      if (!window.ck.updates) return null; // bridge without updates (never in shipped builds)
      const r = await window.ck.updates.check();
      if (r.ok) {
        setInfo(r.data);
        try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch { /* ignore */ }
      } else setError(r.error);
      return r.ok ? r.data : null;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setChecking(false);
    }
  }, []);

  const install = useCallback(async () => {
    setInstalling(true);
    setError(null);
    setProgress(null);
    const r = window.ck.updates ? await window.ck.updates.install() : { ok: false as const, error: "Updates are not available here." };
    if (!r.ok) {
      setError(r.error);
      setInstalling(false);
    } else if (isAndroidApp()) {
      setOpened(true);
      setInstalling(false);
    }
    // Windows: the installer closes and restarts the app, so the button stays busy.
  }, []);

  return { info, setInfo, checking, error, installing, progress, opened, check, install };
}

function ProgressBar({ progress }: { progress: UpdateProgress | null }) {
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;
  return (
    <div className="w-full">
      <div className="h-2 overflow-hidden rounded-full bg-card-2">
        <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${progress ? Math.max(pct, 3) : 3}%` }} />
      </div>
      <div className="mt-1 text-xs text-muted">
        {progress ? `Downloading… ${pct}% (${mb(progress.received)} of ${mb(progress.total)})` : "Starting download…"}
      </div>
    </div>
  );
}

function InstallHint({ android }: { android: boolean }) {
  return android ? (
    <p className="text-xs text-muted">The new app downloads in your browser. When it finishes, tap the file and press <b>Install</b> (Update). Your sign-in and settings stay.</p>
  ) : (
    <p className="text-xs text-muted">The app downloads the update, closes, installs it and opens again by itself (about a minute). Your settings and sign-in stay.</p>
  );
}

/** Thin bar at the top of the app when a newer version is published. Checks at start and every few hours. */
export function UpdateBanner() {
  const u = useUpdater();
  const [hidden, setHidden] = useState(false);
  const { check } = u;

  useEffect(() => {
    let last = 0;
    try { last = Number(localStorage.getItem(LAST_CHECK_KEY)) || 0; } catch { /* ignore */ }
    const wait = Date.now() - last > CHECK_EVERY_MS ? 8_000 : 60_000;
    const first = setTimeout(() => void check(), wait);
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [check]);

  if (hidden || !u.info?.available) return null;
  const android = isAndroidApp();
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-brand/30 bg-brand-50 px-4 py-2 text-sm text-ink dark:bg-brand/10" role="status">
      <Sparkles className="size-4 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <b>New version {u.info.latest} is ready.</b>{" "}
        <span className="text-muted">You have {u.info.current}.{u.info.size ? ` Download ${mb(u.info.size)}.` : ""}</span>
        {u.installing && !android && <div className="mt-1.5 max-w-md"><ProgressBar progress={u.progress} /></div>}
        {u.opened && <div className="mt-1 text-xs text-muted">Download started in the browser. Open the file when it finishes and press Install.</div>}
        {u.error && <div className="mt-1 text-xs text-bad">{u.error}</div>}
      </div>
      {u.info.canInstall ? (
        <Button size="sm" variant="primary" icon={<Download className="size-3.5" />} loading={u.installing} onClick={() => void u.install()}>
          {android ? "Download update" : "Update now"}
        </Button>
      ) : (
        <Button size="sm" onClick={() => void window.ck.app.openExternal("https://github.com/lochana893/ck-motors/releases")}>Open download page</Button>
      )}
      {!u.installing && (
        <button type="button" className="rounded p-1 text-muted hover:bg-card-2" aria-label="Later" title="Later" onClick={() => setHidden(true)}>
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

/** Settings → App updates */
export function UpdatesCard() {
  const u = useUpdater();
  const android = isAndroidApp();
  const [version, setVersion] = useState("");
  useEffect(() => {
    void window.ck.app.info().then((i) => setVersion(i.version)).catch(() => setVersion(""));
  }, []);

  return (
    <Card title="App updates" subtitle="New versions are published by CK Motors. The app checks by itself every few hours.">
      <div className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span>This {android ? "phone" : "computer"} has version <b>{version || "…"}</b></span>
          <Button size="sm" icon={<RefreshCw className="size-3.5" />} loading={u.checking} disabled={u.installing} onClick={() => void u.check()}>Check for updates</Button>
        </div>
        {u.info && !u.info.available && (
          <div className="flex items-center gap-2 text-ok"><CheckCircle2 className="size-4" /> You have the newest version{u.info.latest ? ` (${u.info.latest})` : ""}.</div>
        )}
        {u.info?.available && (
          <div className="flex flex-col gap-2 rounded-lg border border-brand/30 bg-brand-50 p-3 dark:bg-brand/10">
            <div className="font-semibold">Version {u.info.latest} is available{u.info.publishedAt ? ` (published ${fmtDate(u.info.publishedAt)})` : ""}.</div>
            {u.info.notes && <pre className="max-h-40 overflow-auto font-sans text-xs whitespace-pre-wrap text-muted">{u.info.notes}</pre>}
            {u.installing && !android && <ProgressBar progress={u.progress} />}
            {u.opened && <div className="text-xs text-ok">Download started in the browser. Open the file when it finishes and press Install.</div>}
            <div className="flex flex-wrap items-center gap-2">
              {u.info.canInstall ? (
                <Button variant="primary" icon={<Download className="size-4" />} loading={u.installing} onClick={() => void u.install()}>
                  {android ? "Download update" : `Update now${u.info.size ? ` (${mb(u.info.size)})` : ""}`}
                </Button>
              ) : (
                <Button onClick={() => void window.ck.app.openExternal("https://github.com/lochana893/ck-motors/releases")}>Open download page</Button>
              )}
            </div>
            <InstallHint android={android} />
          </div>
        )}
        {u.error && <div className="rounded-md bg-bad-bg px-3 py-2 text-bad">{u.error}</div>}
      </div>
    </Card>
  );
}
