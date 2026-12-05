export const PERMISSIONS = [
  "view_dashboard", "create_sales", "apply_discounts", "change_prices", "custom_lines",
  "record_payments", "void_sales", "open_register", "close_register", "cash_movements",
  "view_expenses", "create_expenses", "manage_finance", "view_financials",
  "manage_inventory", "adjust_stock", "manage_suppliers", "manage_purchases",
  "manage_workshop", "manage_quotations", "view_reports", "manage_users",
  "manage_settings", "view_audit_logs",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_GROUPS: { title: string; items: { key: Permission; label: string; hint: string }[] }[] = [
  {
    title: "Sales & billing",
    items: [
      { key: "create_sales", label: "Create sales", hint: "Use the POS screen and issue invoices" },
      { key: "apply_discounts", label: "Apply discounts", hint: "Line and invoice discounts" },
      { key: "change_prices", label: "Change prices", hint: "Sell a part at a price other than its selling price" },
      { key: "custom_lines", label: "Custom invoice lines", hint: "Free-text lines with any amount" },
      { key: "record_payments", label: "Record payments", hint: "Take payment against outstanding invoices" },
      { key: "void_sales", label: "Void sales", hint: "Reverse a sale (stock and payments are reversed)" },
      { key: "manage_quotations", label: "Manage quotations", hint: "Create and update quotations" },
    ],
  },
  {
    title: "Cash register",
    items: [
      { key: "open_register", label: "Open register", hint: "Start a cash session with opening cash" },
      { key: "close_register", label: "Close register", hint: "Count cash and close the session (Z report)" },
      { key: "cash_movements", label: "Cash in / out", hint: "Add or remove cash from the drawer" },
    ],
  },
  {
    title: "Workshop & stock",
    items: [
      { key: "manage_workshop", label: "Manage workshop", hint: "Job cards, service records, vehicles" },
      { key: "manage_inventory", label: "Manage inventory", hint: "Add and edit spare parts" },
      { key: "adjust_stock", label: "Adjust stock", hint: "Stock in/out and stock count corrections" },
      { key: "manage_suppliers", label: "Manage suppliers", hint: "Supplier details" },
      { key: "manage_purchases", label: "Purchases", hint: "Purchase orders, goods receiving, supplier payments" },
    ],
  },
  {
    title: "Finance & reports",
    items: [
      { key: "view_dashboard", label: "View dashboard", hint: "Business dashboard" },
      { key: "view_expenses", label: "View expenses", hint: "See the expense list" },
      { key: "create_expenses", label: "Create expenses", hint: "Record and pay expenses" },
      { key: "view_financials", label: "View financials", hint: "Profit, account balances, ledger" },
      { key: "manage_finance", label: "Manage finance", hint: "Accounts, transfers, void expenses" },
      { key: "view_reports", label: "View reports", hint: "Reports module and exports" },
    ],
  },
  {
    title: "Administration",
    items: [
      { key: "manage_settings", label: "Manage settings", hint: "Business details, invoice text, registers" },
      { key: "view_audit_logs", label: "View audit logs", hint: "Read-only change history (admins only by database policy)" },
      { key: "manage_users", label: "Manage users", hint: "Reserved for admins" },
    ],
  },
];

export const PERMISSION_PRESETS: { name: string; permissions: Permission[] }[] = [
  { name: "Cashier", permissions: ["create_sales", "record_payments", "open_register", "close_register", "cash_movements", "manage_quotations"] },
  { name: "Workshop staff", permissions: ["manage_workshop", "manage_quotations", "create_sales"] },
  {
    name: "Manager",
    permissions: [
      "view_dashboard", "create_sales", "apply_discounts", "change_prices", "custom_lines", "record_payments", "void_sales",
      "open_register", "close_register", "cash_movements", "view_expenses", "create_expenses", "view_financials",
      "manage_inventory", "adjust_stock", "manage_suppliers", "manage_purchases", "manage_workshop", "manage_quotations", "view_reports",
    ],
  },
];
