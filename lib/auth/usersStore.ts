import type { UserProfile, UserRole } from "@/components/helpers";
import { appDb, appDbRead, AppDbUnavailable } from "./appDb";

export type StoredUser = UserProfile & {
  username?: string;
  password_hash?: string;
  /** Legacy plaintext — hashed on import, never stored */
  password?: string;
};

const USER_COLUMNS = [
  "id",
  "email",
  "username",
  "full_name",
  "phone_number",
  "role",
  "province",
  "district",
  "created_by",
  "is_active",
  "must_change_password",
  "is_super_admin",
  "is_training_account",
  "password_hash",
  "last_login_at",
  "sessions_revoked_at",
  "created_at",
  "updated_at",
].join(",");

const WRITE_FIELDS = [
  "id",
  "email",
  "username",
  "full_name",
  "phone_number",
  "role",
  "province",
  "district",
  "created_by",
  "is_active",
  "must_change_password",
  "is_super_admin",
  "is_training_account",
  "password_hash",
  "last_login_at",
  "sessions_revoked_at",
  "created_at",
  "updated_at",
] as const;

/** Session checks reuse a user row briefly. Writes in this process drop the entry. */
const USER_CACHE_MS = 30_000;
type CacheEntry = { at: number; user: StoredUser | null };
const userCache = new Map<string, CacheEntry>();

export class UserAlreadyExists extends Error {
  constructor() {
    super("User with this email already exists");
    this.name = "UserAlreadyExists";
  }
}

export function isUserAlreadyExists(error: unknown): boolean {
  return error instanceof UserAlreadyExists || (error instanceof Error && error.name === "UserAlreadyExists");
}

function readCache(id: string): StoredUser | null | undefined {
  const hit = userCache.get(id);
  if (!hit) return undefined;
  if (Date.now() - hit.at >= USER_CACHE_MS) {
    userCache.delete(id);
    return undefined;
  }
  return hit.user;
}

function writeCache(id: string, user: StoredUser | null): void {
  userCache.set(id, { at: Date.now(), user });
}

function dropCache(id: string): void {
  userCache.delete(id);
}

function text(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const asText = String(value);
  return asText === "" ? undefined : asText;
}

function fromRow(row: Record<string, unknown>): StoredUser {
  return {
    id: String(row.id),
    email: String(row.email ?? ""),
    username: text(row.username),
    full_name: String(row.full_name ?? ""),
    phone_number: row.phone_number === null || row.phone_number === undefined ? undefined : String(row.phone_number),
    role: row.role as UserRole,
    province: text(row.province),
    district: text(row.district),
    created_by: text(row.created_by),
    is_active: row.is_active !== false,
    must_change_password: !!row.must_change_password,
    is_super_admin: !!row.is_super_admin,
    is_training_account: !!row.is_training_account,
    password_hash: text(row.password_hash),
    last_login_at: text(row.last_login_at),
    sessions_revoked_at: text(row.sessions_revoked_at),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
  };
}

function toRow(user: Partial<StoredUser>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const key of WRITE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(user, key)) continue;
    const value = user[key];
    if (value === undefined) continue;
    row[key] = value;
  }
  return row;
}

async function readUsers(query: string): Promise<StoredUser[]> {
  const rows = await appDbRead<Record<string, unknown>[]>(query);
  return rows.map(fromRow);
}

export async function listUsers(): Promise<StoredUser[]> {
  return readUsers(`app_users?select=${USER_COLUMNS}&order=created_at.asc.nullsfirst,id.asc`);
}

export async function findUserById(id: string): Promise<StoredUser | undefined> {
  const cached = readCache(id);
  if (cached !== undefined) return cached ?? undefined;
  const users = await readUsers(
    `app_users?id=eq.${encodeURIComponent(id)}&select=${USER_COLUMNS}&limit=1`
  );
  const user = users[0] ?? null;
  writeCache(id, user);
  return user ?? undefined;
}

export async function findUserByEmailOrUsername(query: string): Promise<StoredUser | undefined> {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  const users = await listUsers();
  const matches = users.filter((user) => {
    const email = (user.email || "").toLowerCase();
    const username = (user.username || "").toLowerCase();
    const local = email.split("@")[0];
    return email === q || username === q || local === q || user.id === q;
  });
  return (
    matches.find((user) => user.email.toLowerCase() === q) ||
    matches.find((user) => (user.username || "").toLowerCase() === q) ||
    matches.find((user) => user.id === q) ||
    matches[0]
  );
}

export function stripSecrets(user: StoredUser): UserProfile {
  const { password_hash: _h, password: _p, ...clean } = user;
  return clean;
}

export async function createUser(user: StoredUser): Promise<StoredUser> {
  dropCache(user.id);
  const response = await appDb("app_users", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(toRow(user)),
  });
  if (response.status === 409) throw new UserAlreadyExists();
  if (!response.ok) {
    console.error("Create user failed:", response.status);
    throw new AppDbUnavailable();
  }
  const rows = (await response.json()) as Record<string, unknown>[];
  const created = fromRow(rows[0]);
  writeCache(created.id, created);
  return created;
}

export async function updateUserById(id: string, patch: Partial<StoredUser>): Promise<StoredUser | null> {
  dropCache(id);
  const body = toRow(patch);
  delete body.id;
  if (Object.keys(body).length === 0) {
    return (await findUserById(id)) ?? null;
  }
  const response = await appDb(`app_users?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    console.error("Update user failed:", response.status);
    throw new AppDbUnavailable();
  }
  const rows = (await response.json()) as Record<string, unknown>[];
  if (!rows[0]) {
    writeCache(id, null);
    return null;
  }
  const updated = fromRow(rows[0]);
  writeCache(updated.id, updated);
  return updated;
}

/** Remove an account permanently. Returns false when the id is unknown. */
export async function deleteUserById(id: string): Promise<boolean> {
  dropCache(id);
  const response = await appDb(`app_users?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Prefer: "return=representation" },
  });
  if (!response.ok) {
    console.error("Delete user failed:", response.status);
    throw new AppDbUnavailable();
  }
  const rows = (await response.json()) as unknown[];
  const removed = Array.isArray(rows) && rows.length > 0;
  if (removed) writeCache(id, null);
  return removed;
}

export function isSuperAdmin(user: UserProfile | StoredUser | undefined): boolean {
  return !!user && user.role === "master_admin" && !!(user as UserProfile).is_super_admin;
}

/** Roles the caller may provision. */
export function provisionableRoles(caller: UserProfile): UserRole[] {
  if (isSuperAdmin(caller) || caller.role === "master_admin") {
    return [
      "master_admin",
      "ict_admin",
      "developer",
      "national_coordinator",
      "provincial_coordinator",
      "district_coordinator",
      "data_collector",
    ];
  }
  if (caller.role === "ict_admin" || caller.role === "developer") {
    return [
      "national_coordinator",
      "provincial_coordinator",
      "district_coordinator",
      "data_collector",
    ];
  }
  if (caller.role === "national_coordinator") return ["provincial_coordinator"];
  if (caller.role === "provincial_coordinator") return ["district_coordinator"];
  if (caller.role === "district_coordinator") return ["data_collector"];
  return [];
}
