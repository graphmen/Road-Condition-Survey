import { describeSyncResponse, fetchWithTimeout, syncTimeoutMs } from "./prepareSyncPayload.ts";
import { SessionEndedError } from "./photoUpload.ts";
import { resolveAuthApiBase } from "./serverConfig.ts";

export type DbToken = {
  token: string;
  expiresAt: string;
  supabaseUrl: string;
  anonKey: string;
};

const FRESH_MS = 5 * 60 * 1000;

let cached: DbToken | null = null;

function fresh(expiresAt: string): boolean {
  const at = Date.parse(expiresAt);
  return Number.isFinite(at) && at - Date.now() > FRESH_MS;
}

function looksLikeJwt(value: string): boolean {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

function httpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function clearDbToken(): void {
  cached = null;
}

/** Plant or drop the in-memory token. Logout and a failed refresh also clear it. */
export function replaceDbTokenCache(value: DbToken | null): void {
  cached = value;
}

export async function getDbToken(
  apiBase: string,
  sessionToken: string,
  options?: { forceRefresh?: boolean }
): Promise<DbToken | null> {
  if (!options?.forceRefresh && cached && fresh(cached.expiresAt)) return cached;

  const base = resolveAuthApiBase(apiBase);
  const res = await fetchWithTimeout(
    `${base}/api/auth/db-token`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
    },
    syncTimeoutMs(0)
  );

  if (res.status === 401) {
    cached = null;
    throw new SessionEndedError();
  }

  const json = (res.headers.get("content-type") || "").includes("json");
  if (res.status === 404 || res.status === 503 || !json) {
    cached = null;
    return null;
  }
  if (!res.ok) throw new Error(await describeSyncResponse(res));

  const data = await res.json().catch(() => null);
  const token = data?.token;
  const supabaseUrl = data?.supabase_url;
  const anonKey = data?.anon_key;
  const expiresAt = data?.expires_at;
  if (data?.success !== true) {
    cached = null;
    return null;
  }
  if (typeof token !== "string" || !looksLikeJwt(token)) {
    cached = null;
    return null;
  }
  if (typeof supabaseUrl !== "string" || !httpUrl(supabaseUrl)) {
    cached = null;
    return null;
  }
  if (typeof anonKey !== "string" || !anonKey) {
    cached = null;
    return null;
  }
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) {
    cached = null;
    return null;
  }

  cached = {
    token,
    expiresAt,
    supabaseUrl: supabaseUrl.replace(/\/$/, ""),
    anonKey,
  };
  return cached;
}
