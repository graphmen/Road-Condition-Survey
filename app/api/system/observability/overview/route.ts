import { NextResponse } from "next/server";
import { clampHours, isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";
import { buildObservabilityOverview } from "@/lib/system/observabilitySnapshots";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const hours = clampHours(new URL(request.url).searchParams.get("hours"));
  const body = await buildObservabilityOverview(hours);
  return NextResponse.json(body);
}
