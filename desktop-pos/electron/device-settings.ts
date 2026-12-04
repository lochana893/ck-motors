import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { DeviceSettings } from "../shared/ipc-types";

// Per-computer preferences (printers, theme, chosen register, Supabase URL + public anon key).
// Nothing here is secret: the anon key is public by design and RLS protects the data.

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

function file() {
  return path.join(app.getPath("userData"), "device-settings.json");
}

export function readDeviceSettings(): DeviceSettings {
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), "utf8")) as Partial<DeviceSettings>;
    return { ...defaults, ...parsed };
  } catch {
    return { ...defaults };
  }
}

export function writeDeviceSettings(patch: Partial<DeviceSettings>): DeviceSettings {
  const next = { ...readDeviceSettings(), ...patch };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2), "utf8");
  return next;
}
