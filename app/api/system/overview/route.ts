import { NextResponse } from "next/server";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { buildSystemOverview } from "@/lib/system/inventory";
import { isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/system/overview");
  if (proxied) return proxied;

  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const overview = await buildSystemOverview();
  return NextResponse.json({
    success: true,
    checked_at: new Date().toISOString(),
    ...overview,
  });
}
