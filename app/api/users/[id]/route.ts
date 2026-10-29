import { NextResponse } from "next/server";
import {
  ROLE_LABELS,
  canAdministerUser,
  canDeleteUser,
  canProvisionRole,
  isSuperAdmin,
  type UserProfile,
  type UserRole,
} from "@/components/helpers";
import { authenticateRequest, unauthorized, forbidden } from "@/lib/auth/requestAuth";
import {
  deleteUserById,
  findUserById,
  getUsersStore,
  stripSecrets,
  updateUserById,
  type StoredUser,
} from "@/lib/auth/usersStore";
import { appendAuditLog } from "@/lib/auth/auditLog";

type RouteContext = { params: { id: string } };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function badRequest(error: string) {
  return NextResponse.json({ success: false, error }, { status: 400 });
}

function notFound() {
  return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
}

/** A trimmed string within `max` characters, "" for a cleared field, or an error message. */
function readText(value: unknown, label: string, max: number): string | { error: string } {
  if (value === null) return "";
  if (typeof value !== "string") return { error: `${label} must be text.` };
  const text = value.trim();
  if (text.length > max) return { error: `${label} must be ${max} characters or fewer.` };
  return text;
}

/** GET /api/users/:id — one account the caller is allowed to see. */
export async function GET(request: Request, { params }: RouteContext) {
  const auth = authenticateRequest(request);
  if (!auth) return unauthorized();

  const target = findUserById(params.id);
  if (!target) return notFound();
  if (auth.user.id !== target.id && !canAdministerUser(auth.user, target)) {
    return forbidden("This account is outside your management scope.");
  }
  return NextResponse.json({ success: true, user: stripSecrets(target) });
}

/**
 * PATCH /api/users/:id — edit details, change role or jurisdiction, block or
 * unblock, require a password change, or sign the account out everywhere.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = authenticateRequest(request);
  if (!auth) return unauthorized();
  const caller = auth.user;

  const target = findUserById(params.id);
  if (!target) return notFound();
  if (!canAdministerUser(caller, target)) {
    return forbidden("You cannot manage this account.");
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }

  const patch: Partial<StoredUser> = {};
  let revokeSessions = body.revoke_sessions === true;

  if ("full_name" in body) {
    const name = readText(body.full_name, "Full name", 120);
    if (typeof name !== "string") return badRequest(name.error);
    if (name.length < 2) return badRequest("Full name is required.");
    patch.full_name = name;
  }

  if ("email" in body) {
    const email = readText(body.email, "Email", 160);
    if (typeof email !== "string") return badRequest(email.error);
    if (!EMAIL_PATTERN.test(email)) return badRequest("Enter a valid email address.");
    const taken = getUsersStore().some((u) => u.id !== target.id && u.email.toLowerCase() === email.toLowerCase());
    if (taken) return badRequest("Another account already uses this email.");
    if (email.toLowerCase() !== target.email.toLowerCase()) revokeSessions = true;
    patch.email = email;
  }

  if ("phone_number" in body) {
    const phone = readText(body.phone_number, "Phone", 30);
    if (typeof phone !== "string") return badRequest(phone.error);
    patch.phone_number = phone;
  }

  if ("role" in body) {
    const role = body.role;
    if (typeof role !== "string" || !(role in ROLE_LABELS)) return badRequest("Unknown role.");
    const nextRole = role as UserRole;
    if (nextRole !== target.role) {
      if (!canProvisionRole(caller, nextRole) || (nextRole === "master_admin" && !isSuperAdmin(caller))) {
        return forbidden(`Your role cannot assign '${ROLE_LABELS[nextRole]}'.`);
      }
      patch.role = nextRole;
      revokeSessions = true;
    }
  }

  for (const field of ["province", "district"] as const) {
    if (!(field in body)) continue;
    const area = readText(body[field], field === "province" ? "Province" : "District", 60);
    if (typeof area !== "string") return badRequest(area.error);
    patch[field] = area || undefined;
  }

  // Coordinators may not move an account outside their own jurisdiction
  const nextProvince = "province" in patch ? patch.province : target.province;
  const nextDistrict = "district" in patch ? patch.district : target.district;
  if (caller.role === "provincial_coordinator" && nextProvince?.toLowerCase() !== caller.province?.toLowerCase()) {
    return forbidden("Accounts you manage must stay in your province.");
  }
  if (caller.role === "district_coordinator" && nextDistrict?.toLowerCase() !== caller.district?.toLowerCase()) {
    return forbidden("Accounts you manage must stay in your district.");
  }

  if ("is_active" in body) {
    if (typeof body.is_active !== "boolean") return badRequest("is_active must be true or false.");
    patch.is_active = body.is_active;
    if (!body.is_active) revokeSessions = true;
  }

  if ("must_change_password" in body) {
    if (typeof body.must_change_password !== "boolean") return badRequest("must_change_password must be true or false.");
    patch.must_change_password = body.must_change_password;
  }

  const changedFields = Object.keys(patch);
  if (changedFields.length === 0 && !revokeSessions) return badRequest("Nothing to update.");

  const now = new Date().toISOString();
  if (changedFields.length > 0) patch.updated_at = now;
  if (revokeSessions) patch.sessions_revoked_at = now;

  const updated = updateUserById(target.id, patch);
  if (!updated) return notFound();

  const action =
    patch.is_active === false ? "USER_BLOCKED"
    : patch.is_active === true && !target.is_active ? "USER_UNBLOCKED"
    : changedFields.length === 0 ? "USER_SESSIONS_REVOKED"
    : "USER_UPDATED";
  appendAuditLog({
    user_id: caller.id,
    user_role: caller.role,
    action,
    target_id: target.id,
    target_table: "users",
    details: { fields: changedFields, sessions_revoked: revokeSessions },
  });

  return NextResponse.json({ success: true, user: stripSecrets(updated) });
}

/** DELETE /api/users/:id — remove an account permanently. */
export async function DELETE(request: Request, { params }: RouteContext) {
  const auth = authenticateRequest(request);
  if (!auth) return unauthorized();
  const caller: UserProfile = auth.user;

  const target = findUserById(params.id);
  if (!target) return notFound();
  if (!canDeleteUser(caller, target)) {
    return forbidden("Only the Master Admin or ICT team can delete this account. Block it instead.");
  }

  if (!deleteUserById(target.id)) return notFound();

  appendAuditLog({
    user_id: caller.id,
    user_role: caller.role,
    action: "USER_DELETED",
    target_id: target.id,
    target_table: "users",
    details: { email: target.email, role: target.role },
  });

  return NextResponse.json({ success: true, message: "Account deleted." });
}
