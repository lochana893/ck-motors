import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { isNetworkError } from "@/lib/offline";
import type { RegisterRow, RegisterSession } from "@/lib/types";
import { useAuth } from "./AuthContext";
import { useSettings } from "./SettingsContext";

interface RegisterState {
  registers: RegisterRow[];
  registerId: string;
  setRegisterId: (id: string) => Promise<void>;
  session: RegisterSession | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const Ctx = createContext<RegisterState | null>(null);

// Last known registers and open session on this device, used when the app starts without internet.
const REG_CACHE = "ck.registerCache.v1";
interface RegCache { registers: RegisterRow[]; session: RegisterSession | null }
function readRegCache(): RegCache | null {
  try {
    return JSON.parse(localStorage.getItem(REG_CACHE) || "null") as RegCache | null;
  } catch {
    return null;
  }
}
function writeRegCache(c: RegCache) {
  try { localStorage.setItem(REG_CACHE, JSON.stringify(c)); } catch { /* ignore */ }
}

export function RegisterProvider({ children }: { children: ReactNode }) {
  const { session: auth, posReady } = useAuth();
  const { device, updateDevice } = useSettings();
  // Start from the last known state on this device (instant, also without internet); the server
  // answer replaces it a moment later.
  const [registers, setRegisters] = useState<RegisterRow[]>(() => readRegCache()?.registers ?? []);
  const [current, setCurrent] = useState<RegisterSession | null>(() => readRegCache()?.session ?? null);
  const [loading, setLoading] = useState(true);

  const registerId = device?.registerId && registers.some((r) => r.id === device.registerId) ? device.registerId : registers[0]?.id ?? "";

  const refresh = useCallback(async () => {
    if (!auth || !posReady) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const applyCache = () => {
      const c = readRegCache();
      if (!c) return false;
      setRegisters(c.registers);
      setCurrent(c.session);
      return true;
    };
    try {
      const { data: regs, error: regErr } = await supabase.from("pos_registers").select("id, name, is_active").eq("is_active", true).order("name");
      if (regErr && isNetworkError(regErr) && applyCache()) return;
      const list = (regs ?? []) as RegisterRow[];
      setRegisters(list);
      const chosen = device?.registerId && list.some((r) => r.id === device.registerId) ? device.registerId : list[0]?.id;
      if (!chosen) {
        setCurrent(null);
        writeRegCache({ registers: list, session: null });
        return;
      }
      const { data, error } = await supabase
        .from("pos_register_sessions")
        .select("*")
        .eq("register_id", chosen)
        .eq("status", "open")
        .maybeSingle();
      if (error && isNetworkError(error) && applyCache()) return;
      setCurrent((data as RegisterSession) ?? null);
      if (!error) writeRegCache({ registers: list, session: (data as RegisterSession) ?? null });
    } catch (err) {
      if (!(isNetworkError(err) && applyCache())) throw err;
    } finally {
      setLoading(false);
    }
  }, [auth, posReady, device?.registerId]);

  useEffect(() => {
    void refresh();
    // Refresh when the internet comes back (the saved copy may be out of date).
    const onOnline = () => void refresh();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [refresh]);

  const value = useMemo<RegisterState>(
    () => ({
      registers,
      registerId,
      setRegisterId: async (id) => updateDevice({ registerId: id }),
      session: current,
      loading,
      refresh,
    }),
    [registers, registerId, updateDevice, current, loading, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRegister(): RegisterState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useRegister outside RegisterProvider");
  return ctx;
}
