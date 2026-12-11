import { NextResponse } from "next/server";
import { canAccessSystemObservability, type UserProfile } from "@/components/helpers";
import {
  authFailure,
  authenticateRequest,
  forbidden,
  unauthorized,
} from "@/lib/auth/requestAuth";
import type { StoredUser } from "@/lib/auth/usersStore";

export type ObservabilityAuth = {
  user: UserProfile;
  stored: StoredUser;
};

/** Authenticate and require active developer role for System observability APIs. */
export async function requireObservabilityAccess(
  request: Request
): Promise<ObservabilityAuth | NextResponse> {
  let auth: ObservabilityAuth | null;
  try {
    auth = await authenticateRequest(request);
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }
  if (!auth) return unauthorized();
  if (!canAccessSystemObservability(auth.user)) {
    return forbidden("System observability is limited to System Developer accounts.");
  }
  return auth;
}

export function isAuthError(value: ObservabilityAuth | NextResponse): value is NextResponse {
  return value instanceof NextResponse;
}

export function clampHours(raw: string | null, fallback = 24): number {
  const n = Number.parseInt(raw || "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(48, n));
}
