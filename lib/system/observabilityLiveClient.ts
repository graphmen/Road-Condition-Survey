import { getAuthToken } from "@/lib/authClient";

export type ObservabilityLiveStatus = "connecting" | "live" | "reconnecting" | "off";

export type ObservabilityLiveHandlers = {
  onOverview?: (data: unknown) => void;
  onMetrics?: (data: unknown) => void;
  onFailures?: (data: unknown) => void;
  onHeartbeat?: (data: unknown) => void;
  onError?: (message: string) => void;
  onStatus?: (status: ObservabilityLiveStatus) => void;
};

export type ObservabilityLiveOptions = {
  hours: number;
  source: "audit" | "container";
  composeService?: string;
  pageSize?: number;
  errorsOnly?: boolean;
} & ObservabilityLiveHandlers;

type SseFrame = { event: string; data: string };

const MAX_429_ATTEMPTS = 4;
/** Give the previous connection time to release its server slot. */
const RESUBSCRIBE_GAP_MS = 250;

function parseSseChunk(buffer: string): { frames: SseFrame[]; rest: string } {
  const frames: SseFrame[] = [];
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const block of parts) {
    if (!block.trim()) continue;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    frames.push({ event, data: dataLines.join("\n") });
  }
  return { frames, rest };
}

function buildStreamUrl(opts: ObservabilityLiveOptions): string {
  const params = new URLSearchParams();
  params.set("hours", String(opts.hours));
  params.set("source", opts.source);
  params.set("page_size", String(opts.pageSize ?? 80));
  params.set("errors_only", opts.errorsOnly === false ? "0" : "1");
  if (opts.composeService && opts.composeService !== "all") {
    params.set("compose_service", opts.composeService);
  }
  return `/api/system/observability/stream?${params.toString()}`;
}

/**
 * Subscribe to System observability SSE via fetch + Bearer.
 * EventSource cannot send Authorization, so we use a ReadableStream reader.
 * Returns an unsubscribe function.
 */
export function subscribeObservabilityLive(opts: ObservabilityLiveOptions): () => void {
  let stopped = false;
  let attempt = 0;
  let rateLimitHits = 0;
  const ac = new AbortController();

  const setStatus = (status: ObservabilityLiveStatus) => {
    if (!stopped) opts.onStatus?.(status);
  };

  const dispatch = (frame: SseFrame) => {
    let parsed: unknown = frame.data;
    try {
      parsed = JSON.parse(frame.data);
    } catch {
      /* keep raw */
    }
    switch (frame.event) {
      case "overview":
        opts.onOverview?.(parsed);
        break;
      case "metrics":
        opts.onMetrics?.(parsed);
        break;
      case "failures":
        opts.onFailures?.(parsed);
        break;
      case "heartbeat":
      case "ready":
        opts.onHeartbeat?.(parsed);
        break;
      case "error": {
        const msg =
          parsed && typeof parsed === "object" && "message" in parsed
            ? String((parsed as { message: unknown }).message)
            : "Stream error";
        const code =
          parsed && typeof parsed === "object" && "code" in parsed
            ? String((parsed as { code: unknown }).code)
            : "";
        opts.onError?.(msg);
        if (code === "unauthorized") {
          stopped = true;
          ac.abort();
          setStatus("off");
        }
        break;
      }
      default:
        break;
    }
  };

  const run = async () => {
    // Brief gap so a just-unsubscribed stream can release its server slot first.
    await delay(RESUBSCRIBE_GAP_MS, ac.signal);

    while (!stopped) {
      setStatus(attempt === 0 ? "connecting" : "reconnecting");
      const token = getAuthToken();
      if (!token) {
        opts.onError?.("Not signed in");
        setStatus("off");
        return;
      }

      try {
        const res = await fetch(buildStreamUrl(opts), {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "text/event-stream",
          },
          signal: ac.signal,
          cache: "no-store",
        });

        if (res.status === 401 || res.status === 403) {
          opts.onError?.(res.status === 401 ? "Session expired" : "Developer access required");
          setStatus("off");
          return;
        }
        if (res.status === 429) {
          rateLimitHits += 1;
          opts.onError?.("Too many live streams open — close another System tab");
          if (rateLimitHits >= MAX_429_ATTEMPTS) {
            setStatus("off");
            return;
          }
          setStatus("reconnecting");
          await delay(Math.min(30_000, 2000 * 2 ** (rateLimitHits - 1)), ac.signal);
          attempt += 1;
          continue;
        }
        if (!res.ok || !res.body) {
          throw new Error(`Stream HTTP ${res.status}`);
        }

        attempt = 0;
        rateLimitHits = 0;
        setStatus("live");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parsed = parseSseChunk(buffer);
          buffer = parsed.rest;
          for (const frame of parsed.frames) dispatch(frame);
          if (stopped) break;
        }
      } catch (err) {
        if (stopped || ac.signal.aborted) break;
        const message = err instanceof Error ? err.message : "Stream disconnected";
        opts.onError?.(message);
      }

      if (stopped || ac.signal.aborted) break;
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
      attempt += 1;
      setStatus("reconnecting");
      const ok = await delay(wait, ac.signal);
      if (!ok) break;
    }

    if (!stopped) setStatus("off");
  };

  void run();

  return () => {
    stopped = true;
    ac.abort();
    setStatus("off");
  };
}

function delay(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
