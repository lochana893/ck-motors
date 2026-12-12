import { BrowserWindow, dialog, type WebContentsPrintOptions } from "electron";
import fs from "node:fs";
import type { PdfRequest, PrintMode, PrintRequest, PrinterInfo } from "../shared/ipc-types";
import { log } from "./logger";

// Documents are rendered in a hidden, sandboxed window from a data: URL. The HTML is built by
// the renderer with every user value escaped, and carries its own CSP that blocks scripts.

const RECEIPT_WIDTH_MICRONS = { "80": 80_000, "58": 58_000 } as const;
const A4 = { width: 210_000, height: 297_000 };

async function renderHidden(html: string): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true, // only used by main to measure height; page CSP blocks page scripts
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  return win;
}

async function contentHeightMicrons(win: BrowserWindow): Promise<number> {
  try {
    const px = (await win.webContents.executeJavaScript(
      "Math.ceil(document.documentElement.scrollHeight)",
      true,
    )) as number;
    // CSS px → microns (96 px per inch, 25 400 microns per inch) + 10 mm safety for cutter.
    return Math.max(80_000, Math.ceil((px * 25_400) / 96) + 10_000);
  } catch {
    return 297_000;
  }
}

async function paperWidth(win: BrowserWindow): Promise<number> {
  try {
    const v = (await win.webContents.executeJavaScript("document.body && document.body.dataset.paper", true)) as unknown;
    return v === "58" ? RECEIPT_WIDTH_MICRONS["58"] : RECEIPT_WIDTH_MICRONS["80"];
  } catch {
    return RECEIPT_WIDTH_MICRONS["80"];
  }
}

async function pageSizeFor(win: BrowserWindow, mode: PrintMode) {
  if (mode === "a4") return A4;
  return { width: await paperWidth(win), height: await contentHeightMicrons(win) };
}

export async function listPrinters(owner: BrowserWindow): Promise<PrinterInfo[]> {
  const printers = await owner.webContents.getPrintersAsync();
  return printers.map((p) => ({
    name: p.name,
    displayName: p.displayName || p.name,
    isDefault: Boolean((p as unknown as { isDefault?: boolean }).isDefault),
  }));
}

export async function printHtml(req: PrintRequest): Promise<void> {
  const win = await renderHidden(req.html);
  try {
    const pageSize = await pageSizeFor(win, req.mode);
    const options: WebContentsPrintOptions = {
      silent: Boolean(req.silent && req.deviceName),
      printBackground: true,
      deviceName: req.deviceName || undefined,
      copies: Math.min(Math.max(req.copies ?? 1, 1), 5),
      margins: { marginType: req.mode === "receipt" ? "none" : "default" },
      pageSize,
    };
    await new Promise<void>((resolve, reject) => {
      win.webContents.print(options, (success, failureReason) => {
        if (success || failureReason === "Print job canceled" || failureReason === "cancelled") {
          resolve();
        } else {
          reject(new Error(failureReason || "Printing failed"));
        }
      });
    });
  } finally {
    // Give the spooler a moment before destroying the source document.
    setTimeout(() => {
      if (!win.isDestroyed()) win.destroy();
    }, 1500);
  }
}

export async function saveHtmlAsPdf(owner: BrowserWindow, req: PdfRequest): Promise<string | null> {
  const safeName = req.defaultFileName.replace(/[^A-Za-z0-9 ._-]/g, "_").slice(0, 120) || "document.pdf";
  const choice = await dialog.showSaveDialog(owner, {
    title: "Save PDF",
    defaultPath: safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`,
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (choice.canceled || !choice.filePath) return null;

  const win = await renderHidden(req.html);
  try {
    const size = await pageSizeFor(win, req.mode);
    const data = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: { width: size.width / 25_400, height: size.height / 25_400 },
      margins: req.mode === "receipt" ? { top: 0, bottom: 0, left: 0, right: 0 } : { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    });
    fs.writeFileSync(choice.filePath, data);
    log("info", `PDF saved: ${choice.filePath}`);
    return choice.filePath;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}
