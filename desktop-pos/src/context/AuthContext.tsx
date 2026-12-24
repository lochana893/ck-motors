import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { SUPABASE_URL, supabase } from "@/lib/supabase";
import { friendlyError, isSchemaMissing } from "@/lib/errors";
import { isNetworkError } from "@/lib/offline";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import type { Profile } from "@/lib/types";

interface AuthState {
  ready: boolean;
  session: Session | null;
  profile: Profile | null;
  permissions: Set<Permission>;
  /** false when the POS migrations are not installed on the database yet */
  posReady: boolean;
  /** Active admin with full access. False for staff and for limited admins. */
  isAdmin: boolean;
  /** Admin account whose POS access a full admin has limited */
  isLimitedAdmin: boolean;
  can: (p: Permission) => boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
  /** true while the app runs on the saved sign-in because the server cannot be reached */
  offlineStart: boolean;
}

// Last successful sign-in details for this device, so the app can open (and bill offline)
// when it is started without internet. The server still checks everything when sales are sent.
const AUTH_CACHE = "ck.authCache.v1";
const AUTH_CACHE_DAYS = 14;
interface AuthCache { userId: string; profile: Profile; permissions: string[]; fullAdmin: boolean; posReady: boolean; at: string }

function readAuthCache(userId: string): AuthCache | null {
  try {
    const c = JSON.parse(localStorage.getItem(AUTH_CACHE) || "null") as AuthCache | null;
    if (!c || c.userId !== userId || Date.now() - Date.parse(c.at) > AUTH_CACHE_DAYS * 86_400_000) return null;
    return c;
  } catch {
    return null;
  }
}

/** The stored session even when its access token has expired (it is refreshed once online). */
async function storedSession(): Promise<Session | null> {
  try {
    const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
    const raw = await window.ck.session.get(`sb-${ref}-auth-token`);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s?.user?.id && s.refresh_token ? s : null;
  } catch {
    return null;
  }
}

const AuthCtx = createContext<AuthState | null>(null);

async function loadProfile(userId: string): Promise<Profile> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, email, phone, role, status, must_change_password")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(friendlyError(error));
  if (!data) throw new Error("Your user profile was not found. Contact the administrator.");
  return data as Profile;
}

function assertStaff(profile: Profile) {
  if (profile.role !== "admin" && profile.role !== "staff") {
    throw new Error("This application is for CK Motors staff only. Customer accounts cannot sign in here.");
  }
  if (profile.status !== "active") {
    throw new Error("Your account is not active. Contact the administrator.");
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [permissions, setPermissions] = useState<Set<Permission>>(new Set());
  const [posReady, setPosReady] = useState(true);
  const [fullAdmin, setFullAdmin] = useState(false);
  const [offlineStart, setOfflineStart] = useState(false);

  const loadPermissions = useCallback(async (p: Profile) => {
    const { data, error } = await supabase.rpc("pos_my_permissions");
    if (error) {
      if (isSchemaMissing(error)) {
        // POS migrations not installed: admins can still use website-backed modules.
        setPosReady(false);
        setPermissions(p.role === "admin" ? new Set(PERMISSIONS) : new Set());
        setFullAdmin(p.role === "admin");
        return;
      }
      throw new Error(friendlyError(error));
    }
    let full = false;
    if (p.role === "admin") {
      // pos_is_admin() is false for an admin whose POS access has been limited.
      const admin = await supabase.rpc("pos_is_admin");
      if (admin.error) throw new Error(friendlyError(admin.error));
      full = admin.data === true;
    }
    setPosReady(true);
    setFullAdmin(full);
    setPermissions(new Set((data as string[]).filter((x): x is Permission => (PERMISSIONS as readonly string[]).includes(x))));
  }, []);

  const hydrate = useCallback(
    async (s: Session | null) => {
      if (!s) {
        setSession(null);
        setProfile(null);
        setPermissions(new Set());
        setFullAdmin(false);
        setOfflineStart(false);
        try { localStorage.removeItem(AUTH_CACHE); } catch { /* ignore */ }
        return;
      }
      const p = await loadProfile(s.user.id);
      assertStaff(p);
      await loadPermissions(p);
      setProfile(p);
      setSession(s);
      setOfflineStart(false);
    },
    [loadPermissions],
  );

  // Save what the app needs to open without internet next time.
  useEffect(() => {
    if (!session || !profile || offlineStart) return;
    try {
      localStorage.setItem(AUTH_CACHE, JSON.stringify({ userId: session.user.id, profile, permissions: [...permissions], fullAdmin, posReady, at: new Date().toISOString() } satisfies AuthCache));
    } catch { /* ignore */ }
  }, [session, profile, permissions, fullAdmin, posReady, offlineStart]);

  /** Opens with the saved sign-in when the server cannot be reached. Returns false if there is none. */
  const startOffline = useCallback((s: Session): boolean => {
    const c = readAuthCache(s.user.id);
    if (!c) return false;
    setProfile(c.profile);
    setPermissions(new Set(c.permissions.filter((x): x is Permission => (PERMISSIONS as readonly string[]).includes(x))));
    setFullAdmin(c.fullAdmin);
    setPosReady(c.posReady);
    setSession(s);
    setOfflineStart(true);
    window.ck.app.log("warn", "started without internet using the saved sign-in");
    return true;
  }, []);

  // Back online after an offline start: load the real profile and permissions again.
  useEffect(() => {
    if (!offlineStart) return;
    let stop = false;
    const retry = async () => {
      if (stop) return;
      const { data } = await supabase.auth.getSession();
      if (!data.session) return; // still offline (token not refreshed yet)
      try {
        await hydrate(data.session);
      } catch (err) {
        if (!isNetworkError(err)) {
          await supabase.auth.signOut({ scope: "local" });
          await hydrate(null);
        }
      }
    };
    window.addEventListener("online", retry);
    const t = setInterval(() => void retry(), 30_000);
    return () => {
      stop = true;
      window.removeEventListener("online", retry);
      clearInterval(t);
    };
  }, [offlineStart, hydrate]);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(async ({ data, error }) => {
        try {
          if (!data.session && error && isNetworkError(error)) {
            // Expired token that could not be refreshed without internet.
            const s = await storedSession();
            if (s && startOffline(s)) return;
          }
          await hydrate(data.session);
        } catch (err) {
          window.ck.app.log("warn", `session restore failed: ${(err as Error).message}`);
          if (data.session && isNetworkError(err) && startOffline(data.session)) return;
          if (isNetworkError(err)) {
            // Keep the saved sign-in: the app asks to sign in only because it cannot check it now.
            await hydrate(null).catch(() => undefined);
            return;
          }
          await supabase.auth.signOut({ scope: "local" });
          await hydrate(null);
        }
      })
      .finally(() => active && setReady(true));

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") {
        void hydrate(null);
      } else if (event === "TOKEN_REFRESHED" && s) {
        setSession(s);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [hydrate, startOffline]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) {
        throw new Error(/invalid login/i.test(error.message) ? "Incorrect email or password." : friendlyError(error));
      }
      try {
        await hydrate(data.session);
        window.ck.app.log("info", `signed in: ${data.user?.id}`);
      } catch (err) {
        await supabase.auth.signOut({ scope: "local" });
        throw err;
      }
    },
    [hydrate],
  );

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: "local" });
    await hydrate(null);
  }, [hydrate]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      session,
      profile,
      permissions,
      posReady,
      isAdmin: profile?.role === "admin" && fullAdmin,
      isLimitedAdmin: profile?.role === "admin" && !fullAdmin,
      can: (p) => permissions.has(p),
      signIn,
      signOut,
      refreshPermissions: async () => {
        if (profile) await loadPermissions(profile);
      },
      offlineStart,
    }),
    [ready, session, profile, permissions, posReady, fullAdmin, signIn, signOut, loadPermissions, offlineStart],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
