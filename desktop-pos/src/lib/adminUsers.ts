import type { AdminUsersRequest } from "../../shared/ipc-types";
import { supabase } from "@/lib/supabase";

// Admin user management (create / edit / reset password) goes through the website's
// /api/admin/users, which holds the service-role key on the server. The POS never has it:
// it sends only the signed-in admin's access token, and the website checks that the
// token belongs to an active administrator.

type WithoutToken<T> = T extends unknown ? Omit<T, "accessToken"> : never;

export interface WebsiteUser {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  role: "admin" | "staff" | "customer";
  status: string;
  must_change_password?: boolean;
}

export async function adminUsersRequest<T = unknown>(req: WithoutToken<AdminUsersRequest>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (!accessToken) throw new Error("Your sign-in has expired. Sign in again.");
  const result = await window.ck.adminUsers.request({ ...req, accessToken } as AdminUsersRequest);
  if (!result.ok) throw new Error(result.error);
  const { status, body } = result.data;
  const message = (body as { error?: unknown }).error;
  if (status === 401) {
    throw new Error("The website did not accept this sign-in. If the website has not been redeployed since the POS update, redeploy it and try again.");
  }
  if (status >= 400) throw new Error(typeof message === "string" && message ? message : `The website returned an error (${status}).`);
  return body as T;
}
