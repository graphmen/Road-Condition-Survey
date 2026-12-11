import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const env = readDotEnv(path.join(root, ".env.local"));
if (!process.env.AUTH_SECRET && env.AUTH_SECRET) process.env.AUTH_SECRET = env.AUTH_SECRET;

const { createSessionToken } = await import("../lib/auth/session.ts");
const creds = await import("../mobile/src/lib/trainingCredentials.ts");

const gateway = (env.SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const anon = env.SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";
const service =
  env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  "";
const dashboard = "http://localhost:3101";

let failed = 0;
let userId = "";
let surveyId = "";
let adminToken = "";

function assert(cond, message) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", message);
    return;
  }
  console.log("ok", message);
}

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

function explain(res) {
  let error = String(res.json?.error || res.json?.message || "");
  if (/scrypt|password_hash|Bearer |temporary_password/i.test(error)) error = "[redacted]";
  return `${res.status} ${error.slice(0, 160)}`.trim();
}

async function api(pathname, { token, body, method = "GET" } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${dashboard}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function serviceFetch(tableAndQuery, init = {}) {
  const headers = {
    apikey: service,
    Authorization: `Bearer ${service}`,
    ...(init.headers || {}),
  };
  const res = await fetch(`${gateway}/rest/v1/${tableAndQuery}`, { ...init, headers });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function main() {
  const fileUsers = JSON.parse(fs.readFileSync(path.join(root, "data", "users-db.json"), "utf8"));
  for (const user of fileUsers) {
    const found = await serviceFetch(
      `app_users?id=eq.${encodeURIComponent(user.id)}&select=id,role,is_active`
    );
    const row = Array.isArray(found.json) ? found.json[0] : null;
    assert(found.status === 200 && row && row.id === user.id, `${user.id} exists`);
    assert(row && row.role === user.role, `${user.id} role`);
    assert(row && row.is_active === user.is_active, `${user.id} active`);
    assert(!row || row.password_hash === undefined, `${user.id} hash not selected`);
  }

  const training = await api("/api/auth/login", {
    method: "POST",
    body: { usernameOrEmail: creds.TRAINING_EMAIL, password: creds.TRAINING_PASSWORD },
  });
  assert(training.status === 200 && training.json?.success === true && !!training.json?.token, `training login ${explain(training)}`);
  assert(training.json?.user?.password_hash === undefined, "training login omits hash");

  const admin = fileUsers.find((user) => user.is_active && user.is_super_admin)
    || fileUsers.find((user) => user.is_active && user.role === "master_admin");
  assert(!!admin, "admin account in seed file");
  if (!admin) return;
  adminToken = createSessionToken(admin.id);

  const email = `check-users-${Date.now()}@example.com`;
  const created = await api("/api/users", {
    method: "POST",
    token: adminToken,
    body: {
      full_name: "Check Collector",
      email,
      role: "data_collector",
      province: "Harare",
      district: "Harare",
    },
  });
  assert(created.status === 200 && created.json?.success === true, `create collector ${explain(created)}`);
  userId = created.json?.user?.id || "";
  const tempPassword = created.json?.temporary_password;
  assert(!!userId && typeof tempPassword === "string" && tempPassword.length >= 8, "temporary collector issued");
  assert(created.json?.user?.password_hash === undefined, "create response omits hash");
  if (!userId || typeof tempPassword !== "string") return;

  const firstLogin = await api("/api/auth/login", {
    method: "POST",
    body: { usernameOrEmail: email, password: tempPassword },
  });
  assert(firstLogin.status === 200 && firstLogin.json?.success === true, `collector login ${explain(firstLogin)}`);
  const firstToken = firstLogin.json?.token || "";

  const newPassword = `Chk${randomBytes(12).toString("base64url")}`;
  const changed = await api("/api/auth/change-password", {
    method: "POST",
    token: firstToken,
    body: { current_password: tempPassword, new_password: newPassword },
  });
  assert(changed.status === 200 && changed.json?.success === true, `change password ${explain(changed)}`);

  const secondLogin = await api("/api/auth/login", {
    method: "POST",
    body: { usernameOrEmail: email, password: newPassword },
  });
  assert(secondLogin.status === 200 && secondLogin.json?.success === true, `login after password change ${explain(secondLogin)}`);
  let collectorToken = secondLogin.json?.token || "";

  surveyId = `check-del-${Date.now()}`;
  const requested = await api("/api/deletions", {
    method: "POST",
    token: collectorToken,
    body: {
      action: "request_deletion",
      survey_id: surveyId,
      table_name: "survey_shelvets",
      asset_category: "shelvet",
      asset_name: "check",
      reason: "check script",
    },
  });
  const requestId = requested.json?.request?.id || "";
  assert(requested.status === 200 && requested.json?.request?.status === "pending", `deletion requested ${explain(requested)}`);

  const approved = await api("/api/deletions", {
    method: "POST",
    token: adminToken,
    body: {
      action: "review_deletion",
      request_id: requestId,
      decision: "approved",
      review_notes: "check",
    },
  });
  assert(approved.status === 200 && approved.json?.request?.status === "approved", `deletion approved ${explain(approved)}`);

  const listed = await api("/api/deletions", { token: adminToken });
  const foundRequest = (listed.json?.requests || []).find((row) => row.id === requestId);
  assert(listed.status === 200 && foundRequest?.status === "approved", `deletion list ${explain(listed)}`);

  const logs = await serviceFetch(
    `app_audit_logs?or=(target_id.eq.${encodeURIComponent(surveyId)},target_id.eq.${encodeURIComponent(userId)})&select=action,target_id`
  );
  const actions = new Set((Array.isArray(logs.json) ? logs.json : []).map((row) => row.action));
  assert(
    logs.status === 200 && actions.has("USER_CREATED") && actions.has("DELETION_REQUESTED") && actions.has("DELETION_APPROVED"),
    `audit rows ${[...actions].join(",") || logs.status}`
  );

  const blocked = await api(`/api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    token: adminToken,
    body: { is_active: false },
  });
  assert(blocked.status === 200 && blocked.json?.user?.is_active === false, `block ${explain(blocked)}`);

  const deadline = Date.now() + 30_000;
  let me = { status: 0, json: null };
  do {
    me = await api("/api/auth/me", { token: collectorToken });
    if (me.status === 401) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  } while (Date.now() < deadline);
  assert(me.status === 401, `blocked session ${explain(me)}`);

  const dbToken = await api("/api/auth/db-token", { method: "POST", token: collectorToken });
  assert(dbToken.status === 401, `blocked db-token ${explain(dbToken)}`);

  const unblocked = await api(`/api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    token: adminToken,
    body: { is_active: true },
  });
  assert(unblocked.status === 200 && unblocked.json?.user?.is_active === true, `unblock ${explain(unblocked)}`);

  const afterUnblock = await api("/api/auth/login", {
    method: "POST",
    body: { usernameOrEmail: email, password: newPassword },
  });
  assert(afterUnblock.status === 200 && !!afterUnblock.json?.token, `login after unblock ${explain(afterUnblock)}`);
  collectorToken = afterUnblock.json?.token || "";

  const signedOut = await api(`/api/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    token: adminToken,
    body: { revoke_sessions: true },
  });
  assert(signedOut.status === 200, `sign out everywhere ${explain(signedOut)}`);
  const revoked = await api("/api/auth/me", { token: collectorToken });
  assert(revoked.status === 401, `revoked session ${explain(revoked)}`);

  for (const table of ["app_users", "app_deletion_requests", "app_audit_logs"]) {
    const res = await fetch(`${gateway}/rest/v1/${table}?select=id&limit=1`, {
      headers: { apikey: anon, Authorization: `Bearer ${anon}` },
    });
    await res.text();
    assert(res.status === 401 || res.status === 403, `anon cannot read ${table} (${res.status})`);
  }
}

async function cleanup() {
  if (adminToken && userId) {
    await api(`/api/users/${encodeURIComponent(userId)}`, { method: "DELETE", token: adminToken });
  }
  if (service && userId) {
    await serviceFetch(`app_deletion_requests?requested_by=eq.${encodeURIComponent(userId)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
    await serviceFetch(
      `app_audit_logs?or=(user_id.eq.${encodeURIComponent(userId)},target_id.eq.${encodeURIComponent(userId)})`,
      { method: "DELETE", headers: { Prefer: "return=minimal" } }
    );
  }
  if (service && surveyId) {
    await serviceFetch(`app_deletion_requests?survey_id=eq.${encodeURIComponent(surveyId)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
    await serviceFetch(`app_audit_logs?target_id=eq.${encodeURIComponent(surveyId)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
  }
  if (service && userId) {
    let left = await serviceFetch(`app_users?id=eq.${encodeURIComponent(userId)}&select=id`);
    if (Array.isArray(left.json) && left.json.length > 0) {
      await serviceFetch(`app_users?id=eq.${encodeURIComponent(userId)}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
      left = await serviceFetch(`app_users?id=eq.${encodeURIComponent(userId)}&select=id`);
    }
    const stillThere = Array.isArray(left.json) && left.json.length > 0;
    assert(!stillThere, "temporary user removed");
  }
}

try {
  await main();
} catch (error) {
  failed += 1;
  console.error("FAIL", error instanceof Error ? error.name : "check failed");
} finally {
  try {
    await cleanup();
  } catch {
    failed += 1;
    console.error("FAIL cleanup");
  }
}

if (failed) process.exit(1);
console.log("check-app-users passed");
