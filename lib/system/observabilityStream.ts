import { canAccessSystemObservability } from "@/components/helpers";
import { authenticateRequest } from "@/lib/auth/requestAuth";
import {
  buildObservabilityFailures,
  buildObservabilityMetrics,
  buildObservabilityOverview,
  type FailuresQuery,
} from "@/lib/system/observabilitySnapshots";

export const OBSERVABILITY_STREAM_INTERVAL_MS = 10_000;
export const OBSERVABILITY_STREAM_MAX_PER_USER = 2;
/** Soft cap so zombie connections cannot hold slots forever. */
export const OBSERVABILITY_STREAM_MAX_MS = 20 * 60 * 1000;

const activeByUser = new Map<string, number>();

export function acquireObservabilityStreamSlot(userId: string): boolean {
  const current = activeByUser.get(userId) || 0;
  if (current >= OBSERVABILITY_STREAM_MAX_PER_USER) return false;
  activeByUser.set(userId, current + 1);
  return true;
}

export function releaseObservabilityStreamSlot(userId: string): void {
  const current = activeByUser.get(userId) || 0;
  if (current <= 1) {
    activeByUser.delete(userId);
    return;
  }
  activeByUser.set(userId, current - 1);
}

export type StreamQuery = {
  hours: number;
  failures: FailuresQuery;
};

function encodeSse(event: string, data: unknown): Uint8Array {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  return new TextEncoder().encode(payload);
}

async function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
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

async function stillAuthorized(request: Request): Promise<boolean> {
  try {
    const auth = await authenticateRequest(request);
    if (!auth) return false;
    return canAccessSystemObservability(auth.user);
  } catch {
    return false;
  }
}

/** Push one tick of overview + metrics + failures (same shapes as REST GETs). */
export async function pushObservabilityTick(
  enqueue: (chunk: Uint8Array) => void,
  query: StreamQuery
): Promise<void> {
  const [overview, metrics, failures] = await Promise.all([
    buildObservabilityOverview(query.hours),
    buildObservabilityMetrics(query.hours),
    buildObservabilityFailures(query.failures),
  ]);
  enqueue(encodeSse("overview", overview));
  enqueue(encodeSse("metrics", metrics));
  enqueue(encodeSse("failures", failures));
  enqueue(encodeSse("heartbeat", { checked_at: new Date().toISOString() }));
}

/**
 * ReadableStream that emits SSE snapshots on an interval until aborted.
 * Caller must hold/release the per-user slot around the response lifetime.
 */
export function createObservabilitySseStream(
  query: StreamQuery,
  signal: AbortSignal,
  options: { request: Request; onEnd?: () => void }
): ReadableStream<Uint8Array> {
  let running = true;
  const startedAt = Date.now();
  const endOnce = (() => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      options.onEnd?.();
    };
  })();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (chunk: Uint8Array) => {
        if (!running || signal.aborted) return;
        try {
          controller.enqueue(chunk);
        } catch {
          running = false;
        }
      };

      try {
        enqueue(
          encodeSse("ready", {
            interval_ms: OBSERVABILITY_STREAM_INTERVAL_MS,
            max_ms: OBSERVABILITY_STREAM_MAX_MS,
            hours: query.hours,
          })
        );

        while (running && !signal.aborted) {
          if (Date.now() - startedAt >= OBSERVABILITY_STREAM_MAX_MS) {
            enqueue(
              encodeSse("error", {
                message: "Live stream expired; reconnecting.",
                code: "stream_expired",
                checked_at: new Date().toISOString(),
              })
            );
            break;
          }

          const ok = await stillAuthorized(options.request);
          if (!ok) {
            enqueue(
              encodeSse("error", {
                message: "Session no longer authorized for System observability.",
                code: "unauthorized",
                checked_at: new Date().toISOString(),
              })
            );
            break;
          }

          try {
            await pushObservabilityTick(enqueue, query);
          } catch {
            enqueue(
              encodeSse("error", {
                message: "Unable to refresh live observability snapshot.",
                checked_at: new Date().toISOString(),
              })
            );
          }

          const slept = await sleep(OBSERVABILITY_STREAM_INTERVAL_MS, signal);
          if (!slept) break;
        }
      } finally {
        running = false;
        endOnce();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      running = false;
      endOnce();
    },
  });
}

export const SSE_RESPONSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;
