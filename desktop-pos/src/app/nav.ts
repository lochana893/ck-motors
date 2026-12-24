import {
  BarChart3, Banknote, BellRing, Boxes, Building2, CalendarCheck, Car, FileText, History, LayoutDashboard, Landmark,
  Receipt, ScrollText, Settings, ShieldCheck, ShoppingCart, Truck, Users, Wallet, Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Permission } from "@/lib/permissions";

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Shown if the user has ANY of these. Empty = everyone. */
  any: Permission[];
  adminOnly?: boolean;
  /** Needs the POS database migrations */
  pos?: boolean;
  section: "Sales" | "Workshop" | "Stock" | "Finance" | "Admin";
}

export const NAV: NavItem[] = [
  { path: "/dashboard", label: "Dashboard", icon: LayoutDashboard, any: ["view_dashboard"], pos: true, section: "Sales" },
  { path: "/pos", label: "Point of Sale", icon: ShoppingCart, any: ["create_sales"], pos: true, section: "Sales" },
  { path: "/register", label: "Cash Register", icon: Banknote, any: ["open_register", "close_register", "cash_movements"], pos: true, section: "Sales" },
  { path: "/sales", label: "Sales History", icon: History, any: ["create_sales", "record_payments", "void_sales", "view_reports"], pos: true, section: "Sales" },
  { path: "/quotations", label: "Quotations", icon: FileText, any: ["manage_quotations"], pos: true, section: "Sales" },
  { path: "/bookings", label: "Bookings", icon: CalendarCheck, any: ["manage_workshop"], section: "Workshop" },
  { path: "/workshop", label: "Workshop / Job Cards", icon: Wrench, any: ["manage_workshop"], section: "Workshop" },
  { path: "/reminders", label: "Service Reminders", icon: BellRing, any: ["manage_workshop", "create_sales"], section: "Workshop" },
  { path: "/customers", label: "Customers", icon: Users, any: ["create_sales", "manage_workshop", "view_reports"], section: "Workshop" },
  { path: "/vehicles", label: "Vehicles", icon: Car, any: ["create_sales", "manage_workshop"], section: "Workshop" },
  { path: "/inventory", label: "Inventory", icon: Boxes, any: ["manage_inventory", "adjust_stock", "create_sales"], section: "Stock" },
  { path: "/suppliers", label: "Suppliers", icon: Building2, any: ["manage_suppliers", "manage_purchases"], section: "Stock" },
  { path: "/purchases", label: "Purchase Orders", icon: Truck, any: ["manage_purchases"], pos: true, section: "Stock" },
  { path: "/expenses", label: "Expenses", icon: Receipt, any: ["view_expenses", "create_expenses"], pos: true, section: "Finance" },
  { path: "/payments", label: "Income & Payments", icon: Wallet, any: ["record_payments", "view_financials"], pos: true, section: "Finance" },
  { path: "/accounts", label: "Financial Accounts", icon: Landmark, any: ["view_financials", "manage_finance"], pos: true, section: "Finance" },
  { path: "/reports", label: "Reports", icon: BarChart3, any: ["view_reports"], section: "Finance" },
  { path: "/staff", label: "Staff & Permissions", icon: ShieldCheck, any: [], adminOnly: true, section: "Admin" },
  { path: "/settings", label: "Settings", icon: Settings, any: [], section: "Admin" },
  { path: "/audit", label: "Audit Logs", icon: ScrollText, any: ["view_audit_logs"], section: "Admin" },
];


export function canSee(item: NavItem, can: (p: Permission) => boolean, isAdmin: boolean): boolean {
  if (item.adminOnly) return isAdmin;
  if (!item.any.length) return true;
  return item.any.some(can);
}
