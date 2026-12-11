import { createHmac } from "node:crypto";
import { serverEnv } from "@/lib/supabaseServer";

const TOKEN_SECONDS = 3600;

function base64Url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

/** HS256 database JWT a collector uses against PostgREST and Storage. */
export function mintCollectorDbToken(userId: string, nowSeconds = Math.floor(Date.now() / 1000)): {
  token: string;
  expiresAt: string;
} {
  const secret = serverEnv("SUPABASE_JWT_SECRET");
  if (!secret) throw new Error("SUPABASE_JWT_SECRET is not configured");

  const exp = nowSeconds + TOKEN_SECONDS;
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64Url(JSON.stringify({
    sub: userId,
    role: "authenticated",
    aud: "authenticated",
    scope: "collector_write",
    iat: nowSeconds,
    exp,
  }));
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return {
    token: `${header}.${payload}.${signature}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function collectorDbTokenConfigured(): boolean {
  return serverEnv("SUPABASE_JWT_SECRET").length > 0;
}
