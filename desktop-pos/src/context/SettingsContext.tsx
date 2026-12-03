import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DeviceSettings } from "../../shared/ipc-types";
import { supabase } from "@/lib/supabase";
import type { BusinessSettings, InvoiceSettings, ReceiptSettings } from "@/lib/types";
import logoFullUrl from "@/assets/ck-logo-full.png";
import { useAuth } from "./AuthContext";

const DEFAULT_BUSINESS: BusinessSettings = {
  name: "CK Motors",
  tagline: "Drive With Confidence",
  address: "Imbulgoda, Akuressa, Sri Lanka",
  phone: "",
  email: "",
  registration_no: "",
};
const DEFAULT_INVOICE: InvoiceSettings = { footer: "Thank you for choosing CK Motors.", terms: "", show_signature: true };
const DEFAULT_RECEIPT: ReceiptSettings = { footer: "Thank you! Drive with confidence.", paper_width_mm: 80 };

interface SettingsState {
  device: DeviceSettings | null;
  updateDevice: (patch: Partial<DeviceSettings>) => Promise<void>;
  business: BusinessSettings;
  invoice: InvoiceSettings;
  receipt: ReceiptSettings;
  reloadBusiness: () => Promise<void>;
  /** CK logo as a data: URL, for printed documents */
  logoDataUrl: string;
}

const Ctx = createContext<SettingsState | null>(null);

function applyTheme(theme: DeviceSettings["theme"]) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

async function toDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { session, posReady } = useAuth();
  const [device, setDevice] = useState<DeviceSettings | null>(null);
  const [business, setBusiness] = useState(DEFAULT_BUSINESS);
  const [invoice, setInvoice] = useState(DEFAULT_INVOICE);
  const [receipt, setReceipt] = useState(DEFAULT_RECEIPT);
  const [logoDataUrl, setLogo] = useState("");

  useEffect(() => {
    void window.ck.settings.get().then((s) => {
      setDevice(s);
      applyTheme(s.theme);
    });
    void toDataUrl(logoFullUrl).then(setLogo).catch(() => setLogo(""));
  }, []);

  const updateDevice = useCallback(async (patch: Partial<DeviceSettings>) => {
    const next = await window.ck.settings.set(patch);
    setDevice(next);
    applyTheme(next.theme);
  }, []);

  const reloadBusiness = useCallback(async () => {
    if (!session || !posReady) return;
    const { data, error } = await supabase.from("pos_settings").select("key, value");
    if (error || !data) return;
    for (const row of data as { key: string; value: Record<string, unknown> }[]) {
      if (row.key === "business") setBusiness({ ...DEFAULT_BUSINESS, ...(row.value as Partial<BusinessSettings>) });
      if (row.key === "invoice") setInvoice({ ...DEFAULT_INVOICE, ...(row.value as Partial<InvoiceSettings>) });
      if (row.key === "receipt") setReceipt({ ...DEFAULT_RECEIPT, ...(row.value as Partial<ReceiptSettings>) });
    }
  }, [session, posReady]);

  useEffect(() => {
    void reloadBusiness();
  }, [reloadBusiness]);

  const value = useMemo(
    () => ({ device, updateDevice, business, invoice, receipt, reloadBusiness, logoDataUrl }),
    [device, updateDevice, business, invoice, receipt, reloadBusiness, logoDataUrl],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSettings outside SettingsProvider");
  return ctx;
}
