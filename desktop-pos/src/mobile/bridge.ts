// Android (Capacitor) implementation of the window.ck bridge that Electron's preload provides
// on Windows. The rest of the app talks only to window.ck, so it runs unchanged on the phone.
//
// Security notes
// - The sign-in session is encrypted with an Android Keystore key (CkNative plugin, AES-GCM).
// - Settings hold only the Supabase URL and PUBLIC anon key (validated: a service-role key is
//   refused) plus display preferences.
// - Admin user management calls the website's /api/admin/users with the signed-in admin's
//   access token. Redirects are followed manually and only between the domain and its www. form.

import { App } from "@capacitor/app";
import { CapacitorHttp, registerPlugin } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Preferences } from "@capacitor/preferences";
import { Share } from "@capacitor/share";
import { validateConnection } from "../../shared/connection";
import { isAllowedExternalUrl } from "../../shared/external";
import { RELEASES_API, compareVersions, newestPosRelease, type ParsedRelease } from "../../shared/updates";
import type {
  AdminUsersRequest,
  AdminUsersResponse,
  AppInfo,
  CkBridge,
  DeviceSettings,
  IpcResult,
  PdfRequest,
  PrintRequest,
  SaveTextRequest,
  UpdateInfo,
} from "../../shared/ipc-types";

interface CkNativePlugin {
  secureGet(o: { key: string }): Promise<{ value: string | null }>;
  secureSet(o: { key: string; value: string }): Promise<void>;
  secureRemove(o: { key: string }): Promise<void>;
  printHtml(o: { html: string; jobName: string; mode: "receipt" | "a4" }): Promise<void>;
  openUrl(o: { url: string }): Promise<void>;
}
const CkNative = registerPlugin<CkNativePlugin>("CkNative");

const SETTINGS_KEY = "ck.deviceSettings";
const MAX_HTML = 2_000_000;
const SESSION_KEY_RE = /^sb-[a-z0-9-]{1,64}-auth-token(-code-verifier)?$/;
const WEBSITE_RE = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i;
const FILE_NAME_RE = /[^A-Za-z0-9._ -]+/g;

const defaults: DeviceSettings = {
  receiptPrinter: "",
  a4Printer: "",
  silentReceipt: false,
  receiptCopies: 1,
  theme: "light",
  registerId: "",
  sidebarCollapsed: false,
  supabaseUrl: "",
  supabaseAnonKey: "",
  websiteUrl: "https://ckmotors.lk",
};

const ok = <T>(data: T): IpcResult<T> => ({ ok: true, data });
const fail = (e: unknown): IpcResult<never> => ({ ok: false, error: (e as Error)?.message || "Unknown error" });

async function readSettings(): Promise<DeviceSettings> {
  try {
    const { value } = await Preferences.get({ key: SETTINGS_KEY });
    return { ...defaults, ...(value ? (JSON.parse(value) as Partial<DeviceSettings>) : {}) };
  } catch {
    return { ...defaults };
  }
}

/** Same rules as the Electron settings:set handler. */
function validatePatch(patch: Partial<DeviceSettings>): Partial<DeviceSettings> {
  const allowed = new Set(Object.keys(defaults));
  for (const k of Object.keys(patch)) if (!allowed.has(k)) throw new Error("Invalid request");
  const out: Partial<DeviceSettings> = { ...patch };
  const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  if ("receiptPrinter" in out && !str(out.receiptPrinter, 256)) throw new Error("Invalid request");
  if ("a4Printer" in out && !str(out.a4Printer, 256)) throw new Error("Invalid request");
  if ("registerId" in out && !str(out.registerId, 64)) throw new Error("Invalid request");
  if ("silentReceipt" in out && typeof out.silentReceipt !== "boolean") throw new Error("Invalid request");
  if ("sidebarCollapsed" in out && typeof out.sidebarCollapsed !== "boolean") throw new Error("Invalid request");
  if ("receiptCopies" in out && !(Number.isInteger(out.receiptCopies) && out.receiptCopies! >= 1 && out.receiptCopies! <= 5)) throw new Error("Invalid request");
  if ("theme" in out && !["light", "dark", "system"].includes(out.theme as string)) throw new Error("Invalid request");
  if ("websiteUrl" in out) {
    const w = String(out.websiteUrl ?? "").trim();
    if (w.length > 200 || !WEBSITE_RE.test(w)) throw new Error("Enter the website address like https://ckmotors.lk");
    out.websiteUrl = w.replace(/\/+$/, "");
  }
  if ("supabaseUrl" in out || "supabaseAnonKey" in out) {
    if (!("supabaseUrl" in out && "supabaseAnonKey" in out)) throw new Error("URL and key must be saved together");
    if (!str(out.supabaseUrl, 200) || !str(out.supabaseAnonKey, 2000)) throw new Error("Invalid request");
    if (!(out.supabaseUrl === "" && out.supabaseAnonKey === "")) {
      const err = validateConnection(out.supabaseUrl!, out.supabaseAnonKey!);
      if (err) throw new Error(err);
    }
  }
  return out;
}

function checkHtml(html: unknown): string {
  if (typeof html !== "string" || !html || html.length > MAX_HTML) throw new Error("Invalid request");
  return html;
}

async function printViaAndroid(html: string, mode: "receipt" | "a4", jobName: string) {
  // Opens Android's print screen: choose a printer (including Bluetooth/Wi-Fi printer apps
  // that add a print service) or "Save as PDF", then share the PDF from Files / WhatsApp.
  await CkNative.printHtml({ html: checkHtml(html), mode, jobName: jobName.replace(FILE_NAME_RE, "").slice(0, 80) || "CK Motors" });
}

async function websiteRequest(url: string, method: string, token: string, body?: unknown) {
  const res = await CapacitorHttp.request({
    url,
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    data: body,
    disableRedirects: true,
    connectTimeout: 20_000,
    readTimeout: 20_000,
    responseType: "text",
  });
  return res;
}

async function callWebsiteUsersApi(req: AdminUsersRequest): Promise<AdminUsersResponse> {
  if (!req || typeof req.accessToken !== "string" || !/^[A-Za-z0-9._-]{20,4096}$/.test(req.accessToken)) throw new Error("Invalid request");
  if (!["GET", "POST", "PATCH"].includes(req.method)) throw new Error("Invalid request");
  const base = (await readSettings()).websiteUrl.trim().replace(/\/+$/, "");
  if (!WEBSITE_RE.test(base)) throw new Error("Set the website address in Settings → This computer.");
  let url = new URL("/api/admin/users", base);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const allowedHosts = new Set([host, `www.${host}`]);
  const body = "body" in req ? req.body : undefined;
  for (let hop = 0; hop < 3; hop++) {
    const res = await websiteRequest(url.toString(), req.method, req.accessToken, body);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.Location ?? res.headers?.location;
      if (!loc) throw new Error("The website redirected without an address.");
      const next = new URL(loc, url);
      if (next.protocol !== "https:" || !allowedHosts.has(next.hostname.toLowerCase())) {
        throw new Error(`The website redirected to an unexpected address (${next.host}). Check the website address in Settings.`);
      }
      url = new URL("/api/admin/users", next.origin);
      continue;
    }
    let parsed: unknown = res.data;
    if (typeof parsed === "string") {
      if (parsed.length > 2_000_000) throw new Error("The website answer was too large.");
      try {
        parsed = JSON.parse(parsed);
      } catch {
        parsed = null;
      }
    }
    if (parsed === null || typeof parsed !== "object") {
      throw new Error(`The website did not answer as expected (HTTP ${res.status}). Check the website address in Settings and that the website has been redeployed with POS support.`);
    }
    return { status: res.status, body: parsed };
  }
  throw new Error("The website redirected too many times. Check the website address in Settings.");
}

async function fetchRelease(): Promise<ParsedRelease | null> {
  const res = await CapacitorHttp.request({
    url: RELEASES_API,
    method: "GET",
    headers: { Accept: "application/vnd.github+json" },
    connectTimeout: 20_000,
    readTimeout: 20_000,
    responseType: "json",
  });
  if (res.status === 403 || res.status === 429) throw new Error("Too many update checks from this internet connection. Try again in an hour.");
  if (res.status !== 200) throw new Error(`Could not check for updates (HTTP ${res.status}).`);
  const data: unknown = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
  return newestPosRelease(data);
}

async function currentVersion(): Promise<string> {
  return (await App.getInfo().catch(() => null))?.version ?? "0.0.0";
}

export function createMobileBridge(): CkBridge {
  return {
    session: {
      async get(key) {
        if (!SESSION_KEY_RE.test(key)) throw new Error("Invalid request");
        return (await CkNative.secureGet({ key })).value ?? null;
      },
      async set(key, value) {
        if (!SESSION_KEY_RE.test(key) || typeof value !== "string" || value.length > 64_000) throw new Error("Invalid request");
        await CkNative.secureSet({ key, value });
      },
      async remove(key) {
        if (!SESSION_KEY_RE.test(key)) throw new Error("Invalid request");
        await CkNative.secureRemove({ key });
      },
    },
    print: {
      // Android chooses the printer in its own print screen.
      async listPrinters() {
        return ok([]);
      },
      async html(req: PrintRequest) {
        try {
          await printViaAndroid(req.html, req.mode === "receipt" ? "receipt" : "a4", req.mode === "receipt" ? "CK Motors receipt" : "CK Motors document");
          return ok(null);
        } catch (e) {
          return fail(e);
        }
      },
      async pdf(req: PdfRequest) {
        try {
          await printViaAndroid(req.html, req.mode === "receipt" ? "receipt" : "a4", String(req.defaultFileName ?? "").replace(/\.pdf$/i, ""));
          // The file is saved from Android's print screen ("Save as PDF"), so there is no path to report.
          return ok(null);
        } catch (e) {
          return fail(e);
        }
      },
    },
    file: {
      async saveText(req: SaveTextRequest) {
        try {
          if (typeof req.content !== "string" || req.content.length > 20_000_000) throw new Error("Invalid request");
          const name = String(req.defaultFileName ?? "export.csv").replace(FILE_NAME_RE, "").slice(0, 120) || "export.csv";
          const written = await Filesystem.writeFile({ path: name, data: req.content, directory: Directory.Cache, encoding: Encoding.UTF8 });
          await Share.share({ title: name, files: [written.uri] });
          return ok(name);
        } catch (e) {
          if (/cancel/i.test((e as Error)?.message ?? "")) return ok(null);
          return fail(e);
        }
      },
    },
    settings: {
      get: readSettings,
      async set(patch) {
        const next = { ...(await readSettings()), ...validatePatch(patch ?? {}) };
        await Preferences.set({ key: SETTINGS_KEY, value: JSON.stringify(next) });
        return next;
      },
    },
    adminUsers: {
      async request(req) {
        try {
          return ok(await callWebsiteUsersApi(req));
        } catch (e) {
          return fail(e);
        }
      },
    },
    app: {
      async info(): Promise<AppInfo> {
        const i = await App.getInfo().catch(() => null);
        return {
          name: i?.name ?? "CK Motors POS",
          version: i?.version ?? "",
          platform: "android",
          electron: "",
          chrome: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? "",
          userDataPath: "",
          logPath: "",
          encryptionAvailable: true,
        };
      },
      log(level, message) {
        const line = `[${level}] ${String(message).slice(0, 2000)}`;
        if (level === "error") console.error(line);
        else if (level === "warn") console.warn(line);
        else console.info(line);
      },
      async openLogsFolder() {
        /* no log folder on Android */
      },
      async openExternal(url) {
        try {
          if (!isAllowedExternalUrl(url, true)) throw new Error("This link cannot be opened.");
          await CkNative.openUrl({ url });
          return ok(null);
        } catch (e) {
          return fail(e);
        }
      },
    },
    updates: {
      async check() {
        try {
          const current = await currentVersion();
          const rel = await fetchRelease();
          const available = Boolean(rel && compareVersions(rel.version, current) > 0);
          const info: UpdateInfo = {
            current,
            latest: rel?.version ?? null,
            available,
            notes: rel?.notes ?? "",
            publishedAt: rel?.publishedAt ?? null,
            size: rel?.apk?.size ?? 0,
            canInstall: available && Boolean(rel?.apk),
          };
          return ok(info);
        } catch (e) {
          return fail(e);
        }
      },
      async install() {
        // Android does not let an app replace itself silently: the APK downloads in the
        // browser, then the user taps it to install (data and sign-in are kept).
        try {
          const rel = await fetchRelease();
          if (!rel?.apk) throw new Error("This release has no Android app.");
          if (!isAllowedExternalUrl(rel.apk.url, false)) throw new Error("Unexpected download address.");
          await CkNative.openUrl({ url: rel.apk.url });
          return ok(null);
        } catch (e) {
          return fail(e);
        }
      },
      onProgress() {
        return () => {};
      },
    },
  };
}

/** Android hardware back button: close an open dialog, else go back, else leave the app. */
export function installBackButton() {
  void App.addListener("backButton", ({ canGoBack }) => {
    if (document.querySelector("[role=dialog]")) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return;
    }
    if (document.body.dataset.drawerOpen === "1") {
      window.dispatchEvent(new CustomEvent("ck:close-drawer"));
      return;
    }
    if (canGoBack && location.hash && location.hash !== "#/" && history.length > 1) history.back();
    else void App.minimizeApp();
  });
}
