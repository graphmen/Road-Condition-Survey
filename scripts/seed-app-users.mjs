import { randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const fileEnv = readDotEnv(path.join(root, ".env.local"));
const overwritePasswords = process.argv.includes("--overwrite-passwords");
const usersPath = path.resolve(
  process.argv.slice(2).find((arg) => arg !== "--overwrite-passwords") || path.join(root, "data", "users-db.json")
);

const base = (process.env.SUPABASE_URL || fileEnv.SUPABASE_URL || "").replace(/\/$/, "");
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  fileEnv.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  fileEnv.SUPABASE_SERVICE_KEY ||
  "";

const USER_FIELDS = [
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
  "last_login_at",
  "sessions_revoked_at",
  "created_at",
  "updated_at",
];

function readDotEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

function fail(status, text) {
  let detail = "";
  try {
    const parsed = JSON.parse(text);
    detail = String(parsed.code || parsed.message || "");
  } catch {
    detail = "";
  }
  if (/scrypt|password/i.test(detail)) detail = "request rejected";
  console.error(`error ${status} ${detail.slice(0, 180)}`.trim());
  process.exit(1);
}

async function rest(tableAndQuery, init = {}) {
  if (!base || !key) {
    console.error("error database is not configured");
    process.exit(1);
  }
  let response;
  try {
    response = await fetch(`${base}/rest/v1/${tableAndQuery}`, {
      ...init,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        ...(init.headers || {}),
      },
    });
  } catch {
    console.error("error database unreachable");
    process.exit(1);
  }
  if (!response.ok) fail(response.status, await response.text());
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function existingIds(table) {
  const rows = await rest(`${table}?select=id`);
  return new Set((rows || []).map((row) => row.id));
}

function userPayload(user, includePassword) {
  const payload = { id: String(user.id) };
  for (const field of USER_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(user, field) || user[field] === undefined || user[field] === null) continue;
    payload[field] = user[field];
  }
  if (!payload.username) delete payload.username;
  let passwordHash = typeof user.password_hash === "string" ? user.password_hash : "";
  if (!passwordHash && typeof user.password === "string" && user.password) {
    passwordHash = hashPassword(user.password);
  }
  if (includePassword && passwordHash) payload.password_hash = passwordHash;
  return payload;
}

async function upsertRows(table, rows, payloadFor) {
  const counts = { inserted: 0, updated: 0, skipped: 0 };
  const known = await existingIds(table);
  for (const row of rows) {
    const payload = payloadFor(row, !known.has(row.id));
    if (!payload) {
      counts.skipped += 1;
      continue;
    }
    if (known.has(payload.id)) {
      const { id, ...patch } = payload;
      await rest(`${table}?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(patch),
      });
      counts.updated += 1;
    } else {
      await rest(table, {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(payload),
      });
      counts.inserted += 1;
    }
  }
  return counts;
}

function readJsonArray(file) {
  if (!fs.existsSync(file)) return null;
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed)) throw new Error("seed file is not a list");
  return parsed;
}

if (!fs.existsSync(usersPath)) {
  console.error("error users file is missing");
  process.exit(1);
}

let users;
try {
  users = readJsonArray(usersPath);
} catch {
  console.error("error users file could not be read");
  process.exit(1);
}

const userCounts = await upsertRows("app_users", users, (user, isNew) => {
  if (!user || !user.id || !user.email || !user.full_name || !user.role) return null;
  return userPayload(user, isNew || overwritePasswords);
});
console.log(`users inserted=${userCounts.inserted} updated=${userCounts.updated} skipped=${userCounts.skipped}`);

for (const [label, file, table, required] of [
  ["deletions", path.join(root, "data", "deletions-db.json"), "app_deletion_requests", ["id", "survey_id", "table_name", "asset_category", "requested_by", "assigned_approver_role", "status"]],
  ["audit", path.join(root, "data", "audit-logs.json"), "app_audit_logs", ["id", "action"]],
]) {
  let rows = null;
  try {
    rows = readJsonArray(file);
  } catch {
    console.error(`error ${label} file could not be read`);
    process.exit(1);
  }
  if (!rows) {
    console.log(`${label} inserted=0 updated=0 skipped=0`);
    continue;
  }
  const counts = await upsertRows(table, rows, (row) => {
    if (!row || required.some((field) => row[field] === undefined || row[field] === null || row[field] === "")) return null;
    const payload = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === "password" || key === "password_hash") continue;
      if (value === undefined) continue;
      payload[key === "ip_address" ? "ip" : key] = value;
    }
    return payload;
  });
  console.log(`${label} inserted=${counts.inserted} updated=${counts.updated} skipped=${counts.skipped}`);
}
