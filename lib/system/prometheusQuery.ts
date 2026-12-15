import { serverEnv } from "@/lib/supabaseServer";

const METRIC = "road_condition_http_request_duration_seconds";
// Keep short: a hanging prometheus DNS lookup must not starve other observability fetches.
const QUERY_TIMEOUT_MS = 2500;

export function prometheusConfigured(): boolean {
  return Boolean(serverEnv("PROMETHEUS_URL").trim());
}

function prometheusBase(): string {
  return serverEnv("PROMETHEUS_URL").replace(/\/+$/, "");
}

async function promFetch(pathAndQuery: string): Promise<unknown | null> {
  const base = prometheusBase();
  if (!base) return null;
  try {
    const response = await fetch(`${base}${pathAndQuery}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

function firstVectorValue(payload: unknown): number | null {
  const data = payload as {
    data?: { result?: Array<{ value?: [number, string] }> };
  };
  const raw = data?.data?.result?.[0]?.value?.[1];
  if (raw === undefined || raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function rangeSeries(payload: unknown): Array<{ t: string; v: number }> {
  const data = payload as {
    data?: { result?: Array<{ values?: Array<[number, string]> }> };
  };
  const values = data?.data?.result?.[0]?.values || [];
  return values
    .map(([ts, raw]) => {
      const v = Number(raw);
      if (!Number.isFinite(v)) return null;
      return { t: new Date(ts * 1000).toISOString(), v };
    })
    .filter((row): row is { t: string; v: number } => !!row);
}

export type LatencySnapshot = {
  configured: boolean;
  available: boolean;
  source: string;
  hours: number;
  latency_ms: { p50: number | null; p95: number | null; p99: number | null };
  request_rate_per_second: number | null;
  error_rate_percent: number | null;
  detail?: string;
};

export async function queryRequestLatency(hours: number): Promise<LatencySnapshot> {
  const base: LatencySnapshot = {
    configured: prometheusConfigured(),
    available: false,
    source: "Prometheus",
    hours,
    latency_ms: { p50: null, p95: null, p99: null },
    request_rate_per_second: null,
    error_rate_percent: null,
    detail: "PROMETHEUS_URL is not configured.",
  };
  if (!base.configured) return base;

  const window = `${hours}h`;
  const p95 = `histogram_quantile(0.95, sum by (le) (rate(${METRIC}_bucket[${window}])))`;
  const p50 = `histogram_quantile(0.50, sum by (le) (rate(${METRIC}_bucket[${window}])))`;
  const p99 = `histogram_quantile(0.99, sum by (le) (rate(${METRIC}_bucket[${window}])))`;
  const rate = `sum(rate(${METRIC}_count[${window}]))`;
  const err =
    `100 * sum(rate(${METRIC}_count{status_class="5xx"}[${window}])) ` +
    `/ clamp_min(sum(rate(${METRIC}_count[${window}])), 1e-12)`;

  const [p50Raw, p95Raw, p99Raw, rateRaw, errRaw] = await Promise.all([
    promFetch(`/api/v1/query?query=${encodeURIComponent(p50)}`),
    promFetch(`/api/v1/query?query=${encodeURIComponent(p95)}`),
    promFetch(`/api/v1/query?query=${encodeURIComponent(p99)}`),
    promFetch(`/api/v1/query?query=${encodeURIComponent(rate)}`),
    promFetch(`/api/v1/query?query=${encodeURIComponent(err)}`),
  ]);

  if (!p95Raw && !rateRaw) {
    return { ...base, detail: "Prometheus did not respond." };
  }

  const toMs = (seconds: number | null) => (seconds === null ? null : Math.round(seconds * 1000));

  return {
    configured: true,
    available: true,
    source: "Prometheus",
    hours,
    latency_ms: {
      p50: toMs(firstVectorValue(p50Raw)),
      p95: toMs(firstVectorValue(p95Raw)),
      p99: toMs(firstVectorValue(p99Raw)),
    },
    request_rate_per_second: firstVectorValue(rateRaw),
    error_rate_percent: firstVectorValue(errRaw),
  };
}

export async function queryRequestRateSeries(hours: number): Promise<{
  configured: boolean;
  available: boolean;
  points: Array<{ t: string; v: number }>;
  detail?: string;
}> {
  if (!prometheusConfigured()) {
    return { configured: false, available: false, points: [], detail: "PROMETHEUS_URL is not configured." };
  }
  const end = Math.floor(Date.now() / 1000);
  const start = end - hours * 3600;
  const step = hours <= 6 ? 60 : hours <= 24 ? 300 : 600;
  const query = `sum(rate(${METRIC}_count[5m]))`;
  const payload = await promFetch(
    `/api/v1/query_range?query=${encodeURIComponent(query)}&start=${start}&end=${end}&step=${step}`
  );
  if (!payload) {
    return { configured: true, available: false, points: [], detail: "Prometheus did not respond." };
  }
  return { configured: true, available: true, points: rangeSeries(payload) };
}

export async function queryHostCpuPercent(): Promise<number | null> {
  if (!prometheusConfigured()) return null;
  const expr = '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))';
  return firstVectorValue(await promFetch(`/api/v1/query?query=${encodeURIComponent(expr)}`));
}

export type HostPerformance = {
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

function roundOrNull(n: number | null, digits = 1): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export async function queryHostPerformance(hours: number): Promise<HostPerformance> {
  const empty: HostPerformance = {
    configured: prometheusConfigured(),
    available: false,
    detail: "PROMETHEUS_URL is not configured.",
    machine: {
      cpu_percent: null,
      memory_percent: null,
      memory_used_bytes: null,
      memory_total_bytes: null,
    },
    network: {
      receive_bytes_per_second: null,
      transmit_bytes_per_second: null,
    },
    storage: {
      disk_used_percent: null,
      disk_available_bytes: null,
      disk_size_bytes: null,
    },
    traffic: {
      request_rate_per_second: null,
      p95_ms: null,
      error_rate_percent: null,
    },
  };
  if (!empty.configured) return empty;

  const latency = await queryRequestLatency(hours);
  const exprs = {
    cpu: '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))',
    memPct:
      "100 * (1 - sum(node_memory_MemAvailable_bytes) / clamp_min(sum(node_memory_MemTotal_bytes), 1))",
    memUsed: "sum(node_memory_MemTotal_bytes) - sum(node_memory_MemAvailable_bytes)",
    memTotal: "sum(node_memory_MemTotal_bytes)",
    netRx: 'sum(rate(node_network_receive_bytes_total{device!~"lo|veth.*|docker.*|br-.*"}[5m]))',
    netTx: 'sum(rate(node_network_transmit_bytes_total{device!~"lo|veth.*|docker.*|br-.*"}[5m]))',
    diskSize:
      'sum(node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs",mountpoint="/"})',
    diskAvail:
      'sum(node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs",mountpoint="/"})',
  };

  const [cpu, memPct, memUsed, memTotal, netRx, netTx, diskSize, diskAvail] = await Promise.all(
    Object.values(exprs).map(async (expr) =>
      firstVectorValue(await promFetch(`/api/v1/query?query=${encodeURIComponent(expr)}`))
    )
  );

  const anyHost = [cpu, memPct, netRx, diskSize].some((v) => v !== null);
  const diskUsedPct =
    diskSize != null && diskAvail != null && diskSize > 0
      ? roundOrNull(100 * (1 - diskAvail / diskSize))
      : null;

  return {
    configured: true,
    available: anyHost || latency.available,
    detail: anyHost || latency.available ? undefined : "Prometheus did not return host metrics yet.",
    machine: {
      cpu_percent: roundOrNull(cpu),
      memory_percent: roundOrNull(memPct),
      memory_used_bytes: memUsed,
      memory_total_bytes: memTotal,
    },
    network: {
      receive_bytes_per_second: roundOrNull(netRx, 0),
      transmit_bytes_per_second: roundOrNull(netTx, 0),
    },
    storage: {
      disk_used_percent: diskUsedPct,
      disk_available_bytes: diskAvail,
      disk_size_bytes: diskSize,
    },
    traffic: {
      request_rate_per_second: latency.request_rate_per_second,
      p95_ms: latency.latency_ms.p95,
      error_rate_percent: latency.error_rate_percent,
    },
  };
}
