import { num, round2 } from "@/lib/format";
import type { Part } from "@/lib/types";

export type LineType = "part" | "service" | "labour" | "custom";

export interface CartLine {
  key: string;
  line_type: LineType;
  part: Part | null;
  description: string;
  part_number: string | null;
  quantity: number;
  unit_price: number;
  line_discount: number;
}

export function lineGross(l: CartLine) {
  return round2(num(l.quantity) * num(l.unit_price));
}
export function lineTotal(l: CartLine) {
  return round2(lineGross(l) - num(l.line_discount));
}

export function cartTotals(lines: CartLine[], orderDiscount: number) {
  const subtotal = round2(lines.reduce((s, l) => s + lineGross(l), 0));
  const lineDiscounts = round2(lines.reduce((s, l) => s + num(l.line_discount), 0));
  const discount = round2(lineDiscounts + num(orderDiscount));
  const total = round2(Math.max(0, subtotal - discount));
  return { subtotal, lineDiscounts, discount, total };
}

export function partLine(part: Part, quantity = 1): CartLine {
  return {
    key: crypto.randomUUID(),
    line_type: "part",
    part,
    description: part.part_name,
    part_number: part.part_number,
    quantity,
    unit_price: num(part.selling_price),
    line_discount: 0,
  };
}

/** Validation the server will also enforce — surfaced early for the cashier. */
export function cartProblems(lines: CartLine[], orderDiscount: number, can: (p: string) => boolean): string[] {
  const problems: string[] = [];
  for (const l of lines) {
    if (l.quantity <= 0) problems.push(`${l.description}: quantity must be more than zero`);
    if (l.line_type === "part") {
      if (!Number.isInteger(l.quantity)) problems.push(`${l.description}: quantity must be a whole number`);
      if (l.part && l.quantity > l.part.quantity_in_stock) problems.push(`${l.description}: only ${l.part.quantity_in_stock} in stock`);
      if (l.part && round2(l.unit_price) !== round2(num(l.part.selling_price)) && !can("change_prices")) problems.push(`${l.description}: price change needs permission`);
    }
    if (l.unit_price < 0) problems.push(`${l.description}: price cannot be negative`);
    if (l.line_discount < 0 || l.line_discount > lineGross(l)) problems.push(`${l.description}: invalid discount`);
    if (l.line_discount > 0 && !can("apply_discounts")) problems.push(`${l.description}: discounts need permission`);
  }
  const t = cartTotals(lines, orderDiscount);
  if (orderDiscount < 0 || orderDiscount > t.subtotal - t.lineDiscounts) problems.push("Invoice discount is larger than the sale amount");
  return problems;
}
