import { NavLink } from "react-router-dom";
import clsx from "clsx";
import { useState } from "react";
import { ChevronsLeft, ChevronsRight, KeyRound, LogOut } from "lucide-react";
import { ChangePasswordModal } from "@/modules/auth/ChangePasswordModal";
import markUrl from "@/assets/ck-mark.png";
import { NAV, canSee } from "@/app/nav";
import { useAuth } from "@/context/AuthContext";
import { useSettings } from "@/context/SettingsContext";
import { initials, titleCase } from "@/lib/format";
import { unsentCountFor } from "@/lib/offline";
import { ConfirmDialog } from "@/components/ui/Modal";

export function Sidebar({ version, mobileOpen = false, onClose }: { version: string; mobileOpen?: boolean; onClose?: () => void }) {
  const { can, isAdmin, isLimitedAdmin, profile, signOut, posReady, session } = useAuth();
  const [unsentWarn, setUnsentWarn] = useState(0);
  const askSignOut = () => {
    // Offline sales are sent only while their cashier is signed in, so warn before leaving.
    const n = unsentCountFor(session?.user.id);
    if (n > 0) setUnsentWarn(n);
    else void signOut();
  };
  const { device, updateDevice } = useSettings();
  // The collapsed rail is a desktop option; the phone drawer always shows labels.
  const collapsed = Boolean(device?.sidebarCollapsed) && !mobileOpen;
  const [pwOpen, setPwOpen] = useState(false);
  const items = NAV.filter((n) => canSee(n, can, isAdmin));
  const sections = [...new Set(items.map((i) => i.section))];

  return (
    <>
    {mobileOpen && <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={onClose} aria-hidden="true" />}
    <aside
      className={clsx(
        "flex h-full shrink-0 flex-col bg-side text-white transition-[width,transform] duration-200",
        "fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] pt-[env(safe-area-inset-top)] md:static md:z-auto md:max-w-none md:translate-x-0 md:pt-0",
        mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full",
        collapsed ? "md:w-[68px]" : "md:w-60",
      )}
      onClick={(e) => { if ((e.target as HTMLElement).closest("a")) onClose?.(); }}
    >
      <div className={clsx("flex h-16 items-center gap-3 border-b border-white/5", collapsed ? "justify-center px-2" : "px-4")}>
        <img src={markUrl} alt="CK Motors" className="size-10 rounded-lg" />
        {!collapsed && (
          <div className="leading-tight">
            <div className="text-[15px] font-extrabold tracking-wide"><span className="text-brand">CK</span> MOTORS</div>
            <div className="text-[10px] font-semibold tracking-[0.18em] text-white/45 uppercase">Point of Sale</div>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {sections.map((section) => (
          <div key={section} className="mb-3">
            {!collapsed && <div className="px-3 pb-1 text-[10px] font-semibold tracking-[0.14em] text-white/35 uppercase">{section}</div>}
            {items
              .filter((i) => i.section === section)
              .map((item) => {
                const Icon = item.icon;
                const disabled = item.pos && !posReady;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    title={collapsed ? item.label : disabled ? "Needs the POS database update" : undefined}
                    className={({ isActive }) =>
                      clsx(
                        "group relative mb-0.5 flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors",
                        collapsed && "justify-center px-0",
                        isActive ? "bg-side-3 text-white" : "text-white/65 hover:bg-side-2 hover:text-white",
                        disabled && "opacity-45",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-brand" />}
                        <Icon className={clsx("size-[18px] shrink-0", isActive && "text-brand")} />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </>
                    )}
                  </NavLink>
                );
              })}
          </div>
        ))}
      </nav>

      <div className="border-t border-white/5 p-2">
        <div className={clsx("flex items-center gap-3 rounded-md p-2", collapsed && "justify-center")}>
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold">{initials(profile?.full_name)}</div>
          {!collapsed && (
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-semibold">{profile?.full_name || profile?.email}</div>
              <div className="text-[11px] text-white/45">{isLimitedAdmin ? "Admin (limited)" : titleCase(profile?.role)}</div>
            </div>
          )}
          {!collapsed && (
            <button onClick={() => setPwOpen(true)} className="rounded p-1.5 text-white/50 hover:bg-side-3 hover:text-white" title="Change my password" aria-label="Change my password">
              <KeyRound className="size-4" />
            </button>
          )}
          {!collapsed && (
            <button onClick={askSignOut} className="rounded p-1.5 text-white/50 hover:bg-side-3 hover:text-white" title="Sign out" aria-label="Sign out">
              <LogOut className="size-4" />
            </button>
          )}
        </div>
        <div className={clsx("mt-1 flex items-center text-[10px] text-white/30", collapsed ? "justify-center" : "justify-between px-2")}>
          {!collapsed && <span>v{version}</span>}
          <button
            onClick={() => void updateDevice({ sidebarCollapsed: !collapsed })}
            className="hidden rounded p-1 md:inline-flex text-white/40 hover:bg-side-3 hover:text-white"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          </button>
        </div>
      </div>
    </aside>
    <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    <ConfirmDialog
      open={unsentWarn > 0}
      title="Sales not sent yet"
      message={<>
        <b>{unsentWarn} {unsentWarn === 1 ? "sale" : "sales"}</b> made without internet {unsentWarn === 1 ? "has" : "have"} not been sent to the system yet.
        They stay saved on this device and are sent the next time <b>you</b> sign in here with internet.
        To send them now, connect to the internet and wait until the top bar shows “all sent”.
      </>}
      confirmLabel="Sign out anyway"
      danger
      onConfirm={() => { setUnsentWarn(0); void signOut(); }}
      onClose={() => setUnsentWarn(0)}
    />
    </>
  );
}
