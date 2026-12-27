// Which outside addresses the app may open in another app (WhatsApp, the phone dialer,
// the browser for an update download). Everything else is refused. Shared by the Electron
// main process and the Android bridge so both apply the same rule.

// wa.me/<number>?text=… opens that chat; wa.me/?text=… lets the user pick the contact.
const WA_RE = /^https:\/\/wa\.me\/(\d{6,15}(\?text=[^\s]{0,4000})?|\?text=[^\s]{1,4000})$/;
const RELEASE_RE = /^https:\/\/github\.com\/lochana893\/ck-motors\/releases(\/[A-Za-z0-9._/-]{0,200})?$/;
const TEL_RE = /^tel:\+?\d{6,15}$/;

export function isAllowedExternalUrl(url: unknown, allowTel: boolean): url is string {
  if (typeof url !== "string" || url.length > 4200) return false;
  if (WA_RE.test(url) || RELEASE_RE.test(url)) return true;
  return allowTel && TEL_RE.test(url);
}
