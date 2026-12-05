import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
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

export function RegisterProvider({ children }: { children: ReactNode }) {
  const { session: auth, posReady } = useAuth();
  const { device, updateDevice } = useSettings();
  const [registers, setRegisters] = useState<RegisterRow[]>([]);
  const [current, setCurrent] = useState<RegisterSession | null>(null);
  const [loading, setLoading] = useState(true);

  const registerId = device?.registerId && registers.some((r) => r.id === device.registerId) ? device.registerId : registers[0]?.id ?? "";

  const refresh = useCallback(async () => {
    if (!auth || !posReady) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data: regs } = await supabase.from("pos_registers").select("id, name, is_active").eq("is_active", true).order("name");
      const list = (regs ?? []) as RegisterRow[];
      setRegisters(list);
      const chosen = device?.registerId && list.some((r) => r.id === device.registerId) ? device.registerId : list[0]?.id;
      if (!chosen) {
        setCurrent(null);
        return;
      }
      const { data } = await supabase
        .from("pos_register_sessions")
        .select("*")
        .eq("register_id", chosen)
        .eq("status", "open")
        .maybeSingle();
      setCurrent((data as RegisterSession) ?? null);
    } finally {
      setLoading(false);
    }
  }, [auth, posReady, device?.registerId]);

  useEffect(() => {
    void refresh();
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
