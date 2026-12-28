// Row shapes. Columns of website tables were verified against repo migrations and website code.

export type Role = "admin" | "staff" | "customer";
export type PayMethod = "cash" | "card" | "bank_transfer";
export type SaleStatus = "paid" | "partial" | "unpaid" | "voided";

export interface Profile {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  role: Role;
  status: string;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  district?: string | null;
  created_at?: string;
  /** Set by the website when an admin creates the account or resets its password. */
  must_change_password?: boolean | null;
}

export interface Vehicle {
  id: string;
  user_id: string | null;
  registration_number: string;
  brand: string | null;
  model: string | null;
  manufacture_year: number | null;
  vehicle_type: string | null;
  fuel_type: string | null;
  engine_capacity: string | null;
  transmission: string | null;
  mileage: number | null;
  chassis_number: string | null;
  engine_number: string | null;
  notes: string | null;
  created_at?: string;
}

export interface Part {
  id: string;
  part_name: string;
  /** Part code: inventory_parts.sku (website) or part_number (repo migration). */
  part_number: string | null;
  /** Category name (resolved from category_id when the website schema is used). */
  category: string;
  category_id: string | null;
  brand: string | null;
  supplier_id: string | null;
  purchase_price: number | null;
  selling_price: number | null;
  quantity_in_stock: number;
  minimum_stock_level: number;
  unit: string;
  is_active: boolean;
  notes: string | null;
  updated_at?: string;
}

export interface Supplier {
  id: string;
  /** suppliers.name (website) or supplier_name (repo migration). */
  supplier_name: string;
  contact_person: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  is_active: boolean;
}

export interface Technician {
  id: string;
  full_name: string;
  phone: string | null;
  specialization: string | null;
  status: "available" | "busy" | "inactive";
}

export const JOB_STATUSES = [
  "draft", "booked", "checked_in", "inspection", "diagnosing", "waiting_approval",
  "repairing", "cleaning", "quality_check", "ready", "delivered", "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface JobCard {
  id: string;
  job_card_number: string;
  booking_id: string | null;
  customer_id: string;
  vehicle_id: string;
  assigned_technician_id: string | null;
  current_mileage: number | null;
  fuel_level: string | null;
  customer_complaint: string | null;
  inspection_notes: string | null;
  requested_services: string | null;
  estimated_completion_at: string | null;
  status: JobStatus;
  internal_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServiceRecord {
  id: string;
  booking_id: string | null;
  job_card_id: string | null;
  user_id: string;
  vehicle_id: string;
  technician_name: string | null;
  mileage: number | null;
  service_date: string;
  services_performed: string;
  labour_cost: number;
  parts_cost: number;
  additional_cost: number;
  discount: number;
  total_cost: number;
  technician_notes: string | null;
  recommended_repairs: string | null;
  next_service_date: string | null;
  next_service_mileage: number | null;
  created_at: string;
}

export interface Sale {
  id: string;
  invoice_number: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  vehicle_id: string | null;
  vehicle_registration: string | null;
  job_card_id: string | null;
  service_record_id: string | null;
  register_session_id: string | null;
  subtotal: number;
  discount_total: number;
  total: number;
  paid_total: number;
  balance: number;
  status: SaleStatus;
  notes: string | null;
  cashier_id: string;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  line_no: number;
  line_type: "part" | "service" | "labour" | "custom" | "service_record";
  inventory_part_id: string | null;
  description: string;
  part_number: string | null;
  quantity: number;
  list_price: number | null;
  unit_price: number;
  line_discount: number;
  line_total: number;
  unit_cost: number | null;
}

export interface Payment {
  id: string;
  sale_id: string;
  payment_kind: "payment" | "refund";
  method: PayMethod;
  amount: number;
  reference: string | null;
  register_session_id: string | null;
  received_by: string;
  created_at: string;
}

/** A discount given after the sale, when the invoice was settled (POS database file 6). */
export interface SaleDiscount {
  id: string;
  sale_id: string;
  amount: number;
  reason: string;
  created_by: string;
  created_at: string;
}

export interface RegisterRow {
  id: string;
  name: string;
  is_active: boolean;
}

export interface RegisterSession {
  id: string;
  register_id: string;
  status: "open" | "closed";
  opened_by: string;
  opened_at: string;
  opening_float: number;
  closed_by: string | null;
  closed_at: string | null;
  expected_cash: number | null;
  counted_cash: number | null;
  variance: number | null;
  closing_notes: string | null;
}

export interface RegisterSummary {
  session_id: string;
  register_name: string;
  status: "open" | "closed";
  opened_at: string;
  opened_by_name: string | null;
  closed_at: string | null;
  closed_by_name: string | null;
  opening_float: number;
  expected_cash: number;
  counted_cash: number | null;
  variance: number | null;
  closing_notes: string | null;
  cash_by_type: Record<string, number>;
  payments_by_method: Record<string, number>;
  sales_count: number;
  sales_total: number;
  voided_count: number;
  discount_total: number;
}

export interface Account {
  id: string;
  name: string;
  account_type: string;
  is_active: boolean;
  opening_balance: number;
  balance: number;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  is_active: boolean;
}

export interface Expense {
  id: string;
  expense_number: string;
  category_id: string;
  expense_date: string;
  amount: number;
  description: string;
  payee: string | null;
  supplier_id: string | null;
  staff_profile_id: string | null;
  technician_id: string | null;
  status: "unpaid" | "paid" | "voided";
  payment_method: PayMethod | null;
  account_id: string | null;
  paid_at: string | null;
  is_recurring: boolean;
  recurrence: "weekly" | "monthly" | "yearly" | null;
  notes: string | null;
  created_at: string;
  void_reason: string | null;
}

export interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_id: string;
  status: "draft" | "ordered" | "partially_received" | "received" | "cancelled";
  order_date: string;
  expected_date: string | null;
  notes: string | null;
  total: number;
  created_at: string;
}

export interface PurchaseOrderItem {
  id: string;
  purchase_order_id: string;
  inventory_part_id: string;
  description: string;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost: number;
}

export interface Quotation {
  id: string;
  quotation_number: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  vehicle_id: string | null;
  vehicle_registration: string | null;
  valid_until: string | null;
  status: "draft" | "sent" | "accepted" | "rejected" | "expired" | "converted";
  subtotal: number;
  discount_total: number;
  total: number;
  notes: string | null;
  converted_sale_id: string | null;
  created_at: string;
}

export interface QuotationItem {
  id: string;
  quotation_id: string;
  line_no: number;
  line_type: "part" | "service" | "labour" | "custom";
  inventory_part_id: string | null;
  description: string;
  part_number: string | null;
  quantity: number;
  unit_price: number;
  line_discount: number;
  line_total: number;
}

export interface BusinessSettings {
  name: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  registration_no: string;
}

export interface InvoiceSettings {
  footer: string;
  terms: string;
  show_signature: boolean;
  /** Business seal / rubber stamp as a data: URL (PNG or WebP), stored in pos_settings. */
  seal_image?: string;
  /** Stamp the seal on A4 invoices and invoice PDFs. */
  seal_on_invoice?: boolean;
  /** Stamp the seal on thermal receipts too. */
  seal_on_receipt?: boolean;
}

export interface ReceiptSettings {
  footer: string;
  paper_width_mm: number;
}

export const PAY_METHOD_LABEL: Record<PayMethod, string> = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
};
