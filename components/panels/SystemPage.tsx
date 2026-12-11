"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { authFetch } from "@/lib/authClient";

type ServiceStatus = "up" | "down" | "degraded" | "unknown";
type ServiceHealth = {
  id: string;
  label: string;
  status: ServiceStatus;
  detail?: string;
  latency_ms?: number;
};
type HealthResponse = {
  success: boolean;
  checked_at: string;
  services: ServiceHealth[];
};

const STATUS_COLORS: Record<ServiceStatus, string> = {
  up: "#15803d",
  down: "#dc2626",
  degraded: "#d97706",
  unknown: "#64748b",
};

export default function SystemPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await authFetch("/api/system/health");
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || `Health check failed (${response.status})`);
      }
      setHealth(data as HealthResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load system health.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--bg-app)", overflow: "hidden" }}>
      <div style={{ background: "linear-gradient(135deg, #003d1f 0%, #006633 100%)", padding: "18px 24px", color: "#fff", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 9, fontSize: 18, fontWeight: 900 }}>
              <Activity size={21} color="#FFD100" /> System health
            </h2>
            <p style={{ margin: "4px 0 0", color: "rgba(255,255,255,0.72)", fontSize: 11 }}>
              Developer-only service status checks
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            style={{ display: "inline-flex", alignItems: "center", gap: 7, border: "1px solid rgba(255,255,255,0.28)", borderRadius: 8, padding: "8px 13px", background: "rgba(255,255,255,0.12)", color: "#fff", fontSize: 11, fontWeight: 700, cursor: loading ? "wait" : "pointer" }}
          >
            <RefreshCw size={13} className={loading ? "spin-icon" : ""} />
            {loading ? "Checking…" : "Refresh"}
          </button>
        </div>
      </div>

      <div style={{ padding: 22, overflow: "auto", flex: 1 }}>
        <div style={{ marginBottom: 14, color: "var(--text-muted)", fontSize: 11 }} aria-live="polite">
          {health?.checked_at
            ? `Last checked: ${new Date(health.checked_at).toLocaleString()}`
            : loading ? "Checking services…" : "No health check completed yet"}
        </div>

        {error && (
          <div role="alert" style={{ marginBottom: 14, padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(220,38,38,0.25)", background: "rgba(220,38,38,0.06)", color: "#b91c1c", fontSize: 12 }}>
            {error}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12 }}>
          {health?.services.map((service) => {
            const color = STATUS_COLORS[service.status] || STATUS_COLORS.unknown;
            return (
              <article key={service.id} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 16, background: "#fff", boxShadow: "var(--shadow-sm)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <h3 style={{ margin: 0, fontSize: 13, fontWeight: 800, color: "var(--text-primary)" }}>{service.label}</h3>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color, fontSize: 10, fontWeight: 800, textTransform: "uppercase" }}>
                    <span style={{ width: 7, height: 7, borderRadius: "50%", background: color }} />
                    {service.status}
                  </span>
                </div>
                <div style={{ marginTop: 10, color: "var(--text-muted)", fontSize: 11 }}>
                  {service.detail || (service.latency_ms !== undefined ? `${service.latency_ms} ms` : "—")}
                </div>
                {service.detail && service.latency_ms !== undefined && (
                  <div style={{ marginTop: 5, color: "var(--text-muted)", fontSize: 10 }}>{service.latency_ms} ms</div>
                )}
              </article>
            );
          })}
        </div>

        {!health && loading && <div style={{ padding: 18, color: "var(--text-muted)", fontSize: 12 }}>Checking configured services…</div>}
      </div>
    </div>
  );
}