// Reads app versions published as GitHub releases of lochana893/ck-motors.
// A POS release has a tag like "pos-v1.0.15" and carries:
//   CK-Motors-POS-Setup-1.0.15.exe   (Windows installer)
//   CK-Motors-POS-1.0.15.apk         (Android app)
// Website releases (any other tag) are ignored.

export const RELEASES_API = "https://api.github.com/repos/lochana893/ck-motors/releases?per_page=20";
export const RELEASES_PAGE = "https://github.com/lochana893/ck-motors/releases";
const DOWNLOAD_PREFIX = "https://github.com/lochana893/ck-motors/releases/download/";

export interface ReleaseAsset {
  url: string;
  size: number;
  /** "sha256:<hex>" when GitHub provides it */
  sha256: string | null;
}

export interface ParsedRelease {
  version: string;
  notes: string;
  publishedAt: string | null;
  pageUrl: string;
  exe: ReleaseAsset | null;
  apk: ReleaseAsset | null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function asset(list: unknown, re: RegExp): ReleaseAsset | null {
  if (!Array.isArray(list)) return null;
  for (const a of list as Record<string, unknown>[]) {
    const name = typeof a.name === "string" ? a.name : "";
    const url = typeof a.browser_download_url === "string" ? a.browser_download_url : "";
    if (!re.test(name) || !url.startsWith(DOWNLOAD_PREFIX)) continue;
    const digest = typeof a.digest === "string" && /^sha256:[a-f0-9]{64}$/.test(a.digest) ? a.digest.slice(7) : null;
    return { url, size: typeof a.size === "number" ? a.size : 0, sha256: digest };
  }
  return null;
}

/** Newest POS release in a GitHub "list releases" answer, or null if there is none. */
export function newestPosRelease(json: unknown): ParsedRelease | null {
  if (!Array.isArray(json)) return null;
  let best: ParsedRelease | null = null;
  for (const r of json as Record<string, unknown>[]) {
    if (r.draft || r.prerelease) continue;
    const tag = typeof r.tag_name === "string" ? r.tag_name : "";
    const m = tag.match(/^pos-v(\d{1,4}\.\d{1,4}\.\d{1,4})$/);
    if (!m) continue;
    const version = m[1]!;
    if (best && compareVersions(version, best.version) <= 0) continue;
    const v = version.replace(/\./g, "\\.");
    best = {
      version,
      notes: typeof r.body === "string" ? r.body.slice(0, 4000) : "",
      publishedAt: typeof r.published_at === "string" ? r.published_at : null,
      pageUrl: `${RELEASES_PAGE}/tag/${tag}`,
      exe: asset(r.assets, new RegExp(`^CK-Motors-POS-Setup-${v}\\.exe$`)),
      apk: asset(r.assets, new RegExp(`^CK-Motors-POS-${v}\\.apk$`)),
    };
  }
  return best;
}
