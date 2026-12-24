import type { SupabaseClient } from "@supabase/supabase-js";

export type SiteSettings = {
  business_name: string;
  tagline: string;
  business_description: string;
  address: string;
  city_area: string;
  primary_phone: string;
  secondary_phone: string;
  whatsapp_number: string;
  whatsapp_number_2: string;
  email: string;
  maps_url: string;
  opening_hours: string;
  facebook_url: string;
  instagram_url: string;
  tiktok_url: string;
  youtube_url: string;
  hero_eyebrow: string;
  hero_heading: string;
  hero_description: string;
  primary_cta_text: string;
  secondary_cta_text: string;
  contact_heading: string;
  contact_description: string;
  whatsapp_message: string;
};

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  business_name: "CK Motors",
  tagline: "Drive With Confidence",
  business_description: "Professional vehicle maintenance, repairs and automotive care.",
  address: "Imbulgoda",
  city_area: "Akuressa",
  primary_phone: "",
  secondary_phone: "",
  whatsapp_number: "",
  whatsapp_number_2: "",
  email: "",
  maps_url: "",
  opening_hours: "",
  facebook_url: "",
  instagram_url: "",
  tiktok_url: "",
  youtube_url: "",
  hero_eyebrow: "Drive with confidence",
  hero_heading: "Professional vehicle care, done right.",
  hero_description: "Full-service maintenance, repairs, diagnostics and detailing from a team that treats your vehicle like their own.",
  primary_cta_text: "Book a service",
  secondary_cta_text: "Explore services",
  contact_heading: "Ready for a smoother drive?",
  contact_description: "Create your customer account and schedule your next service in minutes.",
  whatsapp_message: "Hello CK Motors, I would like to inquire about a service.",
};

export const SITE_SETTING_KEYS = Object.keys(DEFAULT_SITE_SETTINGS) as Array<keyof SiteSettings>;

type WebsiteSettingsRow = Record<string, unknown> & {
  id?: string | number;
};

function settingsFromRow(row: WebsiteSettingsRow | null): SiteSettings {
  const settings = { ...DEFAULT_SITE_SETTINGS };

  if (!row) {
    return settings;
  }

  for (const key of SITE_SETTING_KEYS) {
    if (typeof row[key] === "string") {
      settings[key] = row[key];
    }
  }

  if (typeof row.maps_url === "string") {
    settings.maps_url = row.maps_url;
  } else if (typeof row.google_maps_url === "string") {
    settings.maps_url = row.google_maps_url;
  }

  if (!settings.address.trim()) {
    settings.address = DEFAULT_SITE_SETTINGS.address;
    if (!settings.city_area.trim() || settings.city_area.toLowerCase() === "sri lanka") {
      settings.city_area = DEFAULT_SITE_SETTINGS.city_area;
    }
  }
  settings.address = normalizeBusinessAddress(settings.address);
  if (/\bakuressa\b/i.test(settings.address)) {
    settings.address = settings.address.replace(/,?\s*akuressa\b/gi, "").trim();
    if (!settings.city_area || settings.city_area.toLowerCase() === "sri lanka") {
      settings.city_area = "Akuressa";
    }
  }
  return settings;
}

function normalizeBusinessAddress(address: string) {
  return address.replace(/\bI(?=bulgoda\b)/gi, "Im");
}

export async function loadSiteSettings(supabase: SupabaseClient): Promise<SiteSettings> {
  const { data, error } = await supabase
    .from("website_settings")
    .select("*")
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn("Unable to load website settings:", error.message);
    return DEFAULT_SITE_SETTINGS;
  }

  return settingsFromRow(data as WebsiteSettingsRow | null);
}

export async function saveSiteSettings(
  supabase: SupabaseClient,
  settings: SiteSettings,
): Promise<void> {
  const { data: existingRow, error: readError } = await supabase
    .from("website_settings")
    .select("*")
    .limit(1)
    .maybeSingle();

  if (readError) {
    throw new Error(readError.message);
  }

  const row = existingRow as WebsiteSettingsRow | null;
  if (!row) {
    throw new Error("No website settings row exists to update.");
  }

  if (row.id === undefined || row.id === null) {
    throw new Error("The existing website settings row has no usable identifier.");
  }

  const missingColumns = SITE_SETTING_KEYS.filter(
    (key) =>
      key !== "maps_url" &&
      !Object.prototype.hasOwnProperty.call(row, key) &&
      settings[key] !== DEFAULT_SITE_SETTINGS[key],
  );
  if (missingColumns.length > 0) {
    throw new Error(
      `Can't save ${missingColumns.join(", ")}: the website_settings table has no column for it yet. Run the latest Supabase migration first.`,
    );
  }

  const payload = Object.fromEntries(
    SITE_SETTING_KEYS
      .filter((key) => key !== "maps_url" && Object.prototype.hasOwnProperty.call(row, key))
      .map((key) => [key, key === "address" ? normalizeBusinessAddress(settings.address) : settings[key]]),
  );

  if (Object.prototype.hasOwnProperty.call(row, "maps_url")) {
    payload.maps_url = settings.maps_url;
  } else if (Object.prototype.hasOwnProperty.call(row, "google_maps_url")) {
    payload.google_maps_url = settings.maps_url;
  } else {
    throw new Error("The website settings table has no supported Google Maps URL column.");
  }

  if (Object.keys(payload).length === 0) {
    throw new Error("The existing website settings row has no supported settings columns.");
  }

  const { error: updateError } = await supabase
    .from("website_settings")
    .update(payload)
    .eq("id", row.id);

  if (updateError) {
    throw new Error(updateError.message);
  }
}

export function whatsappUrl(number: string, message: string) {
  const raw = number.trim().replace(/[^\d]/g, "");
  const digits = raw.startsWith("0")
    ? `94${raw.slice(1)}`
    : raw.startsWith("94")
      ? raw
      : raw;
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : "";
}

export function phoneUrl(number: string) {
  const raw = number.trim().replace(/[^\d+]/g, "");
  if (!raw) return "";
  if (raw.startsWith("0")) return `tel:+94${raw.slice(1)}`;
  return `tel:${raw.startsWith("+") ? raw : `+${raw}`}`;
}

export function validEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
