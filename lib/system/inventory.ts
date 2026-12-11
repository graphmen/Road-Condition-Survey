import { appDb } from "@/lib/auth/appDb";
import { listAuditLogs } from "@/lib/auth/auditLog";
import { categoryToTable } from "@/lib/surveyRow";

async function countExact(tableAndQuery: string): Promise<number> {
  try {
    const response = await appDb(tableAndQuery, {
      headers: { Prefer: "count=exact", Range: "0-0" },
    });
    const range = response.headers.get("content-range") || response.headers.get("Content-Range") || "";
    const match = range.match(/\/(\d+|\*)$/);
    if (match && match[1] !== "*") return Number(match[1]) || 0;
    if (!response.ok) return 0;
    const rows = (await response.json()) as unknown[];
    return Array.isArray(rows) ? rows.length : 0;
  } catch {
    return 0;
  }
}

export async function fetchCategoryCounts(): Promise<Record<string, number>> {
  const entries = Object.entries(categoryToTable);
  const results = await Promise.all(
    entries.map(async ([category, table]) => {
      const n = await countExact(`${table}?select=survey_id`);
      return [category, n] as const;
    })
  );
  return Object.fromEntries(results);
}

export async function buildSystemOverview() {
  const [usersActive, usersTotal, usersByRoleRows, pendingDeletions, lockedLogins, categories, audit] =
    await Promise.all([
      countExact("app_users?select=id&is_active=eq.true"),
      countExact("app_users?select=id"),
      appDb("app_users?select=role,is_active")
        .then(async (r) => (r.ok ? ((await r.json()) as Array<{ role: string; is_active: boolean }>) : []))
        .catch(() => [] as Array<{ role: string; is_active: boolean }>),
      countExact("app_deletion_requests?select=id&status=eq.pending"),
      countExact(`app_login_attempts?select=attempt_key&locked_until=gt.${encodeURIComponent(new Date().toISOString())}`),
      fetchCategoryCounts(),
      listAuditLogs().catch(() => [] as Record<string, unknown>[]),
    ]);

  const byRole: Record<string, number> = {};
  for (const row of usersByRoleRows) {
    const role = row.role || "unknown";
    byRole[role] = (byRole[role] || 0) + 1;
  }

  const surveysTotal = Object.values(categories).reduce((sum, n) => sum + n, 0);
  const recentAudit = audit.slice(0, 10).map((row) => ({
    id: String(row.id || ""),
    created_at: String(row.created_at || ""),
    action: String(row.action || ""),
    user_email: row.user_email ? String(row.user_email) : null,
    user_role: row.user_role ? String(row.user_role) : null,
  }));

  return {
    users: {
      total: usersTotal,
      active: usersActive,
      by_role: byRole,
    },
    surveys: {
      total: surveysTotal,
      by_category: categories,
    },
    deletions: {
      pending: pendingDeletions,
    },
    auth: {
      locked_logins: lockedLogins,
    },
    recent_audit: recentAudit,
  };
}

export function hourlyBuckets(hours: number): string[] {
  const keys: string[] = [];
  const now = Date.now();
  for (let i = hours - 1; i >= 0; i -= 1) {
    const d = new Date(now - i * 3600 * 1000);
    d.setMinutes(0, 0, 0);
    keys.push(d.toISOString());
  }
  return keys;
}

export function bucketHour(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  d.setMinutes(0, 0, 0);
  return d.toISOString();
}

const SECURITY_ACTIONS = new Set([
  "USER_PASSWORD_RESET",
  "USER_PASSWORD_RECOVERED",
  "USER_BLOCKED",
  "USER_UNBLOCKED",
  "USER_SESSIONS_REVOKED",
  "USER_DELETED",
  "USER_LOGIN",
]);

const SECURITY_ACTION_LABELS: Record<string, string> = {
  USER_PASSWORD_RESET: "Password reset",
  USER_PASSWORD_RECOVERED: "Password recovered",
  USER_BLOCKED: "Account blocked",
  USER_UNBLOCKED: "Account unblocked",
  USER_SESSIONS_REVOKED: "Sessions revoked",
  USER_DELETED: "User deleted",
  USER_LOGIN: "Sign-in",
};

export async function auditSeries(hours: number) {
  const logs = await listAuditLogs().catch(() => [] as Record<string, unknown>[]);
  const since = Date.now() - hours * 3600 * 1000;
  const keys = hourlyBuckets(hours);
  const counts = Object.fromEntries(keys.map((k) => [k, 0]));
  let securityCount = 0;
  const deletionKeys = Object.fromEntries(keys.map((k) => [k, 0]));
  const securityKeys = Object.fromEntries(keys.map((k) => [k, 0]));

  for (const row of logs) {
    const created = String(row.created_at || "");
    const t = Date.parse(created);
    if (!Number.isFinite(t) || t < since) continue;
    const bucket = bucketHour(created);
    if (bucket in counts) counts[bucket] += 1;
    const action = String(row.action || "");
    if (SECURITY_ACTIONS.has(action) && action !== "USER_LOGIN") {
      securityCount += 1;
      if (bucket in securityKeys) securityKeys[bucket] += 1;
    }
    if (action.startsWith("DELETION_")) {
      if (bucket in deletionKeys) deletionKeys[bucket] += 1;
    }
  }

  return {
    audit_per_hour: keys.map((t) => ({ t, v: counts[t] || 0 })),
    deletions_per_hour: keys.map((t) => ({ t, v: deletionKeys[t] || 0 })),
    security_per_hour: keys.map((t) => ({ t, v: securityKeys[t] || 0 })),
    security_actions: securityCount,
    total_in_window: Object.values(counts).reduce((a, b) => a + b, 0),
  };
}

type UserLoginRow = {
  id: string;
  email?: string | null;
  username?: string | null;
  role?: string | null;
  is_active?: boolean;
  last_login_at?: string | null;
  sessions_revoked_at?: string | null;
};

type LoginAttemptRow = {
  attempt_key: string;
  failures: number;
  window_started_at?: string | null;
  locked_until?: string | null;
};

/** Hourly unique users whose last_login_at falls in that hour (sign-in activity proxy). */
export async function activeUserTrend(hours: number) {
  const keys = hourlyBuckets(hours);
  const sinceIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const empty = Object.fromEntries(keys.map((k) => [k, 0]));

  let rows: UserLoginRow[] = [];
  try {
    const response = await appDb(
      `app_users?select=id,email,username,role,is_active,last_login_at,sessions_revoked_at&last_login_at=gte.${encodeURIComponent(sinceIso)}&order=last_login_at.desc`
    );
    if (response.ok) {
      rows = ((await response.json()) as UserLoginRow[]) || [];
    }
  } catch {
    rows = [];
  }

  const perHour = { ...empty };
  for (const row of rows) {
    const created = String(row.last_login_at || "");
    const bucket = bucketHour(created);
    if (bucket in perHour) perHour[bucket] += 1;
  }

  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const seen7d = rows.filter((r) => Date.parse(String(r.last_login_at || "")) >= weekAgo).length;

  return {
    per_hour: keys.map((t) => ({ t, v: perHour[t] || 0 })),
    seen_in_window: rows.length,
    seen_7d: seen7d,
    recent_sessions: rows.slice(0, 30).map((row) => {
      const last = String(row.last_login_at || "");
      const revoked = row.sessions_revoked_at ? Date.parse(String(row.sessions_revoked_at)) : NaN;
      const lastMs = Date.parse(last);
      const revokedAfterLogin = Number.isFinite(revoked) && Number.isFinite(lastMs) && revoked >= lastMs;
      return {
        id: String(row.id),
        label: String(row.username || row.email || row.id),
        role: String(row.role || "—"),
        last_login_at: last,
        status: !row.is_active ? "inactive" : revokedAfterLogin ? "revoked" : "active",
      };
    }),
  };
}

/** Security monitoring snapshot for System observability (no raw IPs or attempt keys). */
export async function securitySnapshot(hours: number) {
  const since = Date.now() - hours * 3600 * 1000;
  const nowIso = new Date().toISOString();
  const keys = hourlyBuckets(hours);

  const [logs, attemptsRes, activeTrend, lockedNow] = await Promise.all([
    listAuditLogs().catch(() => [] as Record<string, unknown>[]),
    appDb("app_login_attempts?select=attempt_key,failures,window_started_at,locked_until")
      .then(async (r) => (r.ok ? ((await r.json()) as LoginAttemptRow[]) : []))
      .catch(() => [] as LoginAttemptRow[]),
    activeUserTrend(hours),
    countExact(`app_login_attempts?select=attempt_key&locked_until=gt.${encodeURIComponent(nowIso)}`),
  ]);

  const securityPerHour = Object.fromEntries(keys.map((k) => [k, 0]));
  const reasonCounts = new Map<string, number>();
  const recentEvents: Array<{
    id: string;
    ts: string;
    action: string;
    label: string;
    user_email: string | null;
    user_role: string | null;
  }> = [];
  let securityActionTotal = 0;

  for (const row of logs) {
    const action = String(row.action || "");
    if (!SECURITY_ACTIONS.has(action) || action === "USER_LOGIN") continue;
    const created = String(row.created_at || "");
    const t = Date.parse(created);
    if (!Number.isFinite(t) || t < since) continue;
    securityActionTotal += 1;
    const bucket = bucketHour(created);
    if (bucket in securityPerHour) securityPerHour[bucket] += 1;
    const label = SECURITY_ACTION_LABELS[action] || action;
    reasonCounts.set(label, (reasonCounts.get(label) || 0) + 1);
    if (recentEvents.length < 20) {
      recentEvents.push({
        id: String(row.id || `${action}-${created}`),
        ts: created,
        action,
        label,
        user_email: row.user_email ? String(row.user_email) : null,
        user_role: row.user_role ? String(row.user_role) : null,
      });
    }
  }

  let keysWithFailures = 0;
  let openFailures = 0;
  for (const row of attemptsRes) {
    const failures = Number(row.failures) || 0;
    const locked = row.locked_until && Date.parse(String(row.locked_until)) > Date.now();
    if (locked) {
      reasonCounts.set("Account lockout", (reasonCounts.get("Account lockout") || 0) + 1);
    }
    if (failures > 0) {
      keysWithFailures += 1;
      openFailures += failures;
      reasonCounts.set("Wrong password attempts", (reasonCounts.get("Wrong password attempts") || 0) + failures);
    }
  }

  const signals: string[] = [];
  if (lockedNow > 0) signals.push(`${lockedNow} login key${lockedNow === 1 ? "" : "s"} currently locked`);
  if (keysWithFailures > 0) signals.push(`${keysWithFailures} throttle key${keysWithFailures === 1 ? "" : "s"} with open failures`);
  if (securityActionTotal > 0) {
    signals.push(`${securityActionTotal} security audit event${securityActionTotal === 1 ? "" : "s"} in window`);
  }
  if (signals.length === 0) signals.push("No lockouts or security audit events in this window");

  return {
    hours,
    successful_logins_per_hour: activeTrend.per_hour,
    security_events_per_hour: keys.map((t) => ({ t, v: securityPerHour[t] || 0 })),
    kpis: {
      locked_logins: lockedNow,
      keys_with_failures: keysWithFailures,
      open_failure_count: openFailures,
      security_actions: securityActionTotal,
      sessions_seen: activeTrend.seen_in_window,
      sessions_seen_7d: activeTrend.seen_7d,
    },
    failure_reasons: Array.from(reasonCounts.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    review_signals: signals,
    recent_events: recentEvents,
    recent_sessions: activeTrend.recent_sessions,
  };
}
