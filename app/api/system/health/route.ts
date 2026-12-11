import { NextResponse } from "next/server";
import { canAccessSystemObservability } from "@/components/helpers";
import { appDb } from "@/lib/auth/appDb";
import { authFailure, authenticateRequest, forbidden, unauthorized } from "@/lib/auth/requestAuth";
import { databaseConfigured, serverEnv, supabaseAnonKey, supabaseUrl } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const CHECK_TIMEOUT_MS = 4000;

type ServiceStatus = "up" | "down" | "degraded" | "unknown";
type ServiceHealth = {
  id: string;
  label: string;
  status: ServiceStatus;
  detail?: string;
  latency_ms?: number;
};
type ServiceProbe = (signal: AbortSignal) => Promise<Response>;

function notConfigured(id: string, label: string): ServiceHealth {
  return { id, label, status: "unknown", detail: "Not configured" };
}

async function checkService(id: string, label: string, probe: ServiceProbe): Promise<ServiceHealth> {
  const startedAt = Date.now();
  try {
    const response = await probe(AbortSignal.timeout(CHECK_TIMEOUT_MS));
    const result: ServiceHealth = {
      id,
      label,
      status: response.ok ? "up" : "down",
      latency_ms: Date.now() - startedAt,
    };
    if (!response.ok) result.detail = `Health check returned HTTP ${response.status}`;
    return result;
  } catch {
    return {
      id,
      label,
      status: "down",
      detail: "Unavailable or timed out",
      latency_ms: Date.now() - startedAt,
    };
  }
}

async function checkGateway(): Promise<ServiceHealth> {
  const baseUrl = supabaseUrl();
  if (!baseUrl) return notConfigured("supabase-api", "Supabase API gateway");

  return checkService("supabase-api", "Supabase API gateway", async (signal) => {
    const health = await fetch(`${baseUrl}/health`, { cache: "no-store", signal });
    if (health.status !== 404 && health.status !== 405) return health;

    const anonKey = supabaseAnonKey();
    if (!anonKey) return health;
    return fetch(`${baseUrl}/rest/v1/`, {
      headers: { apikey: anonKey },
      cache: "no-store",
      signal,
    });
  });
}

async function checkDatabase(): Promise<ServiceHealth> {
  if (!databaseConfigured()) return notConfigured("postgres", "Postgres database");
  return checkService("postgres", "Postgres database", (signal) =>
    appDb("app_users?select=id&limit=1", { signal })
  );
}

async function checkGeoServer(): Promise<ServiceHealth> {
  const publicUrl = serverEnv("NEXT_PUBLIC_GEOSERVER_URL");
  const internalUrl = serverEnv("GEOSERVER_URL");
  const fallbackUrl = serverEnv("AUTH_API_URL")
    ? "http://geoserver:8080/geoserver"
    : "http://127.0.0.1:8080/geoserver";
  const baseUrl = (internalUrl || publicUrl || fallbackUrl).replace(/\/+$/, "");
  const capabilitiesUrl = `${baseUrl}/wms?service=WMS&request=GetCapabilities`;
  return checkService("geoserver", "GeoServer WMS", (signal) =>
    fetch(capabilitiesUrl, { headers: { Accept: "application/xml" }, cache: "no-store", signal })
  );
}

export async function GET(request: Request) {
  let auth;
  try {
    auth = await authenticateRequest(request);
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }

  if (!auth) return unauthorized();
  if (!canAccessSystemObservability(auth.user)) return forbidden();

  const services = await Promise.all([checkDatabase(), checkGateway(), checkGeoServer()]);
  const authApiUrl = serverEnv("AUTH_API_URL") || (
    serverEnv("NODE_ENV") === "development" ? "http://127.0.0.1:8001" : ""
  );
  if (authApiUrl) {
    services.push(await checkService("fastapi", "FastAPI Auth API", (signal) =>
      fetch(`${authApiUrl.replace(/\/+$/, "")}/health`, { cache: "no-store", signal })
    ));
  }

  return NextResponse.json({
    success: true,
    checked_at: new Date().toISOString(),
    services,
  });
}