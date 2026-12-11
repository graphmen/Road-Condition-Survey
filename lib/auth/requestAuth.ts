import { NextResponse } from "next/server";
import { canAccessWebDashboard, type UserProfile } from "@/components/helpers";
import { isAppDbUnavailable, SIGN_IN_UNAVAILABLE_ERROR } from "./appDb";
import { readSessionToken } from "./session";
import { findUserById, stripSecrets, type StoredUser } from "./usersStore";

export function getBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization") || request.headers.get("Authorization");
  if (!auth) return null;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

export function unavailable() {
  return NextResponse.json({ success: false, error: SIGN_IN_UNAVAILABLE_ERROR }, { status: 503 });
}

/** 503 when the account store cannot be reached. Null for every other error. */
export function authFailure(error: unknown): NextResponse | null {
  return isAppDbUnavailable(error) ? unavailable() : null;
}

export async function authenticateRequest(request: Request): Promise<{
  user: UserProfile;
  stored: StoredUser;
} | null> {
  const session = readSessionToken(getBearerToken(request));
  if (!session) return null;
  const stored = await findUserById(session.userId);
  if (!stored || !stored.is_active) return null;
  // An admin "sign out everywhere", block, or password reset ends older sessions
  const revokedAt = stored.sessions_revoked_at ? Date.parse(stored.sessions_revoked_at) : NaN;
  if (Number.isFinite(revokedAt) && session.issuedAt < revokedAt) return null;
  return { user: stripSecrets(stored), stored };
}

export function unauthorized(message = "Authentication required") {
  return NextResponse.json({ success: false, error: message }, { status: 401 });
}

export function forbidden(message = "Access denied") {
  return NextResponse.json({ success: false, error: message }, { status: 403 });
}

// Writes need a signed-in, unblocked account. Editing and hard deletes stay with dashboard roles;
// collectors ask for a deletion through /api/deletions instead. A phone survey carries the
// account that recorded it, and only that account may send it.
export async function rejectWriter(req: Request, dashboardOnly: boolean, recordedBy?: unknown): Promise<NextResponse | null> {
  let auth: { user: UserProfile; stored: StoredUser } | null;
  try {
    auth = await authenticateRequest(req);
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }
  if (!auth) return unauthorized("Your session ended or the account is blocked. Sign in again to save surveys.");
  if (dashboardOnly && !canAccessWebDashboard(auth.user.role)) return forbidden("Only dashboard users can change or delete surveys");
  if (recordedBy && String(recordedBy) !== auth.user.id) return forbidden("This survey was recorded by another collector. Only that collector can send it.");
  return null;
}
