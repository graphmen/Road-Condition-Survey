import { NextResponse } from "next/server";
import { listAuditLogs } from "@/lib/auth/auditLog";
import { queryContainerLogs } from "@/lib/system/lokiQuery";
import { clampHours, isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";

export const dynamic = "force-dynamic";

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

export async function GET(request: Request) {
  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const url = new URL(request.url);
  const hours = clampHours(url.searchParams.get("hours"));
  const source = (url.searchParams.get("source") || "audit").toLowerCase();
  const page = Math.max(0, Number.parseInt(url.searchParams.get("page") || "0", 10) || 0);
  const pageSize = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("page_size") || "40", 10) || 40));
  const composeService = url.searchParams.get("compose_service") || undefined;
  const errorsOnly = url.searchParams.get("errors_only") !== "0";

  if (source === "container") {
    const logs = await queryContainerLogs({
      hours,
      page,
      pageSize,
      composeService,
      errorsOnly,
    });
    return NextResponse.json({
      success: true,
      checked_at: new Date().toISOString(),
      hours,
      source: "container",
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
        kind: "container",
      })),
    });
  }

  const since = Date.now() - hours * 3600 * 1000;
  const logs = await listAuditLogs().catch(() => [] as Record<string, unknown>[]);
  const filtered = logs.filter((row) => {
    const t = Date.parse(String(row.created_at || ""));
    if (!Number.isFinite(t) || t < since) return false;
    return SECURITY_ACTIONS.has(String(row.action || ""));
  });
  const slice = filtered.slice(page * pageSize, page * pageSize + pageSize);

  return NextResponse.json({
    success: true,
    checked_at: new Date().toISOString(),
    hours,
    source: "audit",
    configured: true,
    available: true,
    filters: { errors_only: true },
    containers: [],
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
      kind: "audit",
    })),
  });
}
