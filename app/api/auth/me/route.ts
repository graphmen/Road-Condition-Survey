import { NextResponse } from "next/server";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { authenticateRequest, authFailure, unauthorized } from "@/lib/auth/requestAuth";

export async function GET(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/auth/me");
  if (proxied) return proxied;

  try {
    const auth = await authenticateRequest(request);
    if (!auth) return unauthorized("Session expired. Please sign in again.");
    return NextResponse.json({ success: true, user: auth.user });
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }
}
