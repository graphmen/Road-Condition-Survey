import { NextResponse } from "next/server";
import {
  activeUserTrend,
  auditSeries,
  fetchCategoryCounts,
  securitySnapshot,
} from "@/lib/system/inventory";
import { clampHours, isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";
import {
  prometheusConfigured,
  queryHostPerformance,
  queryRequestLatency,
  queryRequestRateSeries,
} from "@/lib/system/prometheusQuery";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const hours = clampHours(new URL(request.url).searchParams.get("hours"));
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

  return NextResponse.json({
    success: true,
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
  });
}
