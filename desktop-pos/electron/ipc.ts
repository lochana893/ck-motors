import { BrowserWindow, app, dialog, ipcMain, safeStorage, shell, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { normalizeSupabaseUrl, validateConnection } from "../shared/connection";
import type { IpcResult } from "../shared/ipc-types";
import { readDeviceSettings, writeDeviceSettings } from "./device-settings";
import { log, logFilePath } from "./logger";
import { listPrinters, printHtml, saveHtmlAsPdf } from "./printing";
import { secureGet, secureRemove, secureSet } from "./secure-store";

// Every channel validates its input with zod and only answers the app's own window.

const MAX_HTML = 2_000_000;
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
  ipcMain.on("app:log", (event, level: unknown, message: unknown) => {
    try {
      assertTrustedSender(event);
      log(logLevel.parse(level), `[renderer] ${z.string().max(4000).parse(message)}`);
    } catch {
      // ignore malformed log calls
    }
  });
}
