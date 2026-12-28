// Read helpers shared by several modules. All writes that touch money or stock go through
// the pos_* database functions (see database/migrations-for-review).
import { supabase } from "./supabase";
import { isSchemaMissing, throwIfError } from "./errors";
import { normalizeParts, normalizeSupplier, schemaInfo } from "./schema";
import type { Account, ExpenseCategory, Part, Payment, Profile, RegisterSummary, Sale, SaleItem, ServiceRecord, Supplier, Technician, Vehicle, SaleDiscount } from "./types";

/** Escapes characters that have meaning inside PostgREST or() filter strings. */
export function pgSafe(term: string): string {
  return term.replace(/[%,()*\\]/g, " ").trim();
}

export async function searchParts(term: string, limit = 30, includeInactive = false): Promise<Part[]> {
  const info = await schemaInfo();
  let q = supabase.from("inventory_parts").select("*").order("part_name").limit(limit);
  if (!includeInactive) q = q.eq("is_active", true);
  const t = pgSafe(term);
  if (t) {
    const ors = [`part_name.ilike.%${t}%`, `${info.partCode}.ilike.%${t}%`, `brand.ilike.%${t}%`];
    if (info.partCategory === "category") ors.push(`category.ilike.%${t}%`);
    q = q.or(ors.join(","));
  }
  return normalizeParts(throwIfError(await q) as Record<string, unknown>[]);
}

/** Exact part-code match (barcode scanners type the code followed by Enter). */
export async function findPartByCode(code: string): Promise<Part | null> {
  const t = code.trim();
  if (!t) return null;
  const info = await schemaInfo();
  const rows = await normalizeParts(
    throwIfError(await supabase.from("inventory_parts").select("*").eq("is_active", true).ilike(info.partCode, pgSafe(t)).limit(2)) as Record<string, unknown>[],
  );
  return rows.length === 1 ? rows[0]! : null;
}

export async function partsByIds(ids: string[]): Promise<Map<string, Part>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, Part>();
  for (let i = 0; i < unique.length; i += 100) {
    const rows = await normalizeParts(throwIfError(await supabase.from("inventory_parts").select("*").in("id", unique.slice(i, i + 100))) as Record<string, unknown>[]);
    rows.forEach((p) => map.set(p.id, p));
  }
  return map;
}

/** Every inventory part (paged past the 1000-row API limit). */
export async function allParts(includeInactive = true): Promise<Part[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    let q = supabase.from("inventory_parts").select("*").order("part_name").range(from, from + 999);
    if (!includeInactive) q = q.eq("is_active", true);
    const rows = throwIfError(await q) as Record<string, unknown>[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return normalizeParts(out);
}

export async function searchCustomers(term: string, limit = 25): Promise<Profile[]> {
  let q = supabase
    .from("profiles")
    .select("id, full_name, email, phone, role, status")
    .eq("role", "customer")
    .order("full_name")
    .limit(limit);
  const t = pgSafe(term);
  if (t) q = q.or(`full_name.ilike.%${t}%,phone.ilike.%${t}%,email.ilike.%${t}%`);
  return throwIfError(await q) as Profile[];
}

export async function customerVehicles(customerId: string): Promise<Vehicle[]> {
  return throwIfError(
    await supabase.from("vehicles").select("*").eq("user_id", customerId).order("registration_number"),
  ) as Vehicle[];
}

export async function searchVehicles(term: string, limit = 25): Promise<(Vehicle & { owner: Pick<Profile, "id" | "full_name" | "phone"> | null })[]> {
  let q = supabase
    .from("vehicles")
    .select("*, owner:profiles!vehicles_user_id_fkey(id, full_name, phone)")
    .order("registration_number")
    .limit(limit);
  const t = pgSafe(term);
  if (t) q = q.or(`registration_number.ilike.%${t}%,brand.ilike.%${t}%,model.ilike.%${t}%`);
  const res = await q;
  if (res.error && /relationship|embed/i.test(res.error.message)) {
    // Fallback if the FK name differs in production: load owners separately.
    let q2 = supabase.from("vehicles").select("*").order("registration_number").limit(limit);
    if (t) q2 = q2.or(`registration_number.ilike.%${t}%,brand.ilike.%${t}%,model.ilike.%${t}%`);
    const vehicles = throwIfError(await q2) as Vehicle[];
    const owners = await profilesByIds(vehicles.map((v) => v.user_id).filter(Boolean) as string[]);
    return vehicles.map((v) => ({ ...v, owner: v.user_id ? owners.get(v.user_id) ?? null : null }));
  }
  return throwIfError(res) as (Vehicle & { owner: Pick<Profile, "id" | "full_name" | "phone"> | null })[];
}

export async function profilesByIds(ids: string[]): Promise<Map<string, Profile>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, Profile>();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const rows = throwIfError(await supabase.from("profiles").select("id, full_name, email, phone, role, status").in("id", chunk)) as Profile[];
    rows.forEach((r) => map.set(r.id, r));
  }
  return map;
}

export async function vehiclesByIds(ids: string[]): Promise<Map<string, Vehicle>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, Vehicle>();
  if (!unique.length) return map;
  for (let i = 0; i < unique.length; i += 100) {
    const rows = throwIfError(await supabase.from("vehicles").select("*").in("id", unique.slice(i, i + 100))) as Vehicle[];
    rows.forEach((r) => map.set(r.id, r));
  }
  return map;
}

export async function listTechnicians(): Promise<Technician[]> {
  return throwIfError(await supabase.from("technicians").select("id, full_name, phone, specialization, status").order("full_name")) as Technician[];
}

export async function listSuppliers(activeOnly = false): Promise<Supplier[]> {
  const info = await schemaInfo();
  let q = supabase.from("suppliers").select("*").order(info.supplierName);
  if (activeOnly) q = q.eq("is_active", true);
  return (throwIfError(await q) as Record<string, unknown>[]).map(normalizeSupplier);
}

/** Categories for the part form: id+name rows (website schema) or plain names (migration schema). */
export async function listPartCategories(): Promise<{ id: string | null; name: string }[]> {
  const res = await supabase.from("inventory_categories").select("id, name").order("name");
  if (res.error || !res.data.length) return [{ id: null, name: "Other" }];
  return res.data as { id: string; name: string }[];
}

export async function listAccounts(): Promise<Account[]> {
  return throwIfError(await supabase.from("pos_account_balances").select("*").order("name")) as Account[];
}

export async function listExpenseCategories(): Promise<ExpenseCategory[]> {
  return throwIfError(await supabase.from("pos_expense_categories").select("id, name, is_active").order("name")) as ExpenseCategory[];
}

export interface SaleBundle {
  sale: Sale;
  items: SaleItem[];
  payments: Payment[];
  /** Discounts given later, when the invoice was settled. Empty until POS database file 6 is applied. */
  laterDiscounts?: SaleDiscount[];
  cashierName: string;
  customer: Profile | null;
  vehicle: Vehicle | null;
}

export async function loadSaleBundle(saleId: string): Promise<SaleBundle> {
  const sale = throwIfError(await supabase.from("pos_sales").select("*").eq("id", saleId).single()) as Sale;
  const [items, payments, laterDiscounts] = await Promise.all([
    supabase.from("pos_sale_items").select("*").eq("sale_id", saleId).order("line_no").then((r) => throwIfError(r) as SaleItem[]),
    supabase.from("pos_payments").select("*").eq("sale_id", saleId).order("created_at").then((r) => throwIfError(r) as Payment[]),
    supabase.from("pos_sale_discounts").select("*").eq("sale_id", saleId).order("created_at")
      .then((r) => (r.error && isSchemaMissing(r.error) ? [] : (throwIfError(r) as SaleDiscount[]))),
  ]);
  const people = await profilesByIds([sale.cashier_id, sale.customer_id ?? ""]);
  const vehicle = sale.vehicle_id ? (await vehiclesByIds([sale.vehicle_id])).get(sale.vehicle_id) ?? null : null;
  return {
    sale,
    items,
    payments,
    laterDiscounts,
    cashierName: people.get(sale.cashier_id)?.full_name ?? "—",
    customer: sale.customer_id ? people.get(sale.customer_id) ?? null : null,
    vehicle,
  };
}

export async function loadRegisterSummary(sessionId: string): Promise<RegisterSummary> {
  return throwIfError(await supabase.rpc("pos_register_summary", { p_session_id: sessionId })) as RegisterSummary;
}

export async function loadServiceRecord(id: string): Promise<{ record: ServiceRecord; parts: { part_name: string; part_number: string | null; quantity: number; unit_price: number }[] }> {
  const record = throwIfError(await supabase.from("service_records").select("*").eq("id", id).single()) as ServiceRecord;
  const parts = throwIfError(
    await supabase.from("service_parts").select("part_name, part_number, quantity, unit_price").eq("service_record_id", id),
  ) as { part_name: string; part_number: string | null; quantity: number; unit_price: number }[];
  return { record, parts };
}

/** Service records already billed through the POS (non-voided). */
export async function billedServiceRecordIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const res = await supabase.from("pos_sales").select("service_record_id").in("service_record_id", ids).neq("status", "voided");
  if (res.error) return new Set();
  return new Set((res.data as { service_record_id: string }[]).map((r) => r.service_record_id));
}
