// Billing without internet.
//
// When the server cannot be reached while completing a sale, the sale request is kept on this
// device and sent later, unchanged, with the SAME idempotency key. The database then creates
// the invoice exactly once (a repeat send returns the existing sale), checks stock, prices,
// permissions and the register as usual, and gives the real invoice number. Nothing about
// money or stock is decided on the device.
//
// Each queued sale belongs to the person who made it: it is only sent while that person is
// signed in, so the invoice shows the right cashier. A sale the server refuses (for example
// not enough stock any more) stays in the list with the reason until someone fixes or removes it.
import { supabase } from "./supabase";
import { friendlyError } from "./errors";
import { normalizeParts } from "./schema";
import type { Part } from "./types";

export interface QueuedLine {
  description: string;
  part_number: string | null;
  quantity: number;
  unit_price: number;
  line_discount: number;
}

export interface QueuedSale {
  key: string;
  payload: Record<string, unknown>;
  createdAt: string;
  cashierId: string;
  cashierName: string;
  registerSessionId: string | null;
  customerName: string | null;
  vehicle: string | null;
  lines: QueuedLine[];
  orderDiscount: number;
  total: number;
  paid: number;
  status: "waiting" | "failed";
  error?: string;
  tries: number;
  lastTry?: string;
  /** Filled once the server created the invoice (kept briefly so the user can see it). */
  invoiceNumber?: string;
  saleId?: string;
}

const QUEUE_KEY = "ck.offlineSales.v1";
const PARTS_KEY = "ck.partsCache.v1";
export const QUEUE_EVENT = "ck:offline-queue";

export function isNetworkError(err: unknown): boolean {
  const msg = (err as { message?: string })?.message ?? String(err ?? "");
  if (/Failed to fetch|NetworkError|Load failed|fetch failed|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_NETWORK|ERR_TIMED_OUT|ERR_PROXY|Cannot reach the CK Motors server/i.test(msg)) return true;
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function shortRef(key: string): string {
  return `OFF-${key.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

// ------------------------------------------------------------------ queue storage

export function loadQueue(): QueuedSale[] {
  try {
    const v = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]") as unknown;
    return Array.isArray(v) ? (v as QueuedSale[]).filter((q) => q && typeof q.key === "string" && q.payload) : [];
  } catch {
    return [];
  }
}

function saveQueue(list: QueuedSale[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent(QUEUE_EVENT));
}

export function addToQueue(item: QueuedSale) {
  const list = loadQueue().filter((q) => q.key !== item.key);
  list.push(item);
  saveQueue(list); // throws if storage is full: the caller then shows the normal error
}

export function removeFromQueue(key: string) {
  saveQueue(loadQueue().filter((q) => q.key !== key));
}

function patch(key: string, change: Partial<QueuedSale>) {
  saveQueue(loadQueue().map((q) => (q.key === key ? { ...q, ...change } : q)));
}

/** Sales still waiting to be sent for a register session (they must be sent before closing it). */
export function pendingForSession(sessionId: string): QueuedSale[] {
  return loadQueue().filter((q) => !q.invoiceNumber && q.registerSessionId === sessionId);
}

// ------------------------------------------------------------------ sending

export interface SyncResult {
  sent: { ref: string; invoiceNumber: string; saleId: string }[];
  failed: { ref: string; error: string }[];
  offline: boolean;
}

let syncing: Promise<SyncResult> | null = null;

/** How many of this user's offline sales have not been accepted by the server yet. */
export function unsentCountFor(userId: string | null | undefined): number {
  if (!userId) return 0;
  return loadQueue().filter((q) => !q.invoiceNumber && q.cashierId === userId).length;
}

/** Sends this user's queued sales, oldest first. Safe to call often; only one run at a time. */
export function syncQueue(userId: string, onlyKey?: string): Promise<SyncResult> {
  if (syncing) return syncing;
  syncing = (async () => {
    const result: SyncResult = { sent: [], failed: [], offline: false };
    const mine = loadQueue()
      .filter((q) => !q.invoiceNumber && q.cashierId === userId && (onlyKey ? q.key === onlyKey : q.status === "waiting"))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const q of mine) {
      try {
        const { data, error } = await supabase.rpc("pos_create_sale", { payload: q.payload });
        if (error) throw error;
        const r = data as { sale_id: string; invoice_number: string };
        patch(q.key, { invoiceNumber: r.invoice_number, saleId: r.sale_id, status: "waiting", error: undefined, lastTry: new Date().toISOString(), tries: q.tries + 1 });
        result.sent.push({ ref: shortRef(q.key), invoiceNumber: r.invoice_number, saleId: r.sale_id });
        window.ck.app.log("info", `offline sale ${shortRef(q.key)} sent as ${r.invoice_number}`);
      } catch (err) {
        if (isNetworkError(err)) {
          result.offline = true;
          patch(q.key, { lastTry: new Date().toISOString(), tries: q.tries + 1 });
          break; // still offline: try again later
        }
        const msg = friendlyError(err);
        patch(q.key, { status: "failed", error: msg, lastTry: new Date().toISOString(), tries: q.tries + 1 });
        result.failed.push({ ref: shortRef(q.key), error: msg });
        window.ck.app.log("warn", `offline sale ${shortRef(q.key)} refused: ${msg}`);
      }
    }
    // Sent sales stay visible for a day so the invoice numbers can be printed, then disappear.
    const dayAgo = Date.now() - 24 * 3600 * 1000;
    const kept = loadQueue().filter((q) => !q.invoiceNumber || Date.parse(q.lastTry ?? q.createdAt) > dayAgo);
    if (kept.length !== loadQueue().length) saveQueue(kept);
    return result;
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Lets a refused sale be tried again (for example after stock was received). */
export function markForRetry(key: string) {
  patch(key, { status: "waiting", error: undefined });
}

// ------------------------------------------------------------------ parts list for searching offline
// Only what the POS search needs (no cost prices).

type CachedPart = Pick<Part, "id" | "part_name" | "part_number" | "category" | "brand" | "selling_price" | "quantity_in_stock" | "minimum_stock_level" | "unit">;

let memoryParts: Part[] | null = null;

export async function refreshPartsCache(): Promise<number> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await supabase.from("inventory_parts").select("*").eq("is_active", true).order("part_name").range(from, from + 999);
    if (error) throw error;
    out.push(...(data as Record<string, unknown>[]));
    if (data.length < 1000) break;
  }
  const parts = await normalizeParts(out);
  const slim: CachedPart[] = parts.map((p) => ({
    id: p.id, part_name: p.part_name, part_number: p.part_number, category: p.category, brand: p.brand,
    selling_price: p.selling_price, quantity_in_stock: p.quantity_in_stock, minimum_stock_level: p.minimum_stock_level, unit: p.unit,
  }));
  memoryParts = null;
  try {
    localStorage.setItem(PARTS_KEY, JSON.stringify({ at: new Date().toISOString(), parts: slim }));
  } catch {
    /* storage full: offline search will use what is in memory */
    memoryParts = slim.map(fromCache);
  }
  return slim.length;
}

function fromCache(c: CachedPart): Part {
  return { ...c, category_id: null, supplier_id: null, purchase_price: null, is_active: true, notes: null };
}

function cachedParts(): Part[] {
  if (memoryParts) return memoryParts;
  try {
    const v = JSON.parse(localStorage.getItem(PARTS_KEY) || "null") as { parts?: CachedPart[] } | null;
    memoryParts = (v?.parts ?? []).map(fromCache);
  } catch {
    memoryParts = [];
  }
  return memoryParts;
}

export function partsCacheDate(): string | null {
  try {
    return (JSON.parse(localStorage.getItem(PARTS_KEY) || "null") as { at?: string } | null)?.at ?? null;
  } catch {
    return null;
  }
}

export function searchCachedParts(term: string, limit = 20): Part[] {
  const t = term.trim().toLowerCase();
  if (!t) return [];
  return cachedParts()
    .filter((p) => [p.part_name, p.part_number, p.brand, p.category].some((v) => v?.toLowerCase().includes(t)))
    .slice(0, limit);
}

export function findCachedPartByCode(code: string): Part | null {
  const t = code.trim().toLowerCase();
  const rows = cachedParts().filter((p) => p.part_number?.toLowerCase() === t);
  return rows.length === 1 ? rows[0]! : null;
}

/**
 * Runs a server lookup, but answers from the saved copy when the device is offline, the
 * request fails for lack of internet, or it takes longer than waitMs (the database client
 * retries failed reads for several seconds, which is too slow at the counter).
 */
export async function liveOrCached<T>(live: () => Promise<T>, cached: () => T, waitMs = 4000): Promise<{ value: T; offline: boolean }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { value: cached(), offline: true };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"slow">((resolve) => {
    timer = setTimeout(() => resolve("slow"), waitMs);
  });
  try {
    const r = await Promise.race([live().then((value) => ({ value })), slow]);
    if (r === "slow") return { value: cached(), offline: true };
    return { value: r.value, offline: false };
  } catch (err) {
    if (isNetworkError(err)) return { value: cached(), offline: true };
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
