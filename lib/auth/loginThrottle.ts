import { createHash } from "crypto";
import { AppDbUnavailable, appDb, appDbRead } from "@/lib/auth/appDb";

export const LOCKED_OUT_ERROR = "Too many failed sign-in attempts. Try again in 15 minutes.";

/** One key per account when the name matches a user, so its email, username and id share a limit. */
export function loginAttemptKey(userId: string | undefined, usernameOrEmail: string): string {
  const subject = userId ? `user:${userId}` : `name:${usernameOrEmail.trim().toLowerCase()}`;
  return createHash("sha256").update(subject).digest("hex");
}

export async function isLockedOut(key: string): Promise<boolean> {
  const rows = await appDbRead<{ locked_until: string | null }[]>(
    `app_login_attempts?attempt_key=eq.${key}&select=locked_until&limit=1`
  );
  const lockedUntil = rows[0]?.locked_until;
  return !!lockedUntil && new Date(lockedUntil).getTime() > Date.now();
}

/** Counts a wrong password. Returns true when this failure locks the key. */
export async function recordLoginFailure(key: string): Promise<boolean> {
  const response = await appDb("rpc/record_login_failure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: key }),
  });
  if (!response.ok) {
    console.error("Login attempt write failed:", response.status);
    throw new AppDbUnavailable();
  }
  return (await response.json()) !== null;
}

export async function clearLoginFailures(key: string): Promise<void> {
  const response = await appDb(`app_login_attempts?attempt_key=eq.${key}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
  if (!response.ok) console.error("Login attempt reset failed:", response.status);
}
