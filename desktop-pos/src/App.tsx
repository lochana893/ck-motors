import { useEffect, useState, type ComponentType } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { RegisterProvider } from "@/context/RegisterContext";
import { SettingsProvider } from "@/context/SettingsContext";
import { ToastProvider } from "@/context/ToastContext";
import { isConfigured } from "@/lib/supabase";
import { categoryNameMap, resetSchemaInfo } from "@/lib/schema";
import { NAV, canSee } from "@/app/nav";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import { RequirePermission } from "@/app/Guards";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { UpdateBanner } from "@/components/layout/Updates";
import { Spinner } from "@/components/ui/Display";
import { LoginPage } from "@/modules/auth/LoginPage";
import { ConnectionSetup } from "@/modules/auth/ConnectionSetup";
import { ChangePasswordModal } from "@/modules/auth/ChangePasswordModal";
import { DashboardPage } from "@/modules/dashboard/DashboardPage";
import { PosPage } from "@/modules/pos/PosPage";
import { RegisterPage } from "@/modules/register/RegisterPage";
import { SalesPage } from "@/modules/sales/SalesPage";
import { QuotationsPage } from "@/modules/quotations/QuotationsPage";
import { WorkshopPage } from "@/modules/workshop/WorkshopPage";
import { BookingsPage } from "@/modules/bookings/BookingsPage";
import { useBookingAlerts } from "@/app/useBookingAlerts";
import { RemindersPage } from "@/modules/reminders/RemindersPage";
import { CustomersPage } from "@/modules/customers/CustomersPage";
import { VehiclesPage } from "@/modules/vehicles/VehiclesPage";
import { InventoryPage } from "@/modules/inventory/InventoryPage";
import { SuppliersPage } from "@/modules/suppliers/SuppliersPage";
import { PurchasesPage } from "@/modules/purchases/PurchasesPage";
import { ExpensesPage } from "@/modules/expenses/ExpensesPage";
import { PaymentsPage } from "@/modules/payments/PaymentsPage";
import { AccountsPage } from "@/modules/accounts/AccountsPage";
import { ReportsPage } from "@/modules/reports/ReportsPage";
import { StaffPage } from "@/modules/staff/StaffPage";
import { SettingsPage } from "@/modules/settings/SettingsPage";
import { AuditPage } from "@/modules/audit/AuditPage";

const PAGES: Record<string, ComponentType> = {
  "/dashboard": DashboardPage,
  "/pos": PosPage,
  "/register": RegisterPage,
  "/sales": SalesPage,
  "/quotations": QuotationsPage,
  "/bookings": BookingsPage,
  "/workshop": WorkshopPage,
  "/reminders": RemindersPage,
  "/customers": CustomersPage,
  "/vehicles": VehiclesPage,
  "/inventory": InventoryPage,
  "/suppliers": SuppliersPage,
  "/purchases": PurchasesPage,
  "/expenses": ExpensesPage,
  "/payments": PaymentsPage,
  "/accounts": AccountsPage,
  "/reports": ReportsPage,
  "/staff": StaffPage,
  "/settings": SettingsPage,
  "/audit": AuditPage,
};

function useVersion() {
  const [version, setVersion] = useState("");
  useEffect(() => {
    void window.ck.app.info().then((i) => setVersion(i.version)).catch(() => setVersion(""));
  }, []);
  return version;
}

function Shell() {
  const { ready, session, profile, can, isAdmin, posReady } = useAuth();
  const version = useVersion();
  const userId = session?.user.id;
  const [pwPromptDone, setPwPromptDone] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    document.body.dataset.drawerOpen = drawer ? "1" : "0";
    const close = () => setDrawer(false);
    window.addEventListener("ck:close-drawer", close);
    return () => window.removeEventListener("ck:close-drawer", close);
  }, [drawer]);
  useBookingAlerts();

  // Column names are detected per signed-in user (anonymous probes can be blocked by RLS).
  useEffect(() => {
    resetSchemaInfo();
    if (userId) void categoryNameMap(true);
  }, [userId]);

  if (!ready) return <div className="flex h-full items-center justify-center"><Spinner label="Starting CK Motors POS…" /></div>;
  if (!session || !profile) return <LoginPage version={version} />;

  const visible = NAV.filter((n) => canSee(n, can, isAdmin));
  const home = visible.find((n) => !n.pos || posReady)?.path ?? "/settings";

  return (
    <RegisterProvider>
        <div className="flex h-full overflow-hidden bg-canvas text-ink">
          <Sidebar version={version} mobileOpen={drawer} onClose={() => setDrawer(false)} />
          <div className="flex min-w-0 flex-1 flex-col pt-[env(safe-area-inset-top)] md:pt-0">
            <Topbar onMenu={() => setDrawer(true)} />
            <UpdateBanner />
            <main className="min-h-0 flex-1 overflow-y-auto">
              <ErrorBoundary>
                <Routes>
                  {NAV.map((n) => {
                    const Page = PAGES[n.path]!;
                    return (
                      <Route
                        key={n.path}
                        path={n.path}
                        element={<RequirePermission any={n.any} adminOnly={n.adminOnly} pos={n.pos}><Page /></RequirePermission>}
                      />
                    );
                  })}
                  <Route path="*" element={<Navigate to={home} replace />} />
                </Routes>
              </ErrorBoundary>
            </main>
          </div>
        </div>
        <ChangePasswordModal open={Boolean(profile.must_change_password) && !pwPromptDone} temporary onClose={() => setPwPromptDone(true)} />
    </RegisterProvider>
  );
}

export function App() {
  if (!isConfigured) return <ConnectionSetup />;
  return (
    <HashRouter>
      <ToastProvider>
        <AuthProvider>
          <SettingsProvider>
            <Shell />
          </SettingsProvider>
        </AuthProvider>
      </ToastProvider>
    </HashRouter>
  );
}
