import { BrowserWindow, app, dialog, ipcMain, net, safeStorage, shell, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { normalizeSupabaseUrl, validateConnection } from "../shared/connection";
import type { AdminUsersResponse, IpcResult } from "../shared/ipc-types";
import { readDeviceSettings, writeDeviceSettings } from "./device-settings";
import { log, logFilePath } from "./logger";
import { listPrinters, printHtml, saveHtmlAsPdf } from "./printing";
import { secureGet, secureRemove, secureSet } from "./secure-store";
import { checkForUpdate, installUpdate } from "./updater";
import { isAllowedExternalUrl } from "../shared/external";

// Every channel validates its input with zod and only answers the app's own window.

const MAX_HTML = 2_000_000;
// Website base address only (no path): https://ckmotors.lk or https://www.ckmotors.lk
const WEBSITE_RE = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i;
const sessionKey = z.string().regex(/^sb-[a-z0-9-]{1,64}-auth-token(-code-verifier)?$/);
const printMode = z.enum(["receipt", "a4"]);
const printRequest = z.object({
  html: z.string().min(1).max(MAX_HTML),
  mode: printMode,
  deviceName: z.string().max(256).optional(),
  silent: z.boolean().optional(),
  copies: z.number().int().min(1).max(5).optional(),
});
const pdfRequest = z.object({
  html: z.string().min(1).max(MAX_HTML),
  mode: printMode,
  defaultFileName: z.string().min(1).max(160),
});
const saveTextRequest = z.object({
  content: z.string().max(20_000_000),
  defaultFileName: z.string().min(1).max(160),
  filters: z.array(z.object({ name: z.string().max(40), extensions: z.array(z.string().regex(/^[a-z0-9]{1,6}$/)).max(5) })).max(5),
});
const settingsPatch = z
  .object({
    receiptPrinter: z.string().max(256),
    a4Printer: z.string().max(256),
    silentReceipt: z.boolean(),
    receiptCopies: z.number().int().min(1).max(5),
    theme: z.enum(["light", "dark", "system"]),
    registerId: z.string().max(64),
    sidebarCollapsed: z.boolean(),
    supabaseUrl: z.string().max(200),
    supabaseAnonKey: z.string().max(2000),
    websiteUrl: z.string().trim().max(200).regex(WEBSITE_RE, "Enter the website address like https://ckmotors.lk").transform((u) => u.replace(/\/+$/, "")),
  })
  .partial()
  .strict()
  .superRefine((v, ctx) => {
    // URL and key are always saved together; an empty pair clears the connection.
    if (v.supabaseUrl === undefined && v.supabaseAnonKey === undefined) return;
    if (v.supabaseUrl === undefined || v.supabaseAnonKey === undefined) {
      ctx.addIssue({ code: "custom", message: "URL and key must be saved together" });
      return;
    }
    if (v.supabaseUrl === "" && v.supabaseAnonKey === "") return;
    const err = validateConnection(v.supabaseUrl, v.supabaseAnonKey);
    if (err) ctx.addIssue({ code: "custom", message: err });
  })
  .transform((v) => (v.supabaseUrl ? { ...v, supabaseUrl: normalizeSupabaseUrl(v.supabaseUrl), supabaseAnonKey: v.supabaseAnonKey!.trim() } : v));
const logLevel = z.enum(["info", "warn", "error"]);

// Admin user management is forwarded to the website's /api/admin/users, which holds the
// service-role key on the server. The POS only sends the signed-in admin's access token.
const accessToken = z.string().max(4096).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
const userRole = z.enum(["admin", "staff"]);
const fullName = z.string().trim().min(1).max(120);
const phone = z.string().trim().max(30);
const adminUsersRequest = z.union([
  z.object({ accessToken, method: z.literal("GET") }).strict(),
  z.object({
    accessToken,
    method: z.literal("POST"),
    body: z.object({ full_name: fullName, email: z.string().trim().toLowerCase().max(254).email(), phone: phone.optional(), role: userRole }).strict(),
  }).strict(),
  z.object({ accessToken, method: z.literal("PATCH"), body: z.object({ id: z.string().uuid(), action: z.literal("reset") }).strict() }).strict(),
  z.object({
    accessToken,
    method: z.literal("PATCH"),
    body: z.object({ id: z.string().uuid(), action: z.literal("update").optional(), full_name: fullName, phone, role: userRole, status: z.enum(["active", "disabled"]) }).strict(),
  }).strict(),
]);

// One HTTPS request through Chromium's network stack (system proxy and certificates).
// Redirects are never followed automatically: the caller checks the target first, so the
// access token is only ever sent to the configured website.
function websiteRequest(url: URL, method: string, token: string, body?: string): Promise<{ status: number; text: string } | { redirectTo: string }> {
  return new Promise((resolve, reject) => {
    const request = net.request({ method, url: url.toString(), redirect: "manual", useSessionCookies: false, credentials: "omit" });
    request.setHeader("Authorization", `Bearer ${token}`);
    request.setHeader("Accept", "application/json");
    if (body) request.setHeader("Content-Type", "application/json");
    const timer = setTimeout(() => {
      request.abort();
      reject(new Error("The website did not answer in time. Check the internet connection."));
    }, 20_000);
    request.on("redirect", (_status, _method, redirectUrl) => {
      clearTimeout(timer);
      request.abort();
      resolve({ redirectTo: redirectUrl });
    });
    request.on("response", (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > 2_000_000) {
          request.abort();
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        clearTimeout(timer);
        resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString("utf8") });
      });
      response.on("error", (e: Error) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    request.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    request.end(body);
  });
}

async function callWebsiteUsersApi(req: z.infer<typeof adminUsersRequest>): Promise<AdminUsersResponse> {
  const base = readDeviceSettings().websiteUrl.trim().replace(/\/+$/, "");
  if (!WEBSITE_RE.test(base)) throw new Error("Set the website address in Settings → This computer.");
  let url = new URL("/api/admin/users", base);
  // Allow only https redirects between the bare domain and its www. form (same site).
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const allowedHosts = new Set([host, `www.${host}`]);
  const body = "body" in req ? JSON.stringify(req.body) : undefined;
  for (let hop = 0; hop < 3; hop++) {
    const res = await websiteRequest(url, req.method, req.accessToken, body);
    if ("redirectTo" in res) {
      const next = new URL(res.redirectTo, url);
      if (next.protocol !== "https:" || !allowedHosts.has(next.hostname.toLowerCase())) {
        throw new Error(`The website redirected to an unexpected address (${next.host}). Check the website address in Settings.`);
      }
      url = new URL("/api/admin/users", next.origin);
      continue;
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(res.text);
    } catch {
      parsed = null;
    }
    if (parsed === null || typeof parsed !== "object") {
      throw new Error(`The website did not answer as expected (HTTP ${res.status}). Check the website address in Settings and that the website has been redeployed with POS support.`);
    }
    return { status: res.status, body: parsed };
  }
  throw new Error("The website redirected too many times. Check the website address in Settings.");
}

let mainWindow: BrowserWindow | null = null;

export function setMainWindow(win: BrowserWindow) {
  mainWindow = win;
}

function assertTrustedSender(event: IpcMainInvokeEvent | Electron.IpcMainEvent) {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Untrusted IPC sender");
  }
}

function errorResult(error: unknown): IpcResult<never> {
  const message = error instanceof z.ZodError ? "Invalid request" : (error as Error)?.message || "Unknown error";
  log("error", `IPC error: ${message}`);
  return { ok: false, error: message };
}

export function registerIpc() {
  ipcMain.handle("session:get", (event, key: unknown) => {
    assertTrustedSender(event);
    return secureGet(sessionKey.parse(key));
  });
  ipcMain.handle("session:set", (event, key: unknown, value: unknown) => {
    assertTrustedSender(event);
    secureSet(sessionKey.parse(key), z.string().max(64_000).parse(value));
  });
  ipcMain.handle("session:remove", (event, key: unknown) => {
    assertTrustedSender(event);
    secureRemove(sessionKey.parse(key));
  });

  ipcMain.handle("print:list", async (event) => {
    assertTrustedSender(event);
    try {
      return { ok: true, data: await listPrinters(mainWindow!) };
    } catch (error) {
      return errorResult(error);
    }
  });
  ipcMain.handle("print:html", async (event, req: unknown) => {
    assertTrustedSender(event);
    try {
      await printHtml(printRequest.parse(req));
      return { ok: true, data: null };
    } catch (error) {
      return errorResult(error);
    }
  });
  ipcMain.handle("print:pdf", async (event, req: unknown) => {
    assertTrustedSender(event);
    try {
      return { ok: true, data: await saveHtmlAsPdf(mainWindow!, pdfRequest.parse(req)) };
    } catch (error) {
      return errorResult(error);
    }
  });

  ipcMain.handle("file:saveText", async (event, req: unknown) => {
    assertTrustedSender(event);
    try {
      const parsed = saveTextRequest.parse(req);
      const safeName = parsed.defaultFileName.replace(/[^A-Za-z0-9 ._-]/g, "_");
      const choice = await dialog.showSaveDialog(mainWindow!, { defaultPath: safeName, filters: parsed.filters });
      if (choice.canceled || !choice.filePath) return { ok: true, data: null };
      // UTF-8 BOM so Excel shows Sinhala text correctly in CSV files.
      const content = choice.filePath.toLowerCase().endsWith(".csv") ? "﻿" + parsed.content : parsed.content;
      fs.writeFileSync(choice.filePath, content, "utf8");
      return { ok: true, data: choice.filePath };
    } catch (error) {
      return errorResult(error);
    }
  });

  ipcMain.handle("settings:get", (event) => {
    assertTrustedSender(event);
    return readDeviceSettings();
  });
  ipcMain.handle("settings:set", (event, patch: unknown) => {
    assertTrustedSender(event);
    return writeDeviceSettings(settingsPatch.parse(patch));
  });

  ipcMain.handle("admin:users", async (event, req: unknown) => {
    assertTrustedSender(event);
    try {
      const parsed = adminUsersRequest.parse(req);
      log("info", `Admin users request: ${parsed.method}${"body" in parsed && "action" in parsed.body && parsed.body.action === "reset" ? " (password reset)" : ""}`);
      return { ok: true, data: await callWebsiteUsersApi(parsed) };
    } catch (error) {
      return errorResult(error);
    }
  });

  ipcMain.handle("app:info", (event) => {
    assertTrustedSender(event);
    return {
      name: app.getName(),
      version: app.getVersion(),
      platform: `${process.platform} ${process.arch}`,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      userDataPath: app.getPath("userData"),
      logPath: logFilePath(),
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
    };
  });
  ipcMain.handle("app:openLogs", async (event) => {
    assertTrustedSender(event);
    await shell.openPath(path.dirname(logFilePath()));
  });
  ipcMain.handle("app:openExternal", async (event, url: unknown) => {
    assertTrustedSender(event);
    try {
      if (!isAllowedExternalUrl(url, false)) throw new Error("This link cannot be opened.");
      await shell.openExternal(url);
      return { ok: true, data: null };
    } catch (error) {
      return errorResult(error);
    }
  });
  ipcMain.handle("updates:check", async (event) => {
    assertTrustedSender(event);
    try {
      return { ok: true, data: await checkForUpdate() };
    } catch (error) {
      return errorResult(error);
    }
  });
  ipcMain.handle("updates:install", async (event) => {
    assertTrustedSender(event);
    try {
      await installUpdate(mainWindow!);
      return { ok: true, data: null };
    } catch (error) {
      return errorResult(error);
    }
  });
  ipcMain.on("app:log", (event, level: unknown, message: unknown) => {
    try {
      assertTrustedSender(event);
      log(logLevel.parse(level), `[renderer] ${z.string().max(4000).parse(message)}`);
    } catch {
      // ignore malformed log calls
    }
  });
}
