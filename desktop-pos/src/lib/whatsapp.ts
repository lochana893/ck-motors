// WhatsApp / phone helpers for reminders. Messages open in the WhatsApp app (or WhatsApp
// Web on the computer) with the text filled in; the user presses Send there. Nothing is sent
// automatically and no SMS gateway or paid service is used.
import { isAndroidApp } from "./device";

/** Sri Lankan numbers in international form without "+": 0771234567 → 94771234567. */
export function waNumber(phone: string | null | undefined): string | null {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = "94" + d.slice(1);
  else if (d.length === 9 && d.startsWith("7")) d = "94" + d;
  if (d.length < 9 || d.length > 15) return null;
  return d;
}

/** Fills {name}, {vehicle} … placeholders. Unknown placeholders are left as they are. */
export function fillTemplate(template: string, vars: Record<string, string | number | null | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (all, key: string) => {
    const v = vars[key];
    return v === undefined || v === null || v === "" ? (key in vars ? "" : all) : String(v);
  }).replace(/[ \t]+\n/g, "\n").trim();
}

export async function openWhatsApp(phone: string | null | undefined, text: string): Promise<string | null> {
  const n = waNumber(phone);
  if (!n) return "This customer has no valid phone number.";
  const r = await window.ck.app.openExternal(`https://wa.me/${n}?text=${encodeURIComponent(text.slice(0, 1500))}`);
  return r.ok ? null : r.error;
}

export function canCall(): boolean {
  return isAndroidApp();
}

export async function callPhone(phone: string | null | undefined): Promise<string | null> {
  const n = waNumber(phone);
  if (!n) return "This customer has no valid phone number.";
  const r = await window.ck.app.openExternal(`tel:+${n}`);
  return r.ok ? null : r.error;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ saved message texts
// Kept on this device (each computer / phone can word its messages its own way).

export type TemplateKey = "service" | "payment";

export const DEFAULT_TEMPLATES: Record<TemplateKey, string> = {
  service:
    "ආයුබෝවන් {name},\nඔබගේ {vehicle} ({reg}) වාහනයේ ඊළඟ සර්විස් එක {due} දිනට නියමිතයි.{km}\nවේලාවක් වෙන් කරගන්න {phone} අමතන්න.\n\nDear {name}, your {vehicle} ({reg}) is due for service on {due}. Call {phone} to book a time.\n- {business}",
  payment:
    "ආයුබෝවන් {name},\nCK Motors හි ඔබගේ ගෙවීමට ඇති මුදල {amount} ({count} invoice). {invoices}\nකරුණාකර ගෙවීම සිදු කරන්න. ස්තූතියි.\n\nDear {name}, the balance due at {business} is {amount}. Thank you.\n- {business} {phone}",
};

const KEY = (k: TemplateKey) => `ck.template.${k}`;

export function loadTemplate(k: TemplateKey): string {
  try {
    return localStorage.getItem(KEY(k)) || DEFAULT_TEMPLATES[k];
  } catch {
    return DEFAULT_TEMPLATES[k];
  }
}

export function saveTemplate(k: TemplateKey, text: string) {
  try {
    if (!text.trim() || text === DEFAULT_TEMPLATES[k]) localStorage.removeItem(KEY(k));
    else localStorage.setItem(KEY(k), text.slice(0, 1500));
  } catch {
    /* storage unavailable: the default text is used */
  }
}

// ------------------------------------------------------------------ "reminded" marks (this device)

const MARKS = "ck.reminded.v1";

export function loadMarks(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(MARKS) || "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function setMark(id: string, on: boolean): Record<string, string> {
  const marks = loadMarks();
  if (on) marks[id] = new Date().toISOString();
  else delete marks[id];
  // Keep the newest 3000 marks only.
  const entries = Object.entries(marks).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 3000);
  const next = Object.fromEntries(entries);
  try {
    localStorage.setItem(MARKS, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}
