/** Server-side PostgREST and Storage access. Never import this from a client component. */

function readEnv(name: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const value = env?.[name];
  return typeof value === "string" ? value.trim() : "";
}

let warnedAnonFallback = false;

export function serverEnv(name: string): string {
  return readEnv(name);
}

export function supabaseUrl(): string {
  return readEnv("SUPABASE_URL").replace(/\/$/, "");
}

/** Address phones and browsers use. On the VPS the server's SUPABASE_URL may be internal. */
export function supabasePublicUrl(): string {
  return (readEnv("SUPABASE_PUBLIC_URL") || readEnv("SUPABASE_URL")).replace(/\/$/, "");
}

export function supabaseAnonKey(): string {
  return readEnv("SUPABASE_ANON_KEY");
}

export function supabaseServiceKey(): string {
  return readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("SUPABASE_SERVICE_KEY");
}

/** Service role when it is set. One warning, then the anon key, so a half-configured deploy still answers. */
export function supabaseServerKey(): string {
  const serviceKey = supabaseServiceKey();
  if (serviceKey) return serviceKey;
  if (!warnedAnonFallback) {
    warnedAnonFallback = true;
    console.warn("SUPABASE_SERVICE_ROLE_KEY is not set; database calls are using the anon key.");
  }
  return supabaseAnonKey();
}

export function databaseConfigured(): boolean {
  return supabaseUrl().length > 0 && supabaseServerKey().length > 0;
}

export function supabaseRestHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const key = supabaseServerKey();
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    ...extra,
  };
}

export function supabaseWriteHeaders(): Record<string, string> {
  return supabaseRestHeaders({
    "Content-Type": "application/json",
    Prefer: "return=minimal,resolution=merge-duplicates",
  });
}
