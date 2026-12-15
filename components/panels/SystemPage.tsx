"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  Eraser,
  HardDrive,
  Inbox,
  KeyRound,
  Laptop,
  Network,
  Radio,
  RefreshCw,
  Server,
  Shield,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { authFetch } from "@/lib/authClient";
import {
  subscribeObservabilityLive,
  type ObservabilityLiveStatus,
} from "@/lib/system/observabilityLiveClient";

type ServiceStatus = "up" | "down" | "degraded" | "unknown";
type OverallStatus = "ok" | "warning" | "problem" | "unknown";

type ServiceHealth = {
  id: string;
  label: string;
  status: ServiceStatus;
  detail?: string;
  latency_ms?: number;
};

type HostPerformance = {
  configured: boolean;
  available: boolean;
  detail?: string;
  machine: {
    cpu_percent: number | null;
    memory_percent: number | null;
    memory_used_bytes: number | null;
    memory_total_bytes: number | null;
  };
  network: {
    receive_bytes_per_second: number | null;
    transmit_bytes_per_second: number | null;
  };
  storage: {
    disk_used_percent: number | null;
    disk_available_bytes: number | null;
    disk_size_bytes: number | null;
  };
  traffic: {
    request_rate_per_second: number | null;
    p95_ms: number | null;
    error_rate_percent: number | null;
  };
};

type ObsOverview = {
  success: boolean;
  checked_at: string;
  situation: { level: OverallStatus; flags: string[]; summary: string };
  platform_services: ServiceHealth[];
  production_services: ServiceHealth[];
  kpis: {
    services_up: number;
    services_total: number;
    pending_deletions: number;
    locked_logins: number;
    security_actions: number;
    surveys_total: number;
    users_active: number;
    p95_ms: number | null;
    request_rate_per_second: number | null;
    latency_configured: boolean;
  };
  unavailable: Array<{ id: string; label: string; detail: string }>;
};

type ObsMetrics = {
  success: boolean;
  audit: {
    per_hour: Array<{ t: string; v: number }>;
    deletions_per_hour: Array<{ t: string; v: number }>;
    security_per_hour?: Array<{ t: string; v: number }>;
  };
  active_users?: {
    per_hour: Array<{ t: string; v: number }>;
    seen_in_window: number;
    seen_7d: number;
  };
  security?: {
    hours: number;
    successful_logins_per_hour: Array<{ t: string; v: number }>;
    security_events_per_hour: Array<{ t: string; v: number }>;
    kpis: {
      locked_logins: number;
      keys_with_failures: number;
      open_failure_count: number;
      security_actions: number;
      sessions_seen: number;
      sessions_seen_7d: number;
    };
    failure_reasons: Array<{ reason: string; count: number }>;
    review_signals: string[];
    recent_events: Array<{
      id: string;
      ts: string;
      action: string;
      label: string;
      user_email: string | null;
      user_role: string | null;
    }>;
    recent_sessions: Array<{
      id: string;
      label: string;
      role: string;
      last_login_at: string;
      status: string;
    }>;
  };
  telemetry: {
    configured: boolean;
    available: boolean;
    request_rate_series: Array<{ t: string; v: number }>;
    detail?: string;
  };
  performance?: HostPerformance;
};

type FailureRow = {
  id: string;
  ts: string;
  level: string;
  message: string;
  kind: string;
  compose_service?: string;
};

const STATUS_COLORS: Record<ServiceStatus | OverallStatus, string> = {
  up: "#15803d",
  down: "#dc2626",
  degraded: "#d97706",
  unknown: "#64748b",
  ok: "#15803d",
  warning: "#d97706",
  problem: "#dc2626",
};

const HOUR_OPTIONS = [6, 24, 48] as const;
const OPS_CLEAR_KEY = "system-ops-cleared-before";

function readOpsClearWatermark(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(OPS_CLEAR_KEY);
  } catch {
    return null;
  }
}

function writeOpsClearWatermark(iso: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (iso) sessionStorage.setItem(OPS_CLEAR_KEY, iso);
    else sessionStorage.removeItem(OPS_CLEAR_KEY);
  } catch {
    /* ignore quota / private mode */
  }
}

function hourLabel(iso: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs < 1024) return `${Math.round(n)} B`;
  if (abs < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (abs < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

function formatRate(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${formatBytes(n)}/s`;
}

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n.toFixed(1)}%`;
}

interface SystemPageProps {
  onClose: () => void;
  lastSynced?: Date | null;
  onToast?: (msg: string, type: "success" | "error" | "info") => void;
}

export default function SystemPage({ onClose, lastSynced, onToast }: SystemPageProps) {
  const [hours, setHours] = useState<(typeof HOUR_OPTIONS)[number]>(24);
  const [overview, setOverview] = useState<ObsOverview | null>(null);
  const [metrics, setMetrics] = useState<ObsMetrics | null>(null);
  const [failures, setFailures] = useState<FailureRow[]>([]);
  const [containers, setContainers] = useState<string[]>([]);
  const [containerFilter, setContainerFilter] = useState<string>("all");
  const [logSource, setLogSource] = useState<"audit" | "container">("container");
  const [clearedBefore, setClearedBefore] = useState<string | null>(() => readOpsClearWatermark());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [liveStatus, setLiveStatus] = useState<ObservabilityLiveStatus>("connecting");
  const [liveCheckedAt, setLiveCheckedAt] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const composeQ =
        logSource === "container" && containerFilter !== "all"
          ? `&compose_service=${encodeURIComponent(containerFilter)}`
          : "";
      const [overviewRes, metricsRes, failuresRes] = await Promise.all([
        authFetch(`/api/system/observability/overview?hours=${hours}`),
        authFetch(`/api/system/observability/metrics?hours=${hours}`),
        authFetch(
          `/api/system/observability/failures?hours=${hours}&source=${logSource}&page_size=80&errors_only=1${composeQ}`
        ),
      ]);
      const overviewData = await overviewRes.json();
      const metricsData = await metricsRes.json();
      const failuresData = await failuresRes.json();

      if (!overviewRes.ok || !overviewData.success) {
        throw new Error(overviewData.error || `Overview failed (${overviewRes.status})`);
      }
      if (!metricsRes.ok || !metricsData.success) {
        throw new Error(metricsData.error || `Metrics failed (${metricsRes.status})`);
      }
      if (!failuresRes.ok || !failuresData.success) {
        throw new Error(failuresData.error || `Failures failed (${failuresRes.status})`);
      }

      setOverview(overviewData as ObsOverview);
      setMetrics(metricsData as ObsMetrics);
      setFailures((failuresData.results || []) as FailureRow[]);
      setContainers((failuresData.containers || []) as string[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load observability.");
    } finally {
      setLoading(false);
    }
  }, [hours, logSource, containerFilter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const unsubscribe = subscribeObservabilityLive({
      hours,
      source: logSource,
      composeService: containerFilter === "all" ? undefined : containerFilter,
      pageSize: 80,
      errorsOnly: true,
      onStatus: setLiveStatus,
      onOverview: (data) => {
        if (data && typeof data === "object" && (data as ObsOverview).success) {
          setOverview(data as ObsOverview);
          setError("");
        }
      },
      onMetrics: (data) => {
        if (data && typeof data === "object" && (data as ObsMetrics).success) {
          setMetrics(data as ObsMetrics);
        }
      },
      onFailures: (data) => {
        if (!data || typeof data !== "object") return;
        const payload = data as { success?: boolean; results?: FailureRow[]; containers?: string[] };
        if (!payload.success) return;
        setFailures(payload.results || []);
        setContainers(payload.containers || []);
      },
      onHeartbeat: (data) => {
        if (data && typeof data === "object" && "checked_at" in data) {
          setLiveCheckedAt(String((data as { checked_at: unknown }).checked_at));
        }
      },
      onError: (message) => {
        if (
          /too many live streams|session expired|developer access|no longer authorized|not signed in/i.test(
            message
          )
        ) {
          setError(message);
        }
      },
    });
    return unsubscribe;
  }, [hours, logSource, containerFilter]);

  useEffect(() => {
    if (!clearedBefore) return;
    if (!Number.isFinite(Date.parse(clearedBefore))) {
      writeOpsClearWatermark(null);
      setClearedBefore(null);
    }
  }, [clearedBefore]);

  const visibleFailures = useMemo(() => {
    if (!clearedBefore) return failures;
    const cut = Date.parse(clearedBefore);
    if (!Number.isFinite(cut)) return failures;
    return failures.filter((row) => {
      const ts = Date.parse(row.ts);
      // Keep unparseable timestamps visible rather than hiding them with Clear.
      if (!Number.isFinite(ts)) return true;
      return ts > cut;
    });
  }, [failures, clearedBefore]);

  const containerCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of visibleFailures) {
      const key = row.compose_service || "unknown";
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [visibleFailures]);

  const erroredContainers = useMemo(() => {
    const names = containers.length
      ? containers.filter((name) => (containerCounts.get(name) || 0) > 0)
      : Array.from(containerCounts.keys());
    return names.sort((a, b) => (containerCounts.get(b) || 0) - (containerCounts.get(a) || 0));
  }, [containers, containerCounts]);

  useEffect(() => {
    if (containerFilter === "all") return;
    if (!erroredContainers.includes(containerFilter)) {
      setContainerFilter("all");
    }
  }, [containerFilter, erroredContainers]);

  const auditChart = useMemo(
    () =>
      (metrics?.audit.per_hour || []).map((row) => ({
        label: hourLabel(row.t),
        audit: row.v,
        deletions: metrics?.audit.deletions_per_hour.find((d) => d.t === row.t)?.v || 0,
      })),
    [metrics]
  );

  const rateChart = useMemo(
    () =>
      (metrics?.telemetry.request_rate_series || []).map((row) => ({
        label: hourLabel(row.t),
        rate: Number(row.v.toFixed(3)),
      })),
    [metrics]
  );

  const activeUserChart = useMemo(
    () =>
      (metrics?.active_users?.per_hour || []).map((row) => ({
        label: hourLabel(row.t),
        active: row.v,
        security: metrics?.audit.security_per_hour?.find((d) => d.t === row.t)?.v || 0,
      })),
    [metrics]
  );

  const signInTrendChart = useMemo(
    () =>
      (metrics?.security?.successful_logins_per_hour || []).map((row) => ({
        label: hourLabel(row.t),
        successful: row.v,
        security: metrics?.security?.security_events_per_hour.find((d) => d.t === row.t)?.v || 0,
      })),
    [metrics]
  );

  const performance = metrics?.performance;
  const security = metrics?.security;
  const situationColor = STATUS_COLORS[overview?.situation.level || "unknown"];

  const copyLogs = async () => {
    const text = visibleFailures
      .map((row) => `${row.ts}\t[${row.level}]\t${row.compose_service || ""}\t${row.message}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text || "(empty)");
      onToast?.("Ops log copied.", "success");
    } catch {
      onToast?.("Could not copy logs.", "error");
    }
  };

  const clearLogs = () => {
    const stamp = new Date().toISOString();
    writeOpsClearWatermark(stamp);
    setClearedBefore(stamp);
    onToast?.("Ops log cleared. Older lines stay hidden for this browser session.", "info");
  };

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--bg-app)", overflow: "hidden" }}>
      {/* Single merged chrome */}
      <header
        style={{
          flexShrink: 0,
          background: "#fff",
          borderBottom: "2px solid var(--gold)",
          padding: "10px 18px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          boxShadow: "var(--shadow-sm)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <div style={{ width: 4, height: 22, background: "var(--green)", borderRadius: 2, flexShrink: 0 }} />
          <div
            style={{
              width: 32,
              height: 32,
              background: "var(--bg-active)",
              borderRadius: 8,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--green)",
              flexShrink: 0,
            }}
          >
            <Activity size={16} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-title)", fontSize: 15, fontWeight: 800, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              System observability
              <span style={{ background: "var(--bg-active)", color: "var(--green)", fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 10, border: "1px solid var(--border)" }}>
                Developer
              </span>
              <span
                title={
                  liveStatus === "live"
                    ? "Receiving live SSE updates"
                    : liveStatus === "reconnecting"
                      ? "Reconnecting live stream"
                      : liveStatus === "connecting"
                        ? "Connecting live stream"
                        : "Live stream off"
                }
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: liveStatus === "live" ? "var(--bg-active)" : "var(--bg-app)",
                  color:
                    liveStatus === "live"
                      ? "var(--green)"
                      : liveStatus === "reconnecting" || liveStatus === "connecting"
                        ? "var(--gold)"
                        : "var(--text-muted)",
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 7px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                }}
              >
                <Radio size={10} />
                {liveStatus === "live"
                  ? "Live"
                  : liveStatus === "reconnecting"
                    ? "Reconnecting"
                    : liveStatus === "connecting"
                      ? "Connecting"
                      : "Offline"}
              </span>
              {overview && (
                <span style={{ fontSize: 10, fontWeight: 800, color: situationColor, textTransform: "uppercase" }}>
                  {overview.situation.level}
                </span>
              )}
            </div>
            <div style={{ fontSize: 9.5, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.6px" }}>
              Roads Department · Zimbabwe
              {lastSynced && <span> · Last synced: {lastSynced.toLocaleTimeString()}</span>}
              {(liveCheckedAt || overview?.checked_at) && (
                <span>
                  {" "}
                  · Checked: {new Date(liveCheckedAt || overview!.checked_at).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
            {HOUR_OPTIONS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHours(h)}
                style={{
                  border: "none",
                  padding: "6px 10px",
                  background: hours === h ? "var(--green)" : "#fff",
                  color: hours === h ? "#fff" : "var(--text-secondary)",
                  fontSize: 11,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
              >
                {h}h
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "7px 12px",
              background: "#fff",
              color: "var(--text-secondary)",
              fontSize: 11,
              fontWeight: 700,
              cursor: loading ? "wait" : "pointer",
            }}
          >
            <RefreshCw size={13} className={loading ? "spin-icon" : ""} />
            {loading ? "Checking…" : "Refresh"}
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "var(--bg-app)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "7px 12px",
              fontSize: 11.5,
              fontWeight: 700,
              color: "var(--text-secondary)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            Back to Map
            <X size={13} />
          </button>
        </div>
      </header>

      <div style={{ flex: 1, overflow: "auto", padding: "14px 18px 18px" }}>
        {error && (
          <div
            role="alert"
            style={{
              marginBottom: 12,
              padding: "10px 12px",
              borderRadius: 8,
              border: "1px solid rgba(220,38,38,0.25)",
              background: "rgba(220,38,38,0.06)",
              color: "#b91c1c",
              fontSize: 12,
            }}
          >
            {error}
          </div>
        )}

        {overview && (
          <div
            style={{
              marginBottom: 12,
              padding: "10px 12px",
              borderRadius: 8,
              border: `1px solid ${situationColor}33`,
              background: `${situationColor}10`,
              display: "flex",
              gap: 8,
              alignItems: "center",
            }}
          >
            {overview.situation.level === "ok" ? (
              <CheckCircle2 size={16} color={situationColor} />
            ) : (
              <AlertTriangle size={16} color={situationColor} />
            )}
            <div style={{ fontSize: 12, color: "var(--text-primary)", fontWeight: 600 }}>{overview.situation.summary}</div>
            {overview.situation.flags.map((flag) => (
              <span
                key={flag}
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 7px",
                  borderRadius: 999,
                  background: "#fff",
                  border: "1px solid var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                {flag}
              </span>
            ))}
          </div>
        )}

        <SectionTitle>Performance</SectionTitle>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, marginBottom: 14 }}>
          <PerfCard
            icon={<Cpu size={14} />}
            title="Machine"
            rows={[
              ["CPU", pct(performance?.machine.cpu_percent)],
              ["Memory", pct(performance?.machine.memory_percent)],
              [
                "RAM",
                performance?.machine.memory_used_bytes != null
                  ? `${formatBytes(performance.machine.memory_used_bytes)} / ${formatBytes(performance.machine.memory_total_bytes)}`
                  : "—",
              ],
            ]}
            hint={!performance?.configured ? "Start observability overlay for host metrics" : performance.detail}
          />
          <PerfCard
            icon={<Network size={14} />}
            title="Network"
            rows={[
              ["Receive", formatRate(performance?.network.receive_bytes_per_second)],
              ["Transmit", formatRate(performance?.network.transmit_bytes_per_second)],
            ]}
            hint={!performance?.configured ? "Prometheus node-exporter" : undefined}
          />
          <PerfCard
            icon={<Activity size={14} />}
            title="Traffic"
            rows={[
              [
                "Req / sec",
                performance?.traffic.request_rate_per_second != null
                  ? performance.traffic.request_rate_per_second.toFixed(2)
                  : overview?.kpis.request_rate_per_second != null
                    ? overview.kpis.request_rate_per_second.toFixed(2)
                    : "—",
              ],
              [
                "API p95",
                performance?.traffic.p95_ms != null
                  ? `${performance.traffic.p95_ms} ms`
                  : overview?.kpis.p95_ms != null
                    ? `${overview.kpis.p95_ms} ms`
                    : "—",
              ],
              [
                "5xx rate",
                performance?.traffic.error_rate_percent != null
                  ? `${performance.traffic.error_rate_percent.toFixed(2)}%`
                  : "—",
              ],
            ]}
          />
          <PerfCard
            icon={<HardDrive size={14} />}
            title="Storage"
            rows={[
              ["Disk used", pct(performance?.storage.disk_used_percent)],
              ["Available", formatBytes(performance?.storage.disk_available_bytes)],
              ["Size", formatBytes(performance?.storage.disk_size_bytes)],
            ]}
            hint={
              overview?.platform_services.find((s) => s.id === "storage")
                ? `Storage API: ${overview.platform_services.find((s) => s.id === "storage")!.status}`
                : undefined
            }
          />
        </div>

        {overview && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8, marginBottom: 14 }}>
            <Kpi icon={<Server size={13} />} label="Services" value={`${overview.kpis.services_up}/${overview.kpis.services_total}`} />
            <Kpi icon={<Users size={13} />} label="Active users" value={String(overview.kpis.users_active)} />
            <Kpi icon={<Activity size={13} />} label="Surveys" value={overview.kpis.surveys_total.toLocaleString()} />
            <Kpi icon={<ShieldAlert size={13} />} label="Pending del." value={String(overview.kpis.pending_deletions)} />
            <Kpi icon={<AlertTriangle size={13} />} label="Locked logins" value={String(overview.kpis.locked_logins)} />
          </div>
        )}

        <SectionTitle>Services</SectionTitle>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8, marginBottom: 14 }}>
          {(overview?.platform_services || []).map((service) => {
            const color = STATUS_COLORS[service.status] || STATUS_COLORS.unknown;
            return (
              <article
                key={service.id}
                style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "10px 12px", background: "#fff" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 12, fontWeight: 800, color: "var(--text-primary)" }}>{service.label}</span>
                  <span style={{ fontSize: 10, fontWeight: 800, color, textTransform: "uppercase" }}>{service.status}</span>
                </div>
                <div style={{ marginTop: 4, fontSize: 10, color: "var(--text-muted)" }}>
                  {service.latency_ms != null ? `${service.latency_ms} ms` : service.detail || "—"}
                </div>
              </article>
            );
          })}
        </div>

        {/* Production services — external URLs collectors & phones reach through the internet */}
        {overview && overview.production_services && overview.production_services.length > 0 && (
          <>
            <SectionTitle>Production Services</SectionTitle>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginBottom: 14 }}>
              {overview.production_services.map((service) => {
                const color = STATUS_COLORS[service.status] || STATUS_COLORS.unknown;
                return (
                  <article
                    key={service.id}
                    style={{
                      border: `1px solid ${color}`,
                      borderRadius: 8,
                      padding: "10px 12px",
                      background: service.status === "down" ? "rgba(220,38,38,0.06)" : "#fff",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: "var(--text-primary)" }}>{service.label}</span>
                      <span style={{ fontSize: 10, fontWeight: 800, color, textTransform: "uppercase" }}>{service.status}</span>
                    </div>
                    <div style={{ marginTop: 4, fontSize: 10, color: "var(--text-muted)" }}>
                      {service.latency_ms != null ? `${service.latency_ms} ms` : service.detail || "—"}
                    </div>
                    <div style={{ marginTop: 6, fontSize: 9.5, color: "var(--text-muted)", fontStyle: "italic", wordBreak: "break-all" }}>
                      {service.id === "production-data-api" ? "motid-data.zingsa.dev" : "motid.zingsa.dev"}
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}

        <SectionTitle>Trends</SectionTitle>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10, marginBottom: 14 }}>
          <ChartCard title="Audit & deletions / hour">
            <ResponsiveContainer width="100%" height={140}>
              <AreaChart data={auditChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 9 }} width={24} />
                <Tooltip />
                <Area type="monotone" dataKey="audit" name="Audit" stroke="#006633" fill="rgba(0,102,51,0.18)" />
                <Area type="monotone" dataKey="deletions" name="Deletions" stroke="#d97706" fill="rgba(217,119,6,0.15)" />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="API request rate" subtitle={metrics?.telemetry.available ? "Prometheus" : metrics?.telemetry.detail}>
            <ResponsiveContainer width="100%" height={140}>
              <AreaChart data={rateChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} />
                <YAxis tick={{ fontSize: 9 }} width={32} />
                <Tooltip />
                <Area type="monotone" dataKey="rate" name="req/s" stroke="#0284c7" fill="rgba(2,132,199,0.15)" />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard
            title="Active users"
            subtitle={
              metrics?.active_users
                ? `${metrics.active_users.seen_in_window} seen in window · ${metrics.active_users.seen_7d} in ~7d (by last sign-in)`
                : "Users with last_login_at in this window"
            }
          >
            <ResponsiveContainer width="100%" height={160}>
              <AreaChart data={activeUserChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 9 }} width={28} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 10 }} />
                <Area type="monotone" dataKey="active" name="Sign-ins" stroke="#1d4ed8" fill="rgba(29,78,216,0.16)" strokeWidth={2} />
                <Area type="monotone" dataKey="security" name="Security events" stroke="#dc2626" fill="rgba(220,38,38,0.08)" strokeWidth={1.5} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        <SectionTitle>Security</SectionTitle>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, marginBottom: 12 }}>
          <Kpi icon={<KeyRound size={13} />} label="Locked keys" value={String(security?.kpis.locked_logins ?? overview?.kpis.locked_logins ?? 0)} />
          <Kpi icon={<ShieldAlert size={13} />} label="Open failures" value={String(security?.kpis.open_failure_count ?? 0)} />
          <Kpi icon={<Shield size={13} />} label="Security actions" value={String(security?.kpis.security_actions ?? overview?.kpis.security_actions ?? 0)} />
          <Kpi icon={<Laptop size={13} />} label="Sessions ~7d" value={String(security?.kpis.sessions_seen_7d ?? metrics?.active_users?.seen_7d ?? 0)} />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 10, marginBottom: 12 }}>
          <ChartCard title="Sign-in trend" subtitle="Successful last-login events vs security audit actions / hour">
            <ResponsiveContainer width="100%" height={170}>
              <BarChart data={signInTrendChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 9 }} width={28} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 10 }} />
                <Bar dataKey="successful" name="Successful" stackId="a" fill="#15803d" radius={[2, 2, 0, 0]} />
                <Bar dataKey="security" name="Security" stackId="a" fill="#dc2626" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <div style={{ marginTop: 6, fontSize: 10, color: "var(--text-muted)" }}>
              Window: {security?.kpis.sessions_seen ?? 0} successful · {security?.kpis.security_actions ?? 0} security
              actions · {security?.kpis.keys_with_failures ?? 0} keys with failures
            </div>
          </ChartCard>

          <ChartCard title="Failure reasons" subtitle="Throttle + security audit labels · raw attempt keys hidden">
            {(security?.failure_reasons?.length || 0) === 0 ? (
              <EmptyHint icon={<Inbox size={18} />} text="No sign-in failures or security actions in this window." />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {security!.failure_reasons.map((row) => (
                  <div
                    key={row.reason}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "7px 9px",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "var(--bg-app)",
                      fontSize: 11,
                    }}
                  >
                    <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{row.reason}</span>
                    <span style={{ color: "#dc2626", fontWeight: 800 }}>{row.count}</span>
                  </div>
                ))}
              </div>
            )}
          </ChartCard>

          <ChartCard title="Review signals" subtitle="Threshold indicators, not proof of compromise">
            <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.55 }}>
              {(security?.review_signals || ["No signals yet."]).map((signal) => (
                <li key={signal}>{signal}</li>
              ))}
            </ul>
            <div style={{ marginTop: 8, fontSize: 10, color: "var(--text-muted)" }}>
              IPs, device fingerprints, and login attempt keys are not displayed.
            </div>
          </ChartCard>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 10, marginBottom: 14 }}>
          <ChartCard title="Recent sessions" subtitle="Most recent sign-ins in window · status from active / revoked flags">
            {(security?.recent_sessions?.length || 0) === 0 ? (
              <EmptyHint icon={<Users size={18} />} text="No recent sessions in this window." />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflow: "auto" }}>
                {security!.recent_sessions.map((row) => (
                  <div
                    key={row.id}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr auto auto",
                      gap: 8,
                      alignItems: "center",
                      padding: "7px 8px",
                      borderBottom: "1px solid var(--border)",
                      fontSize: 11,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {row.label}
                      </div>
                      <div style={{ color: "var(--text-muted)", fontSize: 10 }}>{row.role}</div>
                    </div>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 800,
                        textTransform: "uppercase",
                        color: row.status === "active" ? "#15803d" : row.status === "revoked" ? "#64748b" : "#dc2626",
                      }}
                    >
                      {row.status}
                    </span>
                    <span style={{ color: "var(--text-muted)", fontSize: 10, whiteSpace: "nowrap" }}>
                      {row.last_login_at ? new Date(row.last_login_at).toLocaleString() : "—"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </ChartCard>

          <ChartCard title="Recent security events" subtitle="Password, block, revoke, and delete actions">
            {(security?.recent_events?.length || 0) === 0 ? (
              <EmptyHint icon={<Shield size={18} />} text="No security audit events in this window." />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflow: "auto" }}>
                {security!.recent_events.map((row) => (
                  <div
                    key={row.id}
                    style={{
                      padding: "7px 8px",
                      borderBottom: "1px solid var(--border)",
                      fontSize: 11,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{row.label}</span>
                      <span style={{ color: "var(--text-muted)", fontSize: 10, whiteSpace: "nowrap" }}>
                        {row.ts ? new Date(row.ts).toLocaleString() : "—"}
                      </span>
                    </div>
                    <div style={{ color: "var(--text-muted)", marginTop: 2 }}>
                      {row.user_email || "—"}
                      {row.user_role ? ` · ${row.user_role}` : ""}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ChartCard>
        </div>

        {/* Ops log: constrained height + container pane */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
          <SectionTitle style={{ marginBottom: 0 }}>Ops log</SectionTitle>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
              {(["audit", "container"] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => {
                    setLogSource(src);
                    if (src === "audit") setContainerFilter("all");
                  }}
                  style={{
                    border: "none",
                    padding: "6px 10px",
                    background: logSource === src ? "var(--green)" : "#fff",
                    color: logSource === src ? "#fff" : "var(--text-secondary)",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {src === "audit" ? "Audit / security" : "Container (Loki)"}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void copyLogs()} style={toolBtn}>
              <Copy size={12} /> Copy
            </button>
            <button type="button" onClick={clearLogs} style={toolBtn}>
              <Eraser size={12} /> Clear
            </button>
            {clearedBefore ? (
              <button
                type="button"
                onClick={() => {
                  writeOpsClearWatermark(null);
                  setClearedBefore(null);
                  onToast?.("Showing full ops log again.", "info");
                }}
                style={toolBtn}
              >
                Show all
              </button>
            ) : null}
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: logSource === "container" ? "minmax(0, 1fr) minmax(260px, 320px)" : "1fr",
            gap: 10,
            marginBottom: 14,
            alignItems: "stretch",
          }}
        >
          <div
            style={{
              background: "#0b1220",
              color: "#d1fae5",
              borderRadius: 10,
              border: "1px solid #1f2937",
              padding: 10,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
              fontSize: 11,
              height: "75vh",
              maxHeight: "75vh",
              overflow: "auto",
            }}
            role="log"
            aria-live="polite"
          >
            {visibleFailures.length === 0 ? (
              <div style={{ color: "#94a3b8" }}>
                {clearedBefore && failures.length > 0
                  ? `Cleared — hiding ${failures.length} older line${failures.length === 1 ? "" : "s"} (at or before ${new Date(clearedBefore).toLocaleString()}). New errors will still appear.`
                  : logSource === "container"
                    ? "No matching container lines for this filter."
                    : "No audit/security events in this window."}
              </div>
            ) : (
              visibleFailures.map((row) => (
                <div key={row.id} style={{ marginBottom: 6, lineHeight: 1.4 }}>
                  <span style={{ color: "#64748b" }}>{new Date(row.ts).toLocaleTimeString()}</span>{" "}
                  <span style={{ color: row.level === "error" || row.level === "warn" ? "#fbbf24" : "#34d399" }}>
                    [{row.level}]
                  </span>{" "}
                  {row.compose_service ? <span style={{ color: "#93c5fd" }}>{row.compose_service} </span> : null}
                  <span>{row.message}</span>
                </div>
              ))
            )}
          </div>

          {logSource === "container" && (
            <aside
              style={{
                border: "1px solid var(--border)",
                borderRadius: 10,
                background: "#fff",
                padding: 10,
                height: "75vh",
                maxHeight: "75vh",
                overflow: "auto",
                minWidth: 260,
              }}
              aria-label="Containers with errors"
            >
              <div style={{ fontSize: 10, fontWeight: 800, color: "var(--text-muted)", textTransform: "uppercase", marginBottom: 6 }}>
                Containers with errors
              </div>
              <button
                type="button"
                onClick={() => setContainerFilter("all")}
                style={containerBtn(containerFilter === "all")}
              >
                <span>All errors</span>
                <span style={{ color: "var(--text-muted)" }}>{visibleFailures.length}</span>
              </button>
              {erroredContainers.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setContainerFilter(name)}
                  style={containerBtn(containerFilter === name)}
                  title={name}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
                  <span style={{ color: "#dc2626", flexShrink: 0, fontWeight: 800 }}>{containerCounts.get(name) || 0}</span>
                </button>
              ))}
              {erroredContainers.length === 0 && (
                <div style={{ fontSize: 10, color: "var(--text-muted)", padding: "6px 4px" }}>
                  {clearedBefore && failures.length > 0
                    ? `${failures.length} older error line${failures.length === 1 ? "" : "s"} hidden by Clear.`
                    : "No containers reported errors in this window."}
                </div>
              )}
            </aside>
          )}
        </div>

        {(overview?.unavailable?.length || 0) > 0 && (
          <>
            <SectionTitle>Coverage gaps</SectionTitle>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
              {overview!.unavailable.map((item) => (
                <div key={item.id} style={{ border: "1px dashed var(--border)", borderRadius: 8, padding: 10, background: "#fff" }}>
                  <div style={{ fontSize: 12, fontWeight: 800 }}>{item.label}</div>
                  <div style={{ marginTop: 3, fontSize: 11, color: "var(--text-muted)" }}>{item.detail}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const toolBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: "6px 10px",
  background: "#fff",
  color: "var(--text-secondary)",
  fontSize: 11,
  fontWeight: 700,
  cursor: "pointer",
};

function containerBtn(active: boolean): React.CSSProperties {
  return {
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    gap: 8,
    alignItems: "center",
    border: "none",
    borderRadius: 6,
    padding: "6px 8px",
    marginBottom: 2,
    background: active ? "var(--bg-active)" : "transparent",
    color: active ? "var(--green)" : "var(--text-primary)",
    fontSize: 11,
    fontWeight: active ? 800 : 600,
    cursor: "pointer",
    textAlign: "left",
  };
}

function SectionTitle({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <h3
      style={{
        margin: "0 0 8px",
        fontSize: 11,
        fontWeight: 800,
        color: "var(--text-secondary)",
        textTransform: "uppercase",
        letterSpacing: "0.04em",
        ...style,
      }}
    >
      {children}
    </h3>
  );
}

function Kpi({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div style={{ background: "#fff", border: "1px solid var(--border)", borderRadius: 8, padding: "10px 12px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-muted)", fontSize: 9, fontWeight: 700, textTransform: "uppercase" }}>
        {icon}
        {label}
      </div>
      <div style={{ marginTop: 4, fontSize: 16, fontWeight: 900, color: "var(--text-primary)" }}>{value}</div>
    </div>
  );
}

function PerfCard({
  icon,
  title,
  rows,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  rows: Array<[string, string]>;
  hint?: string;
}) {
  return (
    <div style={{ background: "#fff", border: "1px solid var(--border)", borderRadius: 8, padding: "12px 14px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, color: "var(--text-primary)", fontSize: 12, fontWeight: 800 }}>
        <span style={{ color: "var(--green)" }}>{icon}</span>
        {title}
      </div>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 11, marginBottom: 4 }}>
          <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>{k}</span>
          <span style={{ color: "var(--text-primary)", fontWeight: 800 }}>{v}</span>
        </div>
      ))}
      {hint && <div style={{ marginTop: 6, fontSize: 10, color: "var(--text-muted)" }}>{hint}</div>}
    </div>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div style={{ background: "#fff", border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: "var(--text-primary)" }}>{title}</div>
      {subtitle && <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 4 }}>{subtitle}</div>}
      {children}
    </div>
  );
}

function EmptyHint({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div
      style={{
        border: "1px dashed var(--border)",
        borderRadius: 8,
        padding: "18px 12px",
        textAlign: "center",
        color: "var(--text-muted)",
        fontSize: 11,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        minHeight: 100,
        justifyContent: "center",
      }}
    >
      <span style={{ opacity: 0.7 }}>{icon}</span>
      {text}
    </div>
  );
}
