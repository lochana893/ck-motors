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

/** Longest message text, once written into a link, that the app's link rule accepts (shared/external.ts allows 4200 in all). */
const LINK_TEXT_LIMIT = 3800;

/** True when the message is too long to fit in a WhatsApp link (Sinhala letters take about 9 characters each in a link). */
export function messageTooLong(text: string): boolean {
  return encodeURIComponent(Array.from(text).slice(0, 1500).join("")).length > LINK_TEXT_LIMIT;
}

/** The message, cut whole letters at a time (never inside an emoji) so that its link fits. */
function linkText(text: string): string {
  let chars = Array.from(text).slice(0, 1500);
  while (chars.length && encodeURIComponent(chars.join("")).length > LINK_TEXT_LIMIT) chars = chars.slice(0, Math.floor(chars.length * 0.9));
  return encodeURIComponent(chars.join(""));
}

export async function openWhatsApp(phone: string | null | undefined, text: string): Promise<string | null> {
  const n = waNumber(phone);
  if (!n) return "This customer has no valid phone number.";
  const r = await window.ck.app.openExternal(`https://wa.me/${n}?text=${linkText(text)}`);
  return r.ok ? null : r.error;
}

/** Opens WhatsApp with the text filled in; the user chooses the chat (for example the owner). */
export async function openWhatsAppPickContact(text: string): Promise<string | null> {
  if (!text.trim()) return "The message is empty.";
  const r = await window.ck.app.openExternal(`https://wa.me/?text=${linkText(text)}`);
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

export type TemplateKey = "service" | "payment" | "invoice" | "ready" | "booking" | "summary";

export const DEFAULT_TEMPLATES: Record<TemplateKey, string> = {
  service:
    "ආයුබෝවන් {name},\nඔබගේ {vehicle} ({reg}) වාහනයේ ඊළඟ සර්විස් එක {due} දිනට නියමිතයි.{km}\nවේලාවක් වෙන් කරගන්න {phone} අමතන්න.\n\nDear {name}, your {vehicle} ({reg}) is due for service on {due}. Call {phone} to book a time.\n- {business}",
  payment:
    "ආයුබෝවන් {name},\nCK Motors හි ඔබගේ ගෙවීමට ඇති මුදල {amount} ({count} invoice). {invoices}\nකරුණාකර ගෙවීම සිදු කරන්න. ස්තූතියි.\n\nDear {name}, the balance due at {business} is {amount}. Thank you.\n- {business} {phone}",
  invoice:
    "ආයුබෝවන් {name},\n{business} වෙත පැමිණීම ගැන ස්තූතියි.\nInvoice {invoice} · {date}{vehicle}\n{items}\nමුළු මුදල: {total}\nගෙවූ මුදල: {paid}{balance}\n\nThank you for choosing {business}. {phone}",
  ready:
    "ආයුබෝවන් {name},\nඔබගේ {vehicle} ({reg}) වාහනයේ වැඩ අවසන්. දැන් රැගෙන යා හැක.\nJob card: {job}\n\nDear {name}, your {vehicle} ({reg}) is ready for collection.\n- {business} {phone}",
  booking:
    "ආයුබෝවන් {name},\nඔබගේ booking එක තහවුරුයි: {date} {time}\n{service}{vehicle}\nBooking අංකය: {ref}\n\nDear {name}, your booking at {business} is confirmed for {date} at {time}. Ref {ref}.\n- {business} {phone}",
  summary:
    "{business} — {register}\n{date}\nවිකුණුම් / Sales: {sales_count} · {sales_total}\n{payments}\nExpected cash: {expected}\nCounted cash: {counted}\nVariance: {variance}\nDiscounts: {discounts} · Voided: {voided}",
};

/** Name and replaceable words of each message, for the Settings page and edit windows. */
export const TEMPLATE_INFO: Record<TemplateKey, { label: string; help: string }> = {
  service: { label: "Service reminder", help: "{name} customer · {vehicle} make and model · {reg} number plate · {due} due date · {km} due kilometres · {phone} your phone · {business} business name" },
  payment: { label: "Payment reminder", help: "{name} customer · {amount} balance due · {count} number of invoices · {invoices} invoice numbers · {phone} your phone · {business} business name" },
  invoice: { label: "Invoice to customer", help: "{name} customer · {invoice} invoice number · {date} date · {vehicle} vehicle · {items} items · {total} total · {paid} paid · {balance} balance (if any) · {phone} your phone · {business} business name" },
  ready: { label: "Vehicle ready", help: "{name} customer · {vehicle} make and model · {reg} number plate · {job} job card number · {phone} your phone · {business} business name" },
  booking: { label: "Booking confirmation", help: "{name} customer · {date} date · {time} time · {service} service · {vehicle} vehicle · {ref} booking number · {phone} your phone · {business} business name" },
  summary: { label: "Day summary (register report)", help: "{business} · {register} register · {date} · {sales_count} number of sales · {sales_total} sales total · {payments} payments by method · {expected} expected cash · {counted} counted cash · {variance} difference · {discounts} discounts · {voided} voided sales" },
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
