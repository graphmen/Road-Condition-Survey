import { NextResponse } from "next/server";
import {
  authenticateRequest,
  authFailure,
  unauthorized,
  forbidden,
} from "@/lib/auth/requestAuth";
import { hashPassword, generateTempPassword } from "@/lib/auth/password";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import {
  findUserById,
  stripSecrets,
  updateUserById,
} from "@/lib/auth/usersStore";
import { canResetUserPassword } from "@/components/helpers";
import { appendAuditLog } from "@/lib/auth/auditLog";

/** Master Admin / Super Admin resets another user's password. */
export async function POST(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/auth/reset-password");
  if (proxied) return proxied;

  let auth;
  try {
    auth = await authenticateRequest(request);
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }
  if (!auth) return unauthorized();

  const caller = auth.user;
  if (caller.role !== "master_admin" && caller.role !== "ict_admin" && caller.role !== "developer") {
    return forbidden("Only Master Admin or ICT team can reset passwords.");
  }

  try {
    const body = await request.json();
    const { user_id, new_password } = body;

    if (!user_id) {
      return NextResponse.json({ success: false, error: "user_id is required" }, { status: 400 });
    }

    const target = await findUserById(String(user_id));
    if (!target) {
      return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
    }

    if (!canResetUserPassword(caller, target)) {
      return forbidden("You cannot reset the password for this account.");
    }

    const temp = new_password ? String(new_password) : generateTempPassword();
    if (temp.length < 8) {
      return NextResponse.json(
        { success: false, error: "Password must be at least 8 characters." },
        { status: 400 }
      );
    }

    // A reset also ends every session the old password opened
    const now = new Date().toISOString();
    await updateUserById(target.id, {
      password_hash: hashPassword(temp),
      must_change_password: true,
      updated_at: now,
      sessions_revoked_at: now,
    });

    await appendAuditLog({
      user_id: caller.id,
      user_role: caller.role,
      action: "USER_PASSWORD_RESET",
      target_id: target.id,
      target_table: "users",
    });

    return NextResponse.json({
      success: true,
      message: "Password reset successfully.",
      user: stripSecrets((await findUserById(target.id))!),
      temporary_password: temp,
    });
  } catch (e: unknown) {
    const down = authFailure(e);
    if (down) return down;
    const msg = e instanceof Error ? e.message : "Reset failed";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
