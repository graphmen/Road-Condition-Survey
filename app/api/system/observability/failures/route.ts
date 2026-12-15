import { NextResponse } from "next/server";
import { clampHours, isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";
import { buildObservabilityFailures } from "@/lib/system/observabilitySnapshots";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const url = new URL(request.url);
  const hours = clampHours(url.searchParams.get("hours"));
  const sourceRaw = (url.searchParams.get("source") || "audit").toLowerCase();
  const source = sourceRaw === "container" ? "container" : "audit";
  const page = Math.max(0, Number.parseInt(url.searchParams.get("page") || "0", 10) || 0);
  const pageSize = Math.max(
    1,
    Math.min(100, Number.parseInt(url.searchParams.get("page_size") || "40", 10) || 40)
  );
  const composeService = url.searchParams.get("compose_service") || undefined;
  const errorsOnly = url.searchParams.get("errors_only") !== "0";

  const body = await buildObservabilityFailures({
    hours,
    source,
    page,
    pageSize,
    composeService,
    errorsOnly,
  });
  return NextResponse.json(body);
}
