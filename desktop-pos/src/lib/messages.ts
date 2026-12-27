// Builds the WhatsApp texts for invoices, ready vehicles, bookings and the day summary from the
// saved message templates (lib/whatsapp.ts). Only formats data the screen already loaded.
import type { SaleBundle } from "./api";
import { fmtDate, fmtDateTime, money, num, qty, titleCase } from "./format";
import type { BusinessSettings, JobCard, Profile, RegisterSummary, Vehicle } from "./types";
import { PAY_METHOD_LABEL } from "./types";
import { fillTemplate, loadTemplate } from "./whatsapp";

const biz = (b: BusinessSettings) => ({ business: b.name || "CK Motors", phone: b.phone || "" });
const vehicleName = (v: Vehicle | null | undefined) => [v?.brand, v?.model].filter(Boolean).join(" ") || "vehicle";

export function invoiceMessage(bundle: SaleBundle, b: BusinessSettings): string {
  const s = bundle.sale;
  const lines = bundle.items.slice(0, 8).map((i) => `• ${i.description}${num(i.quantity) !== 1 ? ` × ${qty(i.quantity)}` : ""} — ${money(i.line_total)}`);
  if (bundle.items.length > 8) lines.push(`• + ${bundle.items.length - 8} more`);
  const balance = num(s.balance) > 0 && s.status !== "voided" ? `\nඉතිරි / Balance due: ${money(s.balance)}` : "";
  return fillTemplate(loadTemplate("invoice"), {
    name: bundle.customer?.full_name || s.customer_name || "Customer",
    invoice: s.invoice_number,
    date: fmtDate(s.created_at),
    vehicle: s.vehicle_registration ? ` · ${s.vehicle_registration}` : "",
    items: lines.join("\n"),
    total: money(s.total),
    paid: money(s.paid_total),
    balance,
    ...biz(b),
  });
}

export function invoicePhone(bundle: SaleBundle): string {
  return bundle.customer?.phone || bundle.sale.customer_phone || "";
}

export function readyMessage(card: JobCard, customer: Profile | undefined, vehicle: Vehicle | undefined, b: BusinessSettings): string {
  return fillTemplate(loadTemplate("ready"), {
    name: customer?.full_name || "Customer",
    vehicle: vehicleName(vehicle),
    reg: vehicle?.registration_number ?? "",
    job: card.job_card_number,
    ...biz(b),
  });
}

export function bookingMessage(
  booking: { booking_reference: string; booking_date: string; service_name_snapshot: string | null },
  time: string,
  customer: Profile | undefined,
  vehicle: Vehicle | undefined,
  b: BusinessSettings,
): string {
  return fillTemplate(loadTemplate("booking"), {
    name: customer?.full_name || "Customer",
    date: fmtDate(booking.booking_date),
    time,
    service: booking.service_name_snapshot ? `${booking.service_name_snapshot}` : "",
    vehicle: vehicle?.registration_number ? ` · ${vehicle.registration_number}` : "",
    ref: booking.booking_reference,
    ...biz(b),
  });
}

export function summaryMessage(z: RegisterSummary, b: BusinessSettings): string {
  const payments = Object.entries(z.payments_by_method)
    .map(([k, v]) => `${PAY_METHOD_LABEL[k as keyof typeof PAY_METHOD_LABEL] ?? titleCase(k)}: ${money(v)}`)
    .join("\n");
  return fillTemplate(loadTemplate("summary"), {
    register: `${z.register_name} (${z.status === "closed" ? "Z report" : "X report"})`,
    date: z.closed_at ? `${fmtDateTime(z.opened_at)} → ${fmtDateTime(z.closed_at)}` : `${fmtDateTime(z.opened_at)} → now`,
    sales_count: z.sales_count,
    sales_total: money(z.sales_total),
    payments: payments || "No payments",
    expected: money(z.expected_cash),
    counted: z.counted_cash === null ? "—" : money(z.counted_cash),
    variance: z.variance === null ? "—" : money(z.variance),
    discounts: money(z.discount_total),
    voided: z.voided_count,
    ...biz(b),
  });
}
