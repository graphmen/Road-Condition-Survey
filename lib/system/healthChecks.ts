import { appDb } from "@/lib/auth/appDb";
import { databaseConfigured, serverEnv, supabaseAnonKey, supabaseUrl } from "@/lib/supabaseServer";

export const CHECK_TIMEOUT_MS = 4000;

export type ServiceStatus = "up" | "down" | "degraded" | "unknown";
export type OverallStatus = "ok" | "warning" | "problem" | "unknown";

export type ServiceHealth = {
  id: string;
  label: string;
  status: ServiceStatus;
  detail?: string;
  latency_ms?: number;
};

type ServiceProbe = (signal: AbortSignal) => Promise<Response>;

export function notConfigured(id: string, label: string): ServiceHealth {
  return { id, label, status: "unknown", detail: "Not configured" };
}

export async function checkService(id: string, label: string, probe: ServiceProbe): Promise<ServiceHealth> {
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

export async function checkGateway(): Promise<ServiceHealth> {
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

export async function checkDatabase(): Promise<ServiceHealth> {
  if (!databaseConfigured()) return notConfigured("postgres", "Postgres database");
  return checkService("postgres", "Postgres database", (signal) =>
    appDb("app_users?select=id&limit=1", { signal })
  );
}

function runningInCompose(): boolean {
  const supabase = serverEnv("SUPABASE_URL");
  return supabase.includes("supabase-api") || Boolean(serverEnv("GEOSERVER_URL"));
}

export async function checkGeoServer(): Promise<ServiceHealth> {
  const publicUrl = serverEnv("NEXT_PUBLIC_GEOSERVER_URL");
  const internalUrl = serverEnv("GEOSERVER_URL");
  const fallbackUrl = runningInCompose()
    ? "http://geoserver:8080/geoserver"
    : "http://127.0.0.1:8080/geoserver";
  // Prefer internal GeoServer for server-side probes so the browser public URL is not required here.
  const baseUrl = (internalUrl || (runningInCompose() ? fallbackUrl : publicUrl) || fallbackUrl).replace(
    /\/+$/,
    ""
  );
  const capabilitiesUrl = `${baseUrl}/wms?service=WMS&request=GetCapabilities`;
  return checkService("geoserver", "GeoServer WMS", (signal) =>
    fetch(capabilitiesUrl, { headers: { Accept: "application/xml" }, cache: "no-store", signal })
  );
}

export async function checkStorage(): Promise<ServiceHealth> {
  const baseUrl = supabaseUrl();
  if (!baseUrl) return notConfigured("storage", "Supabase Storage");
  return checkService("storage", "Supabase Storage", async (signal) => {
    const status = await fetch(`${baseUrl}/storage/v1/status`, { cache: "no-store", signal });
    if (status.status !== 404 && status.status !== 405) return status;
    return fetch(`${baseUrl}/storage/v1/bucket`, {
      headers: { apikey: supabaseAnonKey() },
      cache: "no-store",
      signal,
    });
  });
}

export async function checkFastApi(): Promise<ServiceHealth | null> {
  const authApiUrl =
    serverEnv("AUTH_API_URL") ||
    (serverEnv("NODE_ENV") === "development" ? "http://127.0.0.1:8001" : "");
  if (!authApiUrl) return null;
  return checkService("fastapi", "FastAPI Auth API", (signal) =>
    fetch(`${authApiUrl.replace(/\/+$/, "")}/health`, { cache: "no-store", signal })
  );
}

/** Check that a remote host is reachable — any HTTP response counts as "up". */
export async function checkReachable(
  id: string,
  label: string,
  probe: ServiceProbe
): Promise<ServiceHealth> {
  const startedAt = Date.now();
  try {
    await probe(AbortSignal.timeout(CHECK_TIMEOUT_MS));
    return { id, label, status: "up", latency_ms: Date.now() - startedAt };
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

/** Production Supabase Data API (motid-data.zingsa.dev) — phones upload to this. */
export async function checkProductionDataApi(): Promise<ServiceHealth> {
  const configured = serverEnv("PRODUCTION_DATA_URL");
  const baseUrl = (
    configured ||
    (runningInCompose() ? "http://supabase-api:8000" : "https://motid-data.zingsa.dev")
  ).replace(/\/+$/, "");
  return checkService("production-data-api", "Production Data API", async (signal) => {
    const status = await fetch(`${baseUrl}/storage/v1/status`, {
      cache: "no-store",
      signal,
    });
    if (status.status !== 404 && status.status !== 405) return status;
    return fetch(`${baseUrl}/health`, { cache: "no-store", signal });
  });
}

/** Production dashboard (motid.zingsa.dev) — collectors log in here. */
export async function checkProductionDashboard(): Promise<ServiceHealth> {
  const configured = serverEnv("PRODUCTION_DASHBOARD_URL");
  const baseUrl = (
    configured ||
    (runningInCompose() ? "http://127.0.0.1:3000" : "https://motid.zingsa.dev")
  ).replace(/\/+$/, "");
  return checkReachable("production-dashboard", "Production Dashboard", async (signal) => {
    // GET on a POST-only endpoint returns 405 when the server is up — still reachable.
    return fetch(`${baseUrl}/api/auth/login`, { method: "GET", cache: "no-store", signal });
  });
}

export function overallFromServices(services: ServiceHealth[]): OverallStatus {
  if (!services.length) return "unknown";
  const statuses = services.map((s) => s.status);
  if (statuses.every((s) => s === "unknown")) return "unknown";
  if (statuses.some((s) => s === "down")) return "problem";
  if (statuses.some((s) => s === "degraded" || s === "unknown")) return "warning";
  return "ok";
}

export async function runAllHealthChecks(): Promise<{
  checked_at: string;
  overall: OverallStatus;
  services: ServiceHealth[];
  production_services: ServiceHealth[];
}> {
  const services = await Promise.all([
    checkDatabase(),
    checkGateway(),
    checkGeoServer(),
    checkStorage(),
  ]);
  const fastapi = await checkFastApi();
  if (fastapi) services.push(fastapi);

  const production_services = await Promise.all([
    checkProductionDataApi(),
    checkProductionDashboard(),
  ]);

  return {
    checked_at: new Date().toISOString(),
    overall: overallFromServices(services),
    services,
    production_services,
  };
}
