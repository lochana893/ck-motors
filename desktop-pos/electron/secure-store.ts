import { app, safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log } from "./logger";

// Supabase auth session storage, encrypted with the OS keychain (DPAPI on Windows).
// If OS encryption is unavailable the session is kept in memory only (user signs in each launch),
// so tokens are never written to disk in plain text.

const memoryFallback = new Map<string, string>();

function storeDir() {
  return path.join(app.getPath("userData"), "secure");
}

function fileFor(key: string) {
  // key is validated by the IPC layer; hash-free mapping keeps it debuggable.
  return path.join(storeDir(), `${key}.bin`);
}

export function secureGet(key: string): string | null {
  if (!safeStorage.isEncryptionAvailable()) {
    return memoryFallback.get(key) ?? null;
  }
  try {
    const buf = fs.readFileSync(fileFor(key));
    return safeStorage.decryptString(buf);
  } catch {
    return null;
  }
}

export function secureSet(key: string, value: string) {
  if (!safeStorage.isEncryptionAvailable()) {
    memoryFallback.set(key, value);
    return;
  }
  try {
    fs.mkdirSync(storeDir(), { recursive: true });
    const tmp = fileFor(key) + ".tmp";
    fs.writeFileSync(tmp, safeStorage.encryptString(value), { mode: 0o600 });
    fs.renameSync(tmp, fileFor(key));
  } catch (error) {
    log("error", `secureSet failed: ${(error as Error).message}`);
  }
}

export function secureRemove(key: string) {
  memoryFallback.delete(key);
  try {
    fs.rmSync(fileFor(key), { force: true });
  } catch (error) {
    log("warn", `secureRemove failed: ${(error as Error).message}`);
  }
}
