import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import {
  LOCKED_OUT_ERROR,
  clearLoginFailures,
  isLockedOut,
  loginAttemptKey,
  recordLoginFailure,
} from "@/lib/auth/loginThrottle";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { authFailure } from "@/lib/auth/requestAuth";
import { createSessionToken } from "@/lib/auth/session";
import {
  findUserByEmailOrUsername,
  stripSecrets,
  updateUserById,
} from "@/lib/auth/usersStore";

const WRONG_LOGIN_ERROR = "Wrong email/username or password. Use Forgot Password or contact Master Admin (ICT).";

let dummyHash: string | undefined;
function unknownUserHash(): string {
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  return dummyHash;
}

export async function POST(req: Request) {
  const proxied = await proxyAuthIfConfigured(req, "/api/auth/login");
  if (proxied) return proxied;

  let body: { usernameOrEmail?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Request body is not valid JSON" }, { status: 400 });
  }

  try {
    const { usernameOrEmail, password } = body || {};

    if (typeof usernameOrEmail !== "string" || typeof password !== "string" || !usernameOrEmail.trim() || !password) {
      return NextResponse.json(
        { success: false, error: "Please enter both Email/Username and Password" },
        { status: 400 }
      );
    }
    if (usernameOrEmail.length > 200 || password.length > 200) {
      return NextResponse.json({ success: false, error: "Email or password is too long" }, { status: 400 });
    }

    const foundUser = await findUserByEmailOrUsername(usernameOrEmail);
    const attemptKey = loginAttemptKey(foundUser?.id, usernameOrEmail);

    if (await isLockedOut(attemptKey)) {
      return NextResponse.json({ success: false, error: LOCKED_OUT_ERROR }, { status: 429 });
    }

    // An unknown name still pays for a hash check, so response time does not reveal which accounts exist.
    const passwordOk = verifyPassword(password, foundUser?.password_hash ?? unknownUserHash());
    if (!foundUser || !passwordOk) {
      if (await recordLoginFailure(attemptKey)) {
        return NextResponse.json({ success: false, error: LOCKED_OUT_ERROR }, { status: 429 });
      }
      return NextResponse.json({ success: false, error: WRONG_LOGIN_ERROR }, { status: 401 });
    }

    await clearLoginFailures(attemptKey);

    // Checked after the password, so only the account holder learns the account is blocked.
    if (!foundUser.is_active) {
      return NextResponse.json(
        { success: false, error: "This account has been deactivated. Contact Master Admin (ICT)." },
        { status: 403 }
      );
    }

    const cleanUser = stripSecrets(
      (await updateUserById(foundUser.id, { last_login_at: new Date().toISOString() })) ?? foundUser
    );
    const token = createSessionToken(cleanUser.id);

    return NextResponse.json({
      success: true,
      message: "Authentication successful",
      user: cleanUser,
      token,
      must_change_password: !!cleanUser.must_change_password,
    });
  } catch (e: unknown) {
    const down = authFailure(e);
    if (down) return down;
    console.error("Login failed:", e instanceof Error ? e.name : "error");
    return NextResponse.json({ success: false, error: "Authentication error" }, { status: 500 });
  }
}
