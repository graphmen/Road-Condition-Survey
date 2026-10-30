import { databaseConfigured, supabaseRestHeaders, supabaseUrl } from "@/lib/supabaseServer";

export const SIGN_IN_UNAVAILABLE_ERROR = "Sign-in is unavailable right now. Try again shortly.";

/** Postgres or PostgREST could not be reached. Callers turn this into HTTP 503. */
export class AppDbUnavailable extends Error {
  constructor() {
    super(SIGN_IN_UNAVAILABLE_ERROR);
    this.name = "AppDbUnavailable";
  }
}

export function isAppDbUnavailable(error: unknown): boolean {
  return error instanceof AppDbUnavailable || (error instanceof Error && error.name === "AppDbUnavailable");
}

export async function appDb(tableAndQuery: string, init: RequestInit = {}): Promise<Response> {
  if (!databaseConfigured()) throw new AppDbUnavailable();
  const headers = new Headers(supabaseRestHeaders());
  if (init.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  }
  try {
    return await fetch(`${supabaseUrl()}/rest/v1/${tableAndQuery}`, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch (error) {
    console.error("Database request failed:", error instanceof Error ? error.name : "error");
    throw new AppDbUnavailable();
  }
}

export async function appDbRead<T>(tableAndQuery: string): Promise<T> {
  const response = await appDb(tableAndQuery);
  if (!response.ok) {
    console.error("Database read failed:", response.status);
    throw new AppDbUnavailable();
  }
  return response.json() as Promise<T>;
}
