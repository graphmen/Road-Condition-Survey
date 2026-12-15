import { NextResponse } from "next/server";
import { clampHours, isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";
import {
  acquireObservabilityStreamSlot,
  createObservabilitySseStream,
  releaseObservabilityStreamSlot,
  SSE_RESPONSE_HEADERS,
} from "@/lib/system/observabilityStream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const userId = String(auth.user.id || auth.stored.id || "");
  if (!userId) {
    return NextResponse.json({ success: false, error: "Missing user id" }, { status: 500 });
  }

  if (!acquireObservabilityStreamSlot(userId)) {
    return NextResponse.json(
      {
        success: false,
        error: "Too many live observability streams for this account. Close another System tab and retry.",
      },
      { status: 429 }
    );
  }

  const url = new URL(request.url);
  const hours = clampHours(url.searchParams.get("hours"));
  const sourceRaw = (url.searchParams.get("source") || "container").toLowerCase();
  const source = sourceRaw === "audit" ? "audit" : "container";
  const page = Math.max(0, Number.parseInt(url.searchParams.get("page") || "0", 10) || 0);
  const pageSize = Math.max(
    1,
    Math.min(100, Number.parseInt(url.searchParams.get("page_size") || "80", 10) || 80)
  );
  const composeService = url.searchParams.get("compose_service") || undefined;
  const errorsOnly = url.searchParams.get("errors_only") !== "0";

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseObservabilityStreamSlot(userId);
  };

  const stream = createObservabilitySseStream(
    {
      hours,
      failures: {
        hours,
        source,
        page,
        pageSize,
        composeService,
        errorsOnly,
      },
    },
    request.signal,
    { request, onEnd: release }
  );

  return new Response(stream, { headers: { ...SSE_RESPONSE_HEADERS } });
}
