import { NextResponse } from "next/server";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { runAllHealthChecks } from "@/lib/system/healthChecks";
import { isAuthError, requireObservabilityAccess } from "@/lib/system/observabilityAuth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/system/health");
  if (proxied) return proxied;

  const auth = await requireObservabilityAccess(request);
  if (isAuthError(auth)) return auth;

  const health = await runAllHealthChecks();
  return NextResponse.json({
    success: true,
    ...health,
  });
}
