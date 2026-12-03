import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 5 * 1024 * 1024;

export function logFilePath(): string {
  return path.join(app.getPath("userData"), "logs", "ck-motors-pos.log");
}

function rotateIfNeeded(file: string) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) {
      fs.renameSync(file, file + ".1");
    }
  } catch {
    // file does not exist yet
  }
}

// Strip anything that looks like a JWT or key before it reaches disk.
function redact(message: string): string {
  return message
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[redacted-token]")
    .replace(/("?(access_token|refresh_token|password|apikey)"?\s*[:=]\s*)"[^"]*"/gi, '$1"[redacted]"');
}

export function log(level: "info" | "warn" | "error", message: string) {
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${redact(message).slice(0, 4000)}\n`;
  try {
    const file = logFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    rotateIfNeeded(file);
    fs.appendFileSync(file, line, "utf8");
  } catch {
    // Logging must never crash the app.
  }
  if (!app.isPackaged) {
    process.stdout.write(line);
  }
}
