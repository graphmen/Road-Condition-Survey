import { listAuditLogs } from "@/lib/auth/auditLog";
import { runAllHealthChecks } from "@/lib/system/healthChecks";
import {
  activeUserTrend,
  auditSeries,
  buildSystemOverview,
  fetchCategoryCounts,
  securitySnapshot,
} from "@/lib/system/inventory";
import { lokiConfigured, queryContainerLogs } from "@/lib/system/lokiQuery";
import {
  prometheusConfigured,
  queryHostPerformance,
  queryRequestLatency,
  queryRequestRateSeries,
} from "@/lib/system/prometheusQuery";

const SECURITY_ACTIONS = new Set([
  "USER_PASSWORD_RESET",
  "USER_PASSWORD_RECOVERED",
  "USER_BLOCKED",
  "USER_UNBLOCKED",
  "USER_SESSIONS_REVOKED",
  "USER_DELETED",
  "USER_CREATED",
  "DELETION_REQUESTED",
  "DELETION_APPROVED",
  "DELETION_REJECTED",
]);

export type FailuresQuery = {
  hours: number;
  source: "audit" | "container";
  page: number;
  pageSize: number;
  composeService?: string;
  errorsOnly: boolean;
};

export async function buildObservabilityOverview(hours: number) {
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

  return {
    success: true as const,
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
  };
}

export async function buildObservabilityMetrics(hours: number) {
  const [series, categories, latency, rateSeries, performance, activeUsers, security] =
    await Promise.all([
      auditSeries(hours),
      fetchCategoryCounts(),
      queryRequestLatency(hours),
      queryRequestRateSeries(hours),
      queryHostPerformance(hours),
      activeUserTrend(hours),
      securitySnapshot(hours),
    ]);

  return {
    success: true as const,
    checked_at: new Date().toISOString(),
    hours,
    audit: {
      per_hour: series.audit_per_hour,
      deletions_per_hour: series.deletions_per_hour,
      security_per_hour: series.security_per_hour,
      security_actions: series.security_actions,
      total_in_window: series.total_in_window,
    },
    active_users: {
      per_hour: activeUsers.per_hour,
      seen_in_window: activeUsers.seen_in_window,
      seen_7d: activeUsers.seen_7d,
    },
    security,
    surveys: {
      by_category: categories,
      total: Object.values(categories).reduce((a, b) => a + b, 0),
    },
    telemetry: {
      configured: prometheusConfigured(),
      available: latency.available || performance.available,
      latency,
      request_rate_series: rateSeries.points,
      host_cpu_percent: performance.machine.cpu_percent,
      detail: rateSeries.detail || latency.detail || performance.detail,
    },
    performance,
  };
}

export async function buildObservabilityFailures(query: FailuresQuery) {
  const { hours, source, page, pageSize, composeService, errorsOnly } = query;

  if (source === "container") {
    const logs = await queryContainerLogs({
      hours,
      page,
      pageSize,
      composeService,
      errorsOnly,
    });
    return {
      success: true as const,
      checked_at: new Date().toISOString(),
      hours,
      source: "container" as const,
      configured: logs.configured,
      available: logs.available,
      detail: logs.detail,
      filters: {
        compose_service: composeService || null,
        errors_only: errorsOnly,
      },
      containers: logs.containers,
      total: logs.total,
      page,
      page_size: pageSize,
      results: logs.results.map((row) => ({
        id: row.id,
        ts: row.ts,
        level: row.level,
        compose_service: row.compose_service,
        message: row.message,
        kind: "container" as const,
      })),
    };
  }

  const since = Date.now() - hours * 3600 * 1000;
  const logs = await listAuditLogs().catch(() => [] as Record<string, unknown>[]);
  const filtered = logs.filter((row) => {
    const t = Date.parse(String(row.created_at || ""));
    if (!Number.isFinite(t) || t < since) return false;
    return SECURITY_ACTIONS.has(String(row.action || ""));
  });
  const slice = filtered.slice(page * pageSize, page * pageSize + pageSize);

  return {
    success: true as const,
    checked_at: new Date().toISOString(),
    hours,
    source: "audit" as const,
    configured: true,
    available: true,
    filters: { errors_only: true },
    containers: [] as string[],
    total: filtered.length,
    page,
    page_size: pageSize,
    results: slice.map((row) => ({
      id: String(row.id || ""),
      ts: String(row.created_at || ""),
      level: String(row.action || "").includes("BLOCK") || String(row.action || "").includes("DELETE")
        ? "warn"
        : "info",
      action: String(row.action || ""),
      user_email: row.user_email ? String(row.user_email) : null,
      user_role: row.user_role ? String(row.user_role) : null,
      target_id: row.target_id ? String(row.target_id) : null,
      message: `${row.action || "EVENT"}${row.user_email ? ` by ${row.user_email}` : ""}`,
      kind: "audit" as const,
    })),
  };
}
