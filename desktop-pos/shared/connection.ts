// Validation of the Supabase connection entered on first run. Shared by the Electron main
// process (authoritative check before saving) and the renderer (form feedback).
// Only the PUBLIC anon / publishable key is accepted. Service-role and secret keys are refused,
// because anything stored on a POS computer must be safe to expose.

const URL_RE = /^https:\/\/[a-z0-9-]{6,63}\.supabase\.co\/?$/;

function base64UrlDecode(part: string): string {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  return atob(b64); // available in both Chromium and Node 16+
}

export function normalizeSupabaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** Returns an error message, or null when the URL and key are acceptable. */
export function validateConnection(url: string, key: string): string | null {
  const u = normalizeSupabaseUrl(url);
  const k = key.trim();
  if (!URL_RE.test(u + "/")) return "Enter the project URL in the form https://<project-ref>.supabase.co";
  if (/^sb_secret_/i.test(k)) return "That is a SECRET key. Use the public anon (publishable) key only.";
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(k)) return null;
  const parts = k.split(".");
  if (parts.length !== 3) return "The anon key should be a long token with three parts separated by dots.";
  let payload: { role?: string; ref?: string };
  try {
    payload = JSON.parse(base64UrlDecode(parts[1]!)) as { role?: string; ref?: string };
  } catch {
    return "The anon key could not be read. Copy it again from Supabase → Project Settings → API.";
  }
  if (payload.role === "service_role") return "That is the SERVICE ROLE key. It must never be used in the POS. Use the anon public key.";
  if (payload.role !== "anon") return "Only the anon public key can be used.";
  const ref = new URL(u).hostname.split(".")[0];
  if (payload.ref && payload.ref !== ref) return `This key belongs to a different project (${payload.ref}).`;
  return null;
}
