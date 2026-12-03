/// <reference types="vite/client" />
import type { CkBridge } from "../shared/ipc-types";

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

declare global {
  interface Window {
    ck: CkBridge;
  }
}
