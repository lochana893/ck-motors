import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl, validateConnection } from "../../shared/connection";

// The connection comes from the build (.env, optional) or from the first-run setup screen,
// which stores the project URL and PUBLIC anon key per computer. Service-role keys are refused.
const BUILD_URL = import.meta.env.VITE_SUPABASE_URL ?? "";
const BUILD_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

// Auth tokens are persisted by the Electron main process, encrypted with the OS keychain.
const encryptedStorage = {
  getItem: (key: string) => window.ck.session.get(key),
  setItem: (key: string, value: string) => window.ck.session.set(key, value),
  removeItem: (key: string) => window.ck.session.remove(key),
};

/** Live binding: assigned once by initSupabase() before the app renders. */
export let supabase: SupabaseClient = null as unknown as SupabaseClient;
export let SUPABASE_URL = "";
export let isConfigured = false;
export let connectionSource: "build" | "device" | "none" = "none";

export function initSupabase(deviceUrl: string, deviceKey: string) {
  let url = "";
  let key = "";
  if (BUILD_URL && BUILD_KEY && !validateConnection(BUILD_URL, BUILD_KEY)) {
    url = BUILD_URL;
    key = BUILD_KEY;
    connectionSource = "build";
  } else if (deviceUrl && deviceKey && !validateConnection(deviceUrl, deviceKey)) {
    url = deviceUrl;
    key = deviceKey;
    connectionSource = "device";
  }
  isConfigured = Boolean(url);
  SUPABASE_URL = url ? normalizeSupabaseUrl(url) : "";
  supabase = createClient(SUPABASE_URL || "https://not-configured.supabase.co", key || "not-configured", {
    auth: {
      storage: encryptedStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    global: { headers: { "x-client-info": "ck-motors-pos-desktop" } },
  });
}
