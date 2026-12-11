import { serverEnv } from "@/lib/supabaseServer";

const QUERY_TIMEOUT_MS = 8000;

export function lokiConfigured(): boolean {
  return Boolean(serverEnv("LOKI_URL").trim());
}

function lokiBase(): string {
  return serverEnv("LOKI_URL").replace(/\/+$/, "");
}

export type LokiLogLine = {
  id: string;
  ts: string;
  compose_service: string;
  level: string;
  message: string;
};

function inferLevel(line: string): string {
  const upper = line.toUpperCase();
  if (upper.includes("ERROR") || upper.includes("FATAL") || upper.includes("CRITICAL")) return "error";
  if (upper.includes("WARN")) return "warn";
  if (upper.includes("DEBUG")) return "debug";
  return "info";
}

/** Drop self-noise that floods "errors focus" without indicating an app fault. */
function isNoiseLine(service: string, message: string): boolean {
  const svc = service.toLowerCase();
  const low = message.toLowerCase();
  const trimmed = message.trim();

  // Loki querier/scheduler noise from cancelled or overlapped LogQL requests.
  if (svc.includes("loki")) {
    if (
      low.includes("context canceled") ||
      low.includes("context cancelled") ||
      low.includes("closing iterator") ||
      low.includes("error notifying scheduler") ||
      low.includes("error processing requests from scheduler") ||
      low.includes("error processing request") ||
      (low.includes("scheduler") && (low.includes("err=eof") || low.includes("code = canceled")))
    ) {
      return true;
    }
  }

  // GeoServer WMS "Exceptions=SE_XML" is a request parameter, not an exception payload.
  if (svc.includes("geoserver")) {
    if (/^exceptions\s*=\s*se_xml$/i.test(trimmed)) return true;
    if (
      low.includes("exceptions = se_xml") &&
      trimmed.length < 48 &&
      !low.includes("exceptionreport") &&
      !low.includes("org.geoserver")
    ) {
      return true;
    }
  }

  // Resolved bug: survey tables use survey_id, not id. Loki retains the old flood.
  if (/column\s+survey_\w+\.id\s+does\s+not\s+exist/i.test(message)) return true;

  return false;
}

function streamSelectorFor(composeService?: string): string {
  if (composeService) {
    const safe = composeService.replace(/[^a-zA-Z0-9_-]/g, "");
    return `{compose_service="${safe}"}`;
  }
  // Default: all compose services except Loki itself (its cancel/EOF lines dominate).
  return `{compose_service=~".+",compose_service!~".*loki.*"}`;
}

async function listComposeServices(): Promise<string[]> {
  if (!lokiConfigured()) return [];
  try {
    const response = await fetch(`${lokiBase()}/loki/api/v1/label/compose_service/values`, {
      cache: "no-store",
      signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: string[] };
    return (payload.data || []).filter(Boolean).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export async function queryContainerLogs(options: {
  hours: number;
  page: number;
  pageSize: number;
  composeService?: string;
  errorsOnly?: boolean;
}): Promise<{
  configured: boolean;
  available: boolean;
  total: number;
  results: LokiLogLine[];
  containers: string[];
  detail?: string;
}> {
  const empty = {
    configured: lokiConfigured(),
    available: false,
    total: 0,
    results: [] as LokiLogLine[],
    containers: [] as string[],
    detail: "LOKI_URL is not configured.",
  };
  if (!empty.configured) return empty;

  const endNs = `${Date.now()}000000`;
  const startNs = `${Date.now() - options.hours * 3600 * 1000}000000`;
  const streamSelector = streamSelectorFor(options.composeService);
  // Prefer real faults; bare "warn" alone pulls GeoServer request dumps.
  const pipe =
    options.errorsOnly === false
      ? ""
      : ' |~ "(?i)(\\berror\\b|fatal|exception|traceback|panic|does not exist)"';
  const query = `${streamSelector}${pipe}`;

  try {
    const fetchLimit = Math.min(500, Math.max(120, options.pageSize * (options.page + 4)));
    const [labels, response] = await Promise.all([
      listComposeServices(),
      fetch(
        `${lokiBase()}/loki/api/v1/query_range` +
          `?query=${encodeURIComponent(query)}` +
          `&start=${startNs}&end=${endNs}&limit=${fetchLimit}` +
          `&direction=backward`,
        {
          cache: "no-store",
          signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
        }
      ),
    ]);
    if (!response.ok) {
      return {
        ...empty,
        configured: true,
        containers: labels,
        detail: `Loki returned HTTP ${response.status}`,
      };
    }
    const payload = (await response.json()) as {
      data?: {
        result?: Array<{
          stream?: { compose_service?: string; container?: string };
          values?: Array<[string, string]>;
        }>;
      };
    };

    const lines: LokiLogLine[] = [];
    const seen = new Set<string>(labels);
    for (const stream of payload.data?.result || []) {
      const service = stream.stream?.compose_service || stream.stream?.container || "unknown";
      seen.add(service);
      for (const [tsNs, message] of stream.values || []) {
        const text = String(message).slice(0, 2000);
        if (isNoiseLine(service, text)) continue;
        const ms = Number(tsNs.slice(0, 13));
        lines.push({
          id: `${tsNs}-${lines.length}`,
          ts: Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString(),
          compose_service: service,
          level: inferLevel(text),
          message: text,
        });
      }
    }

    lines.sort((a, b) => (a.ts < b.ts ? 1 : -1));
    const start = options.page * options.pageSize;
    const page = lines.slice(start, start + options.pageSize);
    return {
      configured: true,
      available: true,
      total: lines.length,
      results: page,
      containers: Array.from(seen).sort((a, b) => a.localeCompare(b)),
    };
  } catch {
    return { ...empty, configured: true, detail: "Loki did not respond." };
  }
}
