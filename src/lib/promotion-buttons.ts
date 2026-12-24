/**
 * Popup ad buttons (up to 3 per ad).
 *
 * Stored without a database change: when an ad has buttons, the existing
 * `promotions.cta_text` column holds a small JSON document and `cta_url`
 * keeps the first button's link. Older ads that hold plain text in
 * `cta_text` are read as a single red button.
 */

export type PromoButtonStyle = "red" | "green" | "blue" | "dark";

export type PromoButton = {
  text: string;
  url: string;
  style: PromoButtonStyle;
};

export const MAX_PROMO_BUTTONS = 3;

export const PROMO_BUTTON_STYLES: { value: PromoButtonStyle; label: string }[] = [
  { value: "red", label: "Red" },
  { value: "green", label: "Green" },
  { value: "blue", label: "Blue" },
  { value: "dark", label: "Black" },
];

export const PROMO_BUTTON_CLASSES: Record<PromoButtonStyle, string> = {
  red: "bg-red-600 text-white hover:bg-red-700",
  green: "bg-green-600 text-white hover:bg-green-700",
  blue: "bg-blue-600 text-white hover:bg-blue-700",
  dark: "bg-slate-900 text-white hover:bg-slate-700",
};

// Plain colours for previews inside the admin panel, whose theme restyles utility classes.
export const PROMO_BUTTON_HEX: Record<PromoButtonStyle, string> = {
  red: "#dc2626",
  green: "#16a34a",
  blue: "#2563eb",
  dark: "#0f172a",
};

const STYLE_VALUES = new Set<string>(PROMO_BUTTON_STYLES.map((style) => style.value));

function cleanButton(value: unknown): PromoButton | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const text = typeof record.text === "string" ? record.text.trim() : "";
  const url = typeof record.url === "string" ? record.url.trim() : "";
  const style = typeof record.style === "string" && STYLE_VALUES.has(record.style) ? (record.style as PromoButtonStyle) : "red";
  if (!text || !url) return null;
  return { text, url, style };
}

export function parsePromoButtons(ctaText: string | null | undefined, ctaUrl: string | null | undefined): PromoButton[] {
  const raw = (ctaText || "").trim();
  if (!raw) return [];
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { buttons?: unknown };
      if (Array.isArray(parsed.buttons)) {
        return parsed.buttons
          .map(cleanButton)
          .filter((button): button is PromoButton => button !== null)
          .slice(0, MAX_PROMO_BUTTONS);
      }
    } catch {
      // Not JSON after all: fall through and treat it as plain button text.
    }
  }
  return [{ text: raw, url: (ctaUrl || "").trim() || "/#contact", style: "red" }];
}

export function serializePromoButtons(buttons: PromoButton[]): { cta_text: string; cta_url: string | null } {
  const clean = buttons
    .map((button) => cleanButton(button))
    .filter((button): button is PromoButton => button !== null)
    .slice(0, MAX_PROMO_BUTTONS);
  if (clean.length === 0) return { cta_text: "", cta_url: null };
  return { cta_text: JSON.stringify({ v: 2, buttons: clean }), cta_url: clean[0].url };
}

export function isExternalLink(url: string) {
  return /^https?:\/\//i.test(url);
}
