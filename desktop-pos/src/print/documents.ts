// Printable HTML documents. Every dynamic value goes through esc(). Documents carry a CSP
// that blocks all scripts, and are printed from a hidden sandboxed window.
import { fmtDate, fmtDateTime, money, qty, titleCase } from "@/lib/format";
import type {
  BusinessSettings, InvoiceSettings, Payment, PurchaseOrder, PurchaseOrderItem, Quotation, QuotationItem,
  ReceiptSettings, RegisterSummary, Sale, SaleItem, Supplier, Vehicle, Profile,
} from "@/lib/types";
import { PAY_METHOD_LABEL } from "@/lib/types";

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface Branding {
  business: BusinessSettings;
  invoice: InvoiceSettings;
  receipt: ReceiptSettings;
  logoDataUrl: string;
}

import { SEHAS_MARK } from "./sehasMark";

const FONT = `"Segoe UI", "Nirmala UI", "Iskoola Pota", Arial, sans-serif`;

/** Developer credit printed at the bottom of every document (not on barcode stickers). */
export const DEV_CREDIT = "Website & POS by Sehas Solutions · 071 280 0108";

const CREDIT_CSS = `.devcredit{clear:both;display:flex;align-items:center;justify-content:center;gap:7px;margin:14px auto 0;padding-top:8px;border-top:1px solid #dfe5ea;line-height:1.25;break-inside:avoid;page-break-inside:avoid}
.devcredit img{width:26px;height:26px;flex:none}
.devcredit .t{text-align:left;font-size:10.5px;color:#4b5563}
.devcredit b{color:#0b2b5a;font-weight:700}.devcredit b i{font-style:normal;color:#0a8a8f}
.devcredit .ph{display:block;font-size:11.5px;font-weight:700;color:#0b2b5a;letter-spacing:.4px}
body[data-paper] .devcredit{border-top:1px dashed #000;gap:5px}
body[data-paper] .devcredit img{width:22px;height:22px}
body[data-paper] .devcredit .t,body[data-paper] .devcredit b,body[data-paper] .devcredit b i,body[data-paper] .devcredit .ph{color:#000}
body[data-paper="58"] .devcredit .t{font-size:9px}body[data-paper="58"] .devcredit .ph{font-size:10px}`;

const CREDIT_HTML = `<div class="devcredit"><img src="${SEHAS_MARK}" alt=""><div class="t">Website &amp; POS by <b>Sehas <i>Solutions</i></b><span class="ph">&#9742; 071 280 0108</span></div></div>`;

function shell(title: string, css: string, body: string, bodyAttrs = "", credit = true): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'">
<title>${esc(title)}</title><style>*{box-sizing:border-box}body{margin:0;font-family:${FONT};color:#111}${css}${credit ? CREDIT_CSS : ""}</style></head>
<body${bodyAttrs}>${body}${credit ? CREDIT_HTML : ""}</body></html>`;
}

/** Thermal roll: 80 mm paper prints about 72 mm wide, 58 mm paper about 48 mm. */
function roll(b: Branding) {
  const narrow = Number(b.receipt.paper_width_mm) === 58;
  return {
    attrs: narrow ? ` data-paper="58"` : ` data-paper="80"`,
    width: narrow ? "48mm" : "72mm",
    margin: narrow ? "0" : "0 auto",
    font: narrow ? "10px" : "11.5px",
    logo: narrow ? 36 : 48,
  };
}

function logo(b: Branding, height: number) {
  return b.logoDataUrl ? `<img src="${esc(b.logoDataUrl)}" style="height:${height}px" alt="">` : `<b style="font-size:20px">${esc(b.business.name)}</b>`;
}

const SEAL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

/** The business seal image, only if it is a well-formed image data: URL. */
export function sealUrl(b: Branding): string {
  const v = b.invoice.seal_image;
  return typeof v === "string" && v.length < 400_000 && SEAL_RE.test(v) ? v : "";
}

function sealImg(b: Branding, widthMm: number, style = ""): string {
  const url = sealUrl(b);
  return url ? `<img class="seal" src="${esc(url)}" alt="" style="width:${widthMm}mm;${style}">` : "";
}

function statusLabel(s: Sale): string {
  return s.status === "voided" ? "VOIDED" : s.status === "paid" ? "PAID" : s.status === "partial" ? "PARTIALLY PAID" : "UNPAID";
}

function paymentRows(payments: Payment[]): string {
  return payments
    .map((p) => `<tr><td>${esc(PAY_METHOD_LABEL[p.method])}${p.payment_kind === "refund" ? " (refund)" : ""}${p.reference ? ` · ${esc(p.reference)}` : ""}<br><small>${esc(fmtDateTime(p.created_at))}</small></td><td class="r">${esc(money(p.amount))}</td></tr>`)
    .join("");
}

// ---------------------------------------------------------------- 80mm thermal receipt
export interface ReceiptData {
  sale: Sale;
  items: SaleItem[];
  payments: Payment[];
  cashierName: string;
  customer: Profile | null;
  vehicle: Vehicle | null;
  tendered?: number;
  change?: number;
  reprint?: boolean;
}

export function receiptHtml(d: ReceiptData, b: Branding): string {
  const s = d.sale;
  const customerName = d.customer?.full_name || s.customer_name;
  const r = roll(b);
  const css = `
  body{width:${r.width};margin:${r.margin};padding:2mm 0 6mm;font-size:${r.font};line-height:1.35;overflow-wrap:anywhere}
  .c{text-align:center}.r{text-align:right}.b{font-weight:700}
  h1{font-size:15px;margin:4px 0 0}.muted{color:#333;font-size:10.5px}
  hr{border:0;border-top:1px dashed #000;margin:6px 0}
  table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:1px 0}
  .tot td{padding:2px 0}.grand td{font-size:14px;font-weight:800;border-top:1px solid #000;padding-top:4px}
  .badge{display:inline-block;border:1px solid #000;padding:1px 6px;font-weight:700;margin-top:4px}
  small{font-size:9.5px;color:#333}`;
  const lines = d.items
    .map(
      (i) => `<tr><td colspan="2">${esc(i.description)}${i.part_number ? ` <small>(${esc(i.part_number)})</small>` : ""}</td></tr>
<tr><td class="muted">${esc(qty(i.quantity))} × ${esc(money(i.unit_price, false))}${Number(i.line_discount) > 0 ? ` − ${esc(money(i.line_discount, false))}` : ""}</td><td class="r">${esc(money(i.line_total, false))}</td></tr>`,
    )
    .join("");
  const body = `
  <div class="c">${logo(b, r.logo)}
    <div class="muted">${esc(b.business.address)}</div>
    ${b.business.phone ? `<div class="muted">Tel: ${esc(b.business.phone)}</div>` : ""}
  </div>
  <hr>
  <table>
    <tr><td>Invoice</td><td class="r b">${esc(s.invoice_number)}</td></tr>
    <tr><td>Date</td><td class="r">${esc(fmtDateTime(s.created_at))}</td></tr>
    <tr><td>Cashier</td><td class="r">${esc(d.cashierName)}</td></tr>
    ${customerName ? `<tr><td>Customer</td><td class="r">${esc(customerName)}</td></tr>` : ""}
    ${s.vehicle_registration ? `<tr><td>Vehicle</td><td class="r b">${esc(s.vehicle_registration)}</td></tr>` : ""}
  </table>
  <hr>
  <table>${lines}</table>
  <hr>
  <table class="tot">
    <tr><td>Subtotal</td><td class="r">${esc(money(s.subtotal))}</td></tr>
    ${Number(s.discount_total) > 0 ? `<tr><td>Discount</td><td class="r">-${esc(money(s.discount_total))}</td></tr>` : ""}
    <tr class="grand"><td>TOTAL</td><td class="r">${esc(money(s.total))}</td></tr>
  </table>
  <hr>
  <table>${paymentRows(d.payments)}
    ${d.tendered ? `<tr><td>Cash tendered</td><td class="r">${esc(money(d.tendered))}</td></tr>` : ""}
    ${d.change ? `<tr><td class="b">Change</td><td class="r b">${esc(money(d.change))}</td></tr>` : ""}
    <tr><td class="b">Paid</td><td class="r b">${esc(money(s.paid_total))}</td></tr>
    ${Number(s.balance) > 0 && s.status !== "voided" ? `<tr><td class="b">Balance due</td><td class="r b">${esc(money(s.balance))}</td></tr>` : ""}
  </table>
  <div class="c"><span class="badge">${esc(statusLabel(s))}</span>${d.reprint ? `<div class="muted">*** REPRINT ***</div>` : ""}</div>
  ${b.invoice.seal_on_receipt && sealUrl(b) ? `<div class="c" style="margin-top:6px">${sealImg(b, 26)}</div>` : ""}
  <hr>
  <div class="c muted">${esc(b.receipt.footer)}</div>
  <div class="c muted" style="margin-top:2px">${esc(b.business.tagline)}</div>`;
  return shell(`Receipt ${s.invoice_number}`, css, body, r.attrs);
}

// ---------------------------------------------------------------- A4 documents
const A4_CSS = `
  @page{size:A4;margin:12mm}
  body{font-size:12px;line-height:1.45}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #d0202a;padding-bottom:10px}
  .biz{text-align:right;font-size:11px;color:#333}.biz b{font-size:14px;color:#111}
  .title{display:flex;justify-content:space-between;align-items:flex-end;margin:16px 0 10px}
  .title h1{margin:0;font-size:22px;letter-spacing:1px;color:#14161b}
  .stamp{border:2px solid #d0202a;color:#d0202a;padding:3px 10px;font-weight:800;letter-spacing:1px}
  .stamp.ok{border-color:#127a43;color:#127a43}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}
  .box{border:1px solid #ddd;border-radius:6px;padding:8px 10px}
  .box h4{margin:0 0 4px;font-size:10px;text-transform:uppercase;color:#666;letter-spacing:.5px}
  table.items{width:100%;border-collapse:collapse}
  table.items th{background:#14161b;color:#fff;font-size:10.5px;text-transform:uppercase;text-align:left;padding:6px 8px}
  table.items td{padding:6px 8px;border-bottom:1px solid #e5e5e5;vertical-align:top}
  table.items th.r,table.items td.r{text-align:right;white-space:nowrap}
  table.lines{table-layout:fixed}
  table.lines td:nth-child(2){overflow-wrap:anywhere}
  .sum td.r{white-space:nowrap}
  .r{text-align:right}.muted{color:#666}
  .sum{margin-left:auto;width:300px;margin-top:10px;border-collapse:collapse}
  .sum td{padding:4px 8px}.sum .g td{font-size:15px;font-weight:800;border-top:2px solid #111}
  .foot{margin-top:24px;font-size:11px;color:#444}
  .sig{display:flex;justify-content:space-between;margin-top:46px}
  .sig div{width:42%;border-top:1px solid #333;padding-top:4px;text-align:center;font-size:11px;color:#444}
  .navy{color:#1b2f6b}
  .sig.hasseal{margin-top:118px}.sig .sealed{position:relative}
  .sig .sealed .seal{position:absolute;left:50%;bottom:4px;transform:translateX(-50%) rotate(-8deg);opacity:.92}
  .sealonly{display:flex;justify-content:flex-end;margin-top:18px}.sealonly .seal{transform:rotate(-8deg);opacity:.92}
  .due{margin:12px 0 0 auto;width:300px;border:2px solid #d0202a;border-radius:6px;padding:8px 12px;display:flex;justify-content:space-between;align-items:center;color:#d0202a;font-weight:800}
  .due span:last-child{font-size:17px}
  .paidnote{text-align:right;color:#127a43;font-size:11px;margin-top:4px}`;

function a4Header(b: Branding) {
  return `<div class="head"><div>${logo(b, 64)}</div>
  <div class="biz"><b>${esc(b.business.name)}</b><br>${esc(b.business.address)}
  ${b.business.phone ? `<br>Tel: ${esc(b.business.phone)}` : ""}${b.business.email ? `<br>${esc(b.business.email)}` : ""}
  ${b.business.registration_no ? `<br>Reg. No: ${esc(b.business.registration_no)}` : ""}</div></div>`;
}

function a4Footer(b: Branding, signatures: boolean, seal = false) {
  const stamp = seal && sealUrl(b);
  return `${signatures
    ? `<div class="sig${stamp ? " hasseal" : ""}"><div>Customer signature</div><div class="${stamp ? "sealed" : ""}">${stamp ? sealImg(b, 34) : ""}Authorised signature — ${esc(b.business.name)}</div></div>`
    : stamp ? `<div class="sealonly">${sealImg(b, 34)}</div>` : ""}
  <div class="foot">${b.invoice.terms ? `<p>${esc(b.invoice.terms)}</p>` : ""}<p class="navy"><b>${esc(b.invoice.footer)}</b> · ${esc(b.business.tagline)}</p></div>`;
}

export function invoiceHtml(d: ReceiptData, b: Branding): string {
  const s = d.sale;
  // Date of the payment that settled the invoice (shown when it was paid after the invoice date).
  const lastPay = d.payments.filter((p) => p.payment_kind !== "refund").map((p) => p.created_at).sort().pop();
  const paidOn = s.status === "paid" && lastPay && fmtDate(lastPay) !== fmtDate(s.created_at) ? lastPay : null;
  const rows = d.items
    .map(
      (i, n) => `<tr><td>${n + 1}</td><td>${esc(i.description)}${i.part_number ? `<br><span class="muted">${esc(i.part_number)}</span>` : ""}</td>
      <td class="r">${esc(qty(i.quantity))}</td><td class="r">${esc(money(i.unit_price, false))}</td>
      <td class="r">${Number(i.line_discount) > 0 ? esc(money(i.line_discount, false)) : "—"}</td><td class="r">${esc(money(i.line_total, false))}</td></tr>`,
    )
    .join("");
  const customer = d.customer
    ? `<b>${esc(d.customer.full_name)}</b><br>${esc(d.customer.phone ?? "")}${d.customer.email ? `<br>${esc(d.customer.email)}` : ""}`
    : s.customer_name
      ? `<b>${esc(s.customer_name)}</b><br>${esc(s.customer_phone ?? "")}<br><span class="muted">Walk-in customer</span>`
      : `<span class="muted">Walk-in customer</span>`;
  const vehicle = d.vehicle
    ? `<b>${esc(d.vehicle.registration_number)}</b><br>${esc([d.vehicle.brand, d.vehicle.model, d.vehicle.manufacture_year].filter(Boolean).join(" "))}${d.vehicle.mileage ? `<br>Mileage: ${esc(qty(d.vehicle.mileage))} km` : ""}`
    : s.vehicle_registration
      ? `<b>${esc(s.vehicle_registration)}</b>`
      : `<span class="muted">—</span>`;
  const body = `${a4Header(b)}
  <div class="title"><div><h1>${s.service_record_id ? "WORKSHOP INVOICE" : "INVOICE"}</h1>
  <div class="muted">No. <b style="color:#111">${esc(s.invoice_number)}</b> · ${esc(fmtDateTime(s.created_at))} · Cashier: ${esc(d.cashierName)}</div></div>
  <div><div class="stamp ${s.status === "paid" ? "ok" : ""}">${esc(statusLabel(s))}</div>${paidOn ? `<div class="paidnote">Paid in full ${esc(fmtDate(paidOn))}</div>` : ""}</div></div>
  <div class="grid"><div class="box"><h4>Bill to</h4>${customer}</div><div class="box"><h4>Vehicle</h4>${vehicle}</div></div>
  <table class="items lines"><colgroup><col style="width:7%"><col><col style="width:9%"><col style="width:15%"><col style="width:13%"><col style="width:16%"></colgroup><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Discount</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="sum">
    <tr><td>Subtotal</td><td class="r">${esc(money(s.subtotal))}</td></tr>
    ${Number(s.discount_total) > 0 ? `<tr><td>Discount</td><td class="r">-${esc(money(s.discount_total))}</td></tr>` : ""}
    <tr class="g"><td>Total</td><td class="r">${esc(money(s.total))}</td></tr>
    <tr><td>Paid</td><td class="r">${esc(money(s.paid_total))}</td></tr>
    ${s.status !== "voided" ? `<tr><td><b>Balance due</b></td><td class="r"><b>${esc(money(s.balance))}</b></td></tr>` : ""}
  </table>
  ${s.status !== "voided" && Number(s.balance) > 0 ? `<div class="due"><span>AMOUNT DUE</span><span>${esc(money(s.balance))}</span></div>` : ""}
  ${d.payments.length ? `<h4 style="margin:16px 0 4px">Payments</h4><table class="items"><tbody>${d.payments
    .map((p) => `<tr><td>${esc(fmtDateTime(p.created_at))}</td><td>${esc(PAY_METHOD_LABEL[p.method])}${p.payment_kind === "refund" ? " (refund)" : ""}</td><td>${esc(p.reference ?? "")}</td><td class="r">${esc(money(p.amount))}</td></tr>`)
    .join("")}</tbody></table>` : ""}
  ${s.status === "voided" ? `<p style="color:#b42318"><b>Voided</b> ${esc(fmtDateTime(s.voided_at))}: ${esc(s.void_reason ?? "")}</p>` : ""}
  ${s.notes ? `<p><b>Notes:</b> ${esc(s.notes)}</p>` : ""}
  ${d.reprint ? `<p class="muted">Copy printed ${esc(fmtDateTime(new Date()))}</p>` : ""}
  ${a4Footer(b, b.invoice.show_signature, Boolean(b.invoice.seal_on_invoice) && s.status !== "voided")}`;
  return shell(`Invoice ${s.invoice_number}`, A4_CSS, body);
}

export function quotationHtml(q: Quotation, items: QuotationItem[], customer: Profile | null, vehicle: Vehicle | null, b: Branding): string {
  const rows = items
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.description)}${i.part_number ? `<br><span class="muted">${esc(i.part_number)}</span>` : ""}</td><td class="r">${esc(qty(i.quantity))}</td><td class="r">${esc(money(i.unit_price, false))}</td><td class="r">${Number(i.line_discount) > 0 ? esc(money(i.line_discount, false)) : "—"}</td><td class="r">${esc(money(i.line_total, false))}</td></tr>`)
    .join("");
  const name = customer?.full_name || q.customer_name || "—";
  const phone = customer?.phone || q.customer_phone || "";
  const body = `${a4Header(b)}
  <div class="title"><div><h1>QUOTATION</h1><div class="muted">No. <b style="color:#111">${esc(q.quotation_number)}</b> · ${esc(fmtDate(q.created_at))}${q.valid_until ? ` · Valid until ${esc(fmtDate(q.valid_until))}` : ""}</div></div></div>
  <div class="grid"><div class="box"><h4>Prepared for</h4><b>${esc(name)}</b><br>${esc(phone)}</div>
  <div class="box"><h4>Vehicle</h4><b>${esc(vehicle?.registration_number || q.vehicle_registration || "—")}</b>${vehicle ? `<br>${esc([vehicle.brand, vehicle.model].filter(Boolean).join(" "))}` : ""}</div></div>
  <table class="items lines"><colgroup><col style="width:7%"><col><col style="width:9%"><col style="width:15%"><col style="width:13%"><col style="width:16%"></colgroup><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Discount</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="sum"><tr><td>Subtotal</td><td class="r">${esc(money(q.subtotal))}</td></tr>
  ${Number(q.discount_total) > 0 ? `<tr><td>Discount</td><td class="r">-${esc(money(q.discount_total))}</td></tr>` : ""}
  <tr class="g"><td>Estimated total</td><td class="r">${esc(money(q.total))}</td></tr></table>
  ${q.notes ? `<p><b>Notes:</b> ${esc(q.notes)}</p>` : ""}
  <p class="muted">This is an estimate. Final charges may change after inspection. Prices are subject to parts availability.</p>
  ${a4Footer(b, true)}`;
  return shell(`Quotation ${q.quotation_number}`, A4_CSS, body);
}

export function purchaseOrderHtml(po: PurchaseOrder, items: PurchaseOrderItem[], supplier: Supplier | undefined, b: Branding): string {
  const rows = items
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.description)}</td><td class="r">${esc(qty(i.quantity_ordered))}</td><td class="r">${esc(money(i.unit_cost, false))}</td><td class="r">${esc(money(i.quantity_ordered * i.unit_cost, false))}</td></tr>`)
    .join("");
  const body = `${a4Header(b)}
  <div class="title"><div><h1>PURCHASE ORDER</h1><div class="muted">No. <b style="color:#111">${esc(po.po_number)}</b> · ${esc(fmtDate(po.order_date))}${po.expected_date ? ` · Expected ${esc(fmtDate(po.expected_date))}` : ""}</div></div><div class="stamp">${esc(titleCase(po.status).toUpperCase())}</div></div>
  <div class="grid"><div class="box"><h4>Supplier</h4><b>${esc(supplier?.supplier_name ?? "")}</b><br>${esc(supplier?.contact_person ?? "")}<br>${esc(supplier?.phone ?? "")}<br>${esc(supplier?.address ?? "")}</div>
  <div class="box"><h4>Deliver to</h4><b>${esc(b.business.name)}</b><br>${esc(b.business.address)}<br>${esc(b.business.phone)}</div></div>
  <table class="items lines"><colgroup><col style="width:7%"><col><col style="width:10%"><col style="width:17%"><col style="width:18%"></colgroup><thead><tr><th>#</th><th>Item</th><th class="r">Qty</th><th class="r">Unit cost</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="sum"><tr class="g"><td>Total</td><td class="r">${esc(money(po.total))}</td></tr></table>
  ${po.notes ? `<p><b>Notes:</b> ${esc(po.notes)}</p>` : ""}
  <div class="sig"><div>Prepared by</div><div>Authorised signature</div></div>`;
  return shell(`Purchase order ${po.po_number}`, A4_CSS, body);
}

export function zReportHtml(z: RegisterSummary, b: Branding, mode: "receipt" | "a4"): string {
  const rowsCash = Object.entries(z.cash_by_type)
    .map(([k, v]) => `<tr><td>${esc(titleCase(k))}</td><td class="r">${esc(money(v))}</td></tr>`)
    .join("");
  const rowsPay = Object.entries(z.payments_by_method)
    .map(([k, v]) => `<tr><td>${esc(PAY_METHOD_LABEL[k as keyof typeof PAY_METHOD_LABEL] ?? titleCase(k))}</td><td class="r">${esc(money(v))}</td></tr>`)
    .join("");
  const body = `
  <div class="c">${logo(b, mode === "a4" ? 56 : 40)}<h2 style="margin:6px 0 0">${z.status === "closed" ? "Z REPORT" : "X REPORT (register open)"}</h2>
  <div class="muted">${esc(z.register_name)}</div></div><hr>
  <table>
    <tr><td>Opened</td><td class="r">${esc(fmtDateTime(z.opened_at))}<br><small>${esc(z.opened_by_name ?? "")}</small></td></tr>
    <tr><td>Closed</td><td class="r">${z.closed_at ? `${esc(fmtDateTime(z.closed_at))}<br><small>${esc(z.closed_by_name ?? "")}</small>` : "—"}</td></tr>
    <tr><td>Sales</td><td class="r">${esc(z.sales_count)} · ${esc(money(z.sales_total))}</td></tr>
    <tr><td>Discounts given</td><td class="r">${esc(money(z.discount_total))}</td></tr>
    <tr><td>Voided sales</td><td class="r">${esc(z.voided_count)}</td></tr>
  </table><hr><b>Payments by method</b><table>${rowsPay || `<tr><td class="muted">No payments</td></tr>`}</table>
  <hr><b>Cash drawer</b><table>${rowsCash}</table><hr>
  <table>
    <tr><td><b>Expected cash</b></td><td class="r"><b>${esc(money(z.expected_cash))}</b></td></tr>
    <tr><td>Counted cash</td><td class="r">${z.counted_cash === null ? "—" : esc(money(z.counted_cash))}</td></tr>
    <tr><td><b>Variance</b></td><td class="r"><b>${z.variance === null ? "—" : esc(money(z.variance))}</b></td></tr>
  </table>
  ${z.closing_notes ? `<p>Notes: ${esc(z.closing_notes)}</p>` : ""}
  <hr><div class="c muted">Printed ${esc(fmtDateTime(new Date()))}</div>
  <div style="margin-top:28px;border-top:1px solid #000;width:60%;text-align:center;font-size:10px">Cashier signature</div>`;
  const css = mode === "receipt"
    ? `body{width:${roll(b).width};margin:${roll(b).margin};padding:2mm 0 6mm;font-size:${roll(b).font};overflow-wrap:anywhere}.c{text-align:center}.r{text-align:right}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}hr{border:0;border-top:1px dashed #000;margin:6px 0}.muted{color:#333;font-size:10.5px}small{font-size:9.5px}`
    : `@page{size:A4;margin:16mm}body{width:120mm;margin:0 auto;font-size:13px}.c{text-align:center}.r{text-align:right}table{width:100%;border-collapse:collapse}td{padding:3px 0;vertical-align:top}hr{border:0;border-top:1px dashed #888;margin:8px 0}.muted{color:#555}`;
  return shell(`Register report`, css, body, mode === "receipt" ? roll(b).attrs : "");
}

// ---------------------------------------------------------------- generic tabular report
export interface ReportColumn {
  header: string;
  align?: "left" | "right";
}

export function tableReportHtml(opts: {
  title: string;
  subtitle?: string;
  columns: ReportColumn[];
  rows: (string | number)[][];
  totals?: (string | number)[];
  note?: string;
  branding: Branding;
}): string {
  const b = opts.branding;
  const th = opts.columns.map((c) => `<th class="${c.align === "right" ? "r" : ""}">${esc(c.header)}</th>`).join("");
  const tr = opts.rows
    .map((r) => `<tr>${r.map((v, i) => `<td class="${opts.columns[i]?.align === "right" ? "r" : ""}">${esc(v)}</td>`).join("")}</tr>`)
    .join("");
  const tf = opts.totals
    ? `<tr style="font-weight:800;background:#f3f4f6">${opts.totals.map((v, i) => `<td class="${opts.columns[i]?.align === "right" ? "r" : ""}">${esc(v)}</td>`).join("")}</tr>`
    : "";
  const body = `${a4Header(b)}
  <div class="title"><div><h1 style="font-size:18px">${esc(opts.title)}</h1><div class="muted">${esc(opts.subtitle ?? "")} · Generated ${esc(fmtDateTime(new Date()))}</div></div></div>
  <table class="items"><thead><tr>${th}</tr></thead><tbody>${tr || `<tr><td colspan="${opts.columns.length}" class="muted">No data for the selected period.</td></tr>`}${tf}</tbody></table>
  ${opts.note ? `<p class="muted" style="margin-top:10px">${esc(opts.note)}</p>` : ""}`;
  return shell(opts.title, A4_CSS, body);
}

// ---------------------------------------------------------------- customer statement (unpaid invoices)
export interface StatementData {
  name: string;
  phone: string | null;
  invoices: Sale[];
}

export function statementHtml(d: StatementData, b: Branding): string {
  const now = Date.now();
  const total = d.invoices.reduce((s, i) => s + Number(i.balance), 0);
  const rows = d.invoices
    .map((s, n) => {
      const age = Math.max(0, Math.floor((now - new Date(s.created_at).getTime()) / 86_400_000));
      return `<tr><td>${n + 1}</td><td>${esc(fmtDate(s.created_at))}</td><td><b>${esc(s.invoice_number)}</b>${s.vehicle_registration ? `<br><span class="muted">${esc(s.vehicle_registration)}</span>` : ""}</td>
      <td class="r">${esc(money(s.total, false))}</td><td class="r">${esc(money(s.paid_total, false))}</td><td class="r"><b>${esc(money(s.balance, false))}</b></td><td class="r">${age} days</td></tr>`;
    })
    .join("");
  const body = `${a4Header(b)}
  <div class="title"><div><h1>STATEMENT OF ACCOUNT</h1><div class="muted">Unpaid invoices as at ${esc(fmtDateTime(new Date()))}</div></div></div>
  <div class="grid"><div class="box"><h4>Customer</h4><b>${esc(d.name)}</b><br>${esc(d.phone ?? "")}</div>
  <div class="box"><h4>Summary</h4>${d.invoices.length} unpaid invoice${d.invoices.length === 1 ? "" : "s"}<br>Balance due: <b>${esc(money(total))}</b></div></div>
  <table class="items lines"><colgroup><col style="width:6%"><col style="width:14%"><col><col style="width:14%"><col style="width:14%"><col style="width:15%"><col style="width:11%"></colgroup>
  <thead><tr><th>#</th><th>Date</th><th>Invoice</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Balance</th><th class="r">Age</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="due"><span>TOTAL DUE</span><span>${esc(money(total))}</span></div>
  <p class="muted" style="margin-top:14px">Please settle the balance at ${esc(b.business.name)}${b.business.phone ? ` (Tel: ${esc(b.business.phone)})` : ""}. If you have already paid, please ignore this statement and accept our thanks.</p>
  ${a4Footer(b, false, Boolean(b.invoice.seal_on_invoice))}`;
  return shell(`Statement ${d.name}`, A4_CSS, body);
}

// ---------------------------------------------------------------- temporary receipt for a sale saved offline
export interface OfflineReceiptData {
  ref: string;
  createdAt: string;
  cashierName: string;
  customerName: string | null;
  vehicle: string | null;
  lines: { description: string; quantity: number; unit_price: number; line_discount: number }[];
  orderDiscount: number;
  total: number;
  paid: number;
}

export function offlineReceiptHtml(d: OfflineReceiptData, b: Branding): string {
  const r = roll(b);
  const css = `
  body{width:${r.width};margin:${r.margin};padding:2mm 0 6mm;font-size:${r.font};line-height:1.35;overflow-wrap:anywhere}
  .c{text-align:center}.r{text-align:right}.b{font-weight:700}.muted{color:#333;font-size:10.5px}
  hr{border:0;border-top:1px dashed #000;margin:6px 0}table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:1px 0}
  .grand td{font-size:14px;font-weight:800;border-top:1px solid #000;padding-top:4px}
  .box{border:2px solid #000;padding:4px;text-align:center;font-weight:800;margin:6px 0}`;
  const lines = d.lines
    .map((l) => `<tr><td colspan="2">${esc(l.description)}</td></tr><tr><td class="muted">${esc(qty(l.quantity))} × ${esc(money(l.unit_price, false))}${l.line_discount > 0 ? ` − ${esc(money(l.line_discount, false))}` : ""}</td><td class="r">${esc(money(l.quantity * l.unit_price - l.line_discount, false))}</td></tr>`)
    .join("");
  const body = `
  <div class="c">${logo(b, r.logo)}<div class="muted">${esc(b.business.address)}</div>${b.business.phone ? `<div class="muted">Tel: ${esc(b.business.phone)}</div>` : ""}</div>
  <div class="box">TEMPORARY RECEIPT<br><span style="font-weight:400;font-size:10px">Not an invoice · saved without internet</span></div>
  <table>
    <tr><td>Reference</td><td class="r b">${esc(d.ref)}</td></tr>
    <tr><td>Date</td><td class="r">${esc(fmtDateTime(d.createdAt))}</td></tr>
    <tr><td>Cashier</td><td class="r">${esc(d.cashierName)}</td></tr>
    ${d.customerName ? `<tr><td>Customer</td><td class="r">${esc(d.customerName)}</td></tr>` : ""}
    ${d.vehicle ? `<tr><td>Vehicle</td><td class="r b">${esc(d.vehicle)}</td></tr>` : ""}
  </table><hr><table>${lines}</table><hr>
  <table>
    ${d.orderDiscount > 0 ? `<tr><td>Discount</td><td class="r">-${esc(money(d.orderDiscount, false))}</td></tr>` : ""}
    <tr class="grand"><td>TOTAL</td><td class="r">${esc(money(d.total))}</td></tr>
    <tr><td>Paid</td><td class="r">${esc(money(d.paid))}</td></tr>
    ${d.total - d.paid > 0.004 ? `<tr><td class="b">Balance due</td><td class="r b">${esc(money(d.total - d.paid))}</td></tr>` : ""}
  </table><hr>
  <div class="c muted">The invoice number is given when the system is back online. Ask for your invoice on your next visit, quoting reference <b>${esc(d.ref)}</b>.</div>`;
  return shell(`Temporary receipt ${d.ref}`, css, body, r.attrs);
}

// ---------------------------------------------------------------- barcode labels
export interface LabelItem {
  name: string;
  code: string;
  price: number | null;
  copies: number;
}

/** A4 sheet of 3 × 8 labels (about 64 × 34 mm, common sticker sheets) or one label per strip on the receipt roll. */
export function barcodeLabelsHtml(items: LabelItem[], layout: "a4" | "roll", b: Branding, svg: (code: string, w: string, h: string) => string): string {
  const labels: string[] = [];
  for (const it of items) {
    for (let i = 0; i < Math.min(200, Math.max(1, it.copies)); i++) {
      labels.push(`<div class="lab"><div class="biz">${esc(b.business.name)}</div><div class="nm">${esc(it.name)}</div>${svg(it.code, "100%", layout === "a4" ? "11mm" : "13mm")}<div class="code">${esc(it.code)}</div>${it.price !== null ? `<div class="pr">${esc(money(it.price))}</div>` : ""}</div>`);
    }
  }
  if (layout === "a4") {
    const css = `@page{size:A4;margin:12.5mm 7mm}
    .sheet{display:grid;grid-template-columns:repeat(3,64mm);grid-auto-rows:34mm;column-gap:2.5mm}
    .lab{padding:2mm 3mm;overflow:hidden;text-align:center;break-inside:avoid;display:flex;flex-direction:column;justify-content:center;gap:.4mm}
    .biz{font-size:7px;color:#555;text-transform:uppercase;letter-spacing:.06em}.nm{font-size:9px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .code{font-family:Consolas,monospace;font-size:9px;letter-spacing:.08em}.pr{font-size:11px;font-weight:800}`;
    return shell("Barcode labels", css, `<div class="sheet">${labels.join("")}</div>`, "", false);
  }
  const r = roll(b);
  const css = `body{width:${r.width};margin:${r.margin};padding:0}
  .lab{padding:3mm 2mm 4mm;text-align:center;border-bottom:1px dashed #000;break-inside:avoid}
  .biz{font-size:9px;text-transform:uppercase;letter-spacing:.06em}.nm{font-size:12px;font-weight:700}
  .code{font-family:Consolas,monospace;font-size:11px;letter-spacing:.08em}.pr{font-size:14px;font-weight:800}`;
  return shell("Barcode labels", css, labels.join(""), r.attrs, false);
}
