import { NextResponse } from "next/server";
import { runAllHealthChecks } from "@/lib/system/healthChecks";
import { auditSeries, buildSystemOverview } from "@/lib/system/inventory";
import { lokiConfigured } from "@/lib/system/lokiQuery";
import { clampHours, isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";
import { prometheusConfigured, queryRequestLatency } from "@/lib/system/prometheusQuery";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const hours = clampHours(new URL(request.url).searchParams.get("hours"));
  const [health, overview, series, latency] = await Promise.all([
    runAllHealthChecks(),
    buildSystemOverview(),
    auditSeries(hours),
    queryRequestLatency(hours),
  ]);

  const unavailable: Array<{ id: string; label: string; detail: string }> = [];
  if (!prometheusConfigured()) {
    unavailable.push({
      id: "prometheus",
      label: "Prometheus",
      detail: "PROMETHEUS_URL is not set. Start docker-compose.observability.yml for latency KPIs.",
    });
  } else if (!latency.available) {
    unavailable.push({
      id: "prometheus",
      label: "Prometheus",
      detail: latency.detail || "Prometheus is configured but not reachable.",
    });
  }
  if (!lokiConfigured()) {
    unavailable.push({
      id: "loki",
      label: "Loki",
      detail: "LOKI_URL is not set. Start docker-compose.observability.yml for container logs.",
    });
  }

  const servicesUp = health.services.filter((s) => s.status === "up").length;
  const servicesDown = health.services.filter((s) => s.status === "down").length;
  const flags: string[] = [];
  if (servicesDown > 0) flags.push("service_down");
  if (overview.auth.locked_logins > 0) flags.push("locked_logins");
  if (overview.deletions.pending > 0) flags.push("pending_deletions");
  if (series.security_actions > 0) flags.push("security_actions");

  let level: "ok" | "warning" | "problem" | "unknown" = health.overall;
  if (level === "ok" && flags.length) level = "warning";

  return NextResponse.json({
    success: true,
    checked_at: new Date().toISOString(),
    hours,
    situation: {
      level,
      flags,
      summary:
        level === "ok"
          ? "All checked services are up."
          : level === "problem"
            ? "One or more services are down."
            : level === "warning"
              ? "Platform needs attention."
              : "Service status is incomplete.",
    },
    platform_services: health.services,
    production_services: health.production_services,
    overall: health.overall,
    kpis: {
      services_up: servicesUp,
      services_total: health.services.length,
      pending_deletions: overview.deletions.pending,
      locked_logins: overview.auth.locked_logins,
      security_actions: series.security_actions,
      surveys_total: overview.surveys.total,
      users_active: overview.users.active,
      p95_ms: latency.latency_ms.p95,
      request_rate_per_second: latency.request_rate_per_second,
      latency_configured: latency.configured && latency.available,
    },
    latency,
    unavailable,
  });
}
