// The repository migrations and the live website code disagree on a few column names
// (the production tables were created in the Supabase dashboard before the migrations):
//   inventory_parts: website uses sku + category_id (FK inventory_categories); migration has part_number + category
//   suppliers:       website uses name;                                       migration has supplier_name
// Instead of assuming, the app asks PostgREST which column exists and uses that one.
import { supabase } from "./supabase";
import type { Part, Supplier } from "./types";

export interface SchemaInfo {
  partCode: "sku" | "part_number";
  partCategory: "category_id" | "category";
  supplierName: "name" | "supplier_name";
  /** inventory_parts.notes exists (website schema). */
  partNotes: boolean;
}

async function hasColumn(table: string, column: string): Promise<boolean> {
  const res = await supabase.from(table).select(column).limit(1);
  if (!res.error) return true;
  if (res.error.code === "42703" || /does not exist/i.test(res.error.message)) return false;
  throw new Error(res.error.message);
}

let cached: Promise<SchemaInfo> | null = null;

export function schemaInfo(): Promise<SchemaInfo> {
  if (!cached) {
    cached = (async () => {
      const [sku, categoryId, supName, notes] = await Promise.all([
        hasColumn("inventory_parts", "sku"),
        hasColumn("inventory_parts", "category_id"),
        hasColumn("suppliers", "name"),
        hasColumn("inventory_parts", "notes"),
      ]);
      return {
        partCode: sku ? "sku" : "part_number",
        partCategory: categoryId ? "category_id" : "category",
        supplierName: supName ? "name" : "supplier_name",
        partNotes: notes,
      } satisfies SchemaInfo;
    })().catch((e) => {
      cached = null;
      throw e;
    });
  }
  return cached;
}

/** Clears the cached detection (used after sign-in so a failed anonymous probe is not reused). */
export function resetSchemaInfo() {
  cached = null;
}

let categoryNames: Promise<Map<string, string>> | null = null;

export function categoryNameMap(force = false): Promise<Map<string, string>> {
  if (!categoryNames || force) {
    categoryNames = (async () => {
      const res = await supabase.from("inventory_categories").select("id, name");
      const map = new Map<string, string>();
      if (!res.error) for (const r of res.data as { id: string; name: string }[]) map.set(r.id, r.name);
      return map;
    })();
  }
  return categoryNames;
}

type RawRow = Record<string, unknown>;

/** Maps a raw inventory_parts row (either schema) to the app's Part shape. */
export function normalizePart(row: RawRow, info: SchemaInfo, categories: Map<string, string>): Part {
  const categoryId = info.partCategory === "category_id" ? ((row.category_id as string | null) ?? null) : null;
  return {
    id: row.id as string,
    part_name: (row.part_name as string) ?? "",
    part_number: ((row[info.partCode] as string | null) ?? null) || null,
    category: categoryId ? categories.get(categoryId) ?? "—" : ((row.category as string | null) ?? "Other"),
    category_id: categoryId,
    brand: (row.brand as string | null) ?? null,
    supplier_id: (row.supplier_id as string | null) ?? null,
    purchase_price: row.purchase_price == null ? null : Number(row.purchase_price),
    selling_price: row.selling_price == null ? null : Number(row.selling_price),
    quantity_in_stock: Number(row.quantity_in_stock ?? 0),
    minimum_stock_level: Number(row.minimum_stock_level ?? 0),
    unit: (row.unit as string) ?? "pcs",
    is_active: row.is_active !== false,
    notes: (row.notes as string | null) ?? null,
    updated_at: row.updated_at as string | undefined,
  };
}

export async function normalizeParts(rows: RawRow[]): Promise<Part[]> {
  const [info, cats] = await Promise.all([schemaInfo(), categoryNameMap()]);
  return rows.map((r) => normalizePart(r, info, cats));
}

export function normalizeSupplier(row: RawRow): Supplier {
  return {
    id: row.id as string,
    supplier_name: ((row.name ?? row.supplier_name) as string) ?? "",
    contact_person: (row.contact_person as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    whatsapp: (row.whatsapp as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    address: (row.address as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    is_active: row.is_active !== false,
  };
}
