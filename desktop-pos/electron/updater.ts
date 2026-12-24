// App updates for Windows, from GitHub releases of lochana893/ck-motors (see shared/updates.ts).
// The installer is downloaded over HTTPS, its size and SHA-256 (when GitHub lists one) are
// checked, then it runs silently with /RELAUNCH: it closes this app, replaces the program
// files (settings and sign-in in %APPDATA% are kept) and starts the new version.
import { app, net, type BrowserWindow } from "electron";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RELEASES_API, compareVersions, newestPosRelease, type ParsedRelease } from "../shared/updates";
import type { UpdateInfo } from "../shared/ipc-types";
import { log } from "./logger";

const MAX_INSTALLER = 400 * 1024 * 1024;
const DOWNLOAD_HOSTS = new Set(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
let installing = false;

async function fetchRelease(): Promise<ParsedRelease | null> {
  const res = await net.fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "CK-Motors-POS" },
    credentials: "omit",
  });
  if (res.status === 403 || res.status === 429) throw new Error("Too many update checks from this internet connection. Try again in an hour.");
  if (!res.ok) throw new Error(`Could not check for updates (HTTP ${res.status}).`);
  return newestPosRelease(await res.json());
}

function canInstallHere(): boolean {
  return process.platform === "win32" && app.isPackaged;
}

export async function checkForUpdate(): Promise<UpdateInfo> {
  const current = app.getVersion();
  const rel = await fetchRelease();
  const available = Boolean(rel && compareVersions(rel.version, current) > 0);
  return {
    current,
    latest: rel?.version ?? null,
    available,
    notes: rel?.notes ?? "",
    publishedAt: rel?.publishedAt ?? null,
    size: rel?.exe?.size ?? 0,
    canInstall: available && canInstallHere() && Boolean(rel?.exe),
  };
}

export async function installUpdate(win: BrowserWindow): Promise<void> {
  if (installing) throw new Error("The update is already downloading.");
  if (!canInstallHere()) throw new Error("Automatic install works in the installed Windows app only.");
  installing = true;
  try {
    const rel = await fetchRelease();
    if (!rel || compareVersions(rel.version, app.getVersion()) <= 0) throw new Error("You already have the newest version.");
    if (!rel.exe) throw new Error("This release has no Windows installer.");
    const res = await net.fetch(rel.exe.url, { headers: { "User-Agent": "CK-Motors-POS" }, credentials: "omit" });
    const finalHost = new URL(res.url || rel.exe.url).hostname.toLowerCase();
    if (!DOWNLOAD_HOSTS.has(finalHost)) throw new Error(`The download came from an unexpected address (${finalHost}).`);
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}).`);
    const total = Number(res.headers.get("content-length")) || rel.exe.size || 0;
    if (total > MAX_INSTALLER) throw new Error("The installer is larger than expected.");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ck-pos-update-"));
    const file = path.join(dir, `CK-Motors-POS-Setup-${rel.version}.exe`);
    const out = fs.createWriteStream(file);
    const hash = crypto.createHash("sha256");
    let received = 0;
    let lastSent = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > MAX_INSTALLER) throw new Error("The installer is larger than expected.");
        hash.update(value);
        if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()));
        const now = Date.now();
        if (now - lastSent > 250) {
          lastSent = now;
          if (!win.isDestroyed()) win.webContents.send("updates:progress", { received, total });
        }
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()));
    }
    if (!win.isDestroyed()) win.webContents.send("updates:progress", { received, total: total || received });
    if (rel.exe.size && received !== rel.exe.size) throw new Error("The download was incomplete. Please try again.");
    const digest = hash.digest("hex");
    if (rel.exe.sha256 && digest !== rel.exe.sha256) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new Error("The downloaded installer failed its safety check and was deleted. Please try again.");
    }
    log("info", `Update ${rel.version} downloaded (${received} bytes, sha256 ${digest}${rel.exe.sha256 ? ", verified" : ""}); starting installer`);
    const child = spawn(file, ["/S", "/RELAUNCH"], { detached: true, stdio: "ignore", windowsHide: false });
    child.unref();
    setTimeout(() => app.quit(), 600);
  } finally {
    installing = false;
  }
}
