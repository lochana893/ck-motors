// Turns Supabase / network errors into messages a cashier can act on.

interface MaybePgError {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
  status?: number;
}

export class AppError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

export function isSchemaMissing(error: unknown): boolean {
  const e = error as MaybePgError;
  return e?.code === "PGRST202" || e?.code === "PGRST205" || e?.code === "42883" || e?.code === "42P01";
}

export function friendlyError(error: unknown): string {
  if (!error) return "Something went wrong.";
  const e = error as MaybePgError;
  const msg = e.message || String(error);
  if (/Failed to fetch|NetworkError|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|Load failed|fetch failed/i.test(msg)) {
    return "Cannot reach the CK Motors server. Check the internet connection and try again.";
  }
  if (isSchemaMissing(e)) {
    return "This feature needs the POS database update, which has not been installed yet. Ask the administrator to apply the POS migrations.";
  }
  if (e.code === "42501" || /permission denied/i.test(msg)) {
    const perm = msg.match(/Permission denied: ([a-z_]+)/)?.[1];
    return perm ? `You do not have permission to do this (${perm.replace(/_/g, " ")}).` : "You do not have permission to do this.";
  }
  if (/JWT expired|invalid JWT|refresh_token/i.test(msg)) {
    return "Your session has expired. Please sign in again.";
  }
  if (e.code === "23505") return "This record already exists.";
  if (e.code === "23503") return "This record is linked to other data and cannot be changed this way.";
  if (e.code === "P0001" || e.code === undefined) return msg;
  return msg;
}

export function throwIfError<T>(result: { data: T; error: unknown }): T {
  if (result.error) {
    const e = result.error as MaybePgError;
    throw Object.assign(new AppError(friendlyError(e), e.code), { raw: e });
  }
  return result.data;
}
