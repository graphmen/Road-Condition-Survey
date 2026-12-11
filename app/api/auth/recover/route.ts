import { createHmac, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth/password";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { authFailure } from "@/lib/auth/requestAuth";
import { appendAuditLog } from "@/lib/auth/auditLog";
import {
  findUserByEmailOrUsername,
  updateUserById,
} from "@/lib/auth/usersStore";

function recoveryKeyConfigured(): string | null {
  const key = process.env.MASTER_RECOVERY_KEY;
  return typeof key === "string" && key.trim() ? key.trim() : null;
}

/** Fixed-length digests so key length cannot leak via compare. */
function recoveryKeyMatches(provided: string, configured: string): boolean {
  const a = createHmac("sha256", "recover").update(provided).digest();
  const b = createHmac("sha256", "recover").update(configured).digest();
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Emergency recovery when Super Master Admin forgot password.
 * Requires recovery key + registered super-admin email.
 */
export async function POST(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/auth/recover");
  if (proxied) return proxied;

  try {
    const body = await request.json();
    const { email, recovery_key, new_password } = body;

    if (!email || !recovery_key || !new_password) {
      return NextResponse.json(
        { success: false, error: "Email, recovery key, and new password are required." },
        { status: 400 }
      );
    }

    const configured = recoveryKeyConfigured();
    if (!configured) {
      return NextResponse.json(
        { success: false, error: "Recovery is not configured on this server." },
        { status: 503 }
      );
    }

    if (!recoveryKeyMatches(String(recovery_key), configured)) {
      return NextResponse.json(
        { success: false, error: "Invalid recovery key." },
        { status: 403 }
      );
    }

    if (String(new_password).length < 8) {
      return NextResponse.json(
        { success: false, error: "New password must be at least 8 characters." },
        { status: 400 }
      );
    }

    const user = await findUserByEmailOrUsername(String(email));
    if (!user || !user.is_super_admin) {
      return NextResponse.json(
        { success: false, error: "Super Master Admin account not found for this email." },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();
    await updateUserById(user.id, {
      password_hash: hashPassword(String(new_password)),
      must_change_password: false,
      sessions_revoked_at: now,
      updated_at: now,
    });

    await appendAuditLog({
      user_id: user.id,
      user_role: user.role,
      action: "USER_PASSWORD_RECOVERED",
      target_id: user.id,
      target_table: "users",
    });

    return NextResponse.json({
      success: true,
      message: "Super Master Admin password recovered. Sign in with your new password.",
    });
  } catch (e: unknown) {
    const down = authFailure(e);
    if (down) return down;
    const msg = e instanceof Error ? e.message : "Recovery failed";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
