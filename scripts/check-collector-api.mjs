import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const env = readDotEnv(path.join(root, ".env.local"));
if (!process.env.AUTH_SECRET && env.AUTH_SECRET) process.env.AUTH_SECRET = env.AUTH_SECRET;

const { createSessionToken } = await import("../lib/auth/session.ts");
const { hashPassword } = await import("../lib/auth/password.ts");
const creds = await import("../mobile/src/lib/trainingCredentials.ts");

const gateway = (env.SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const anon = env.SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";
const service =
  env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  "";
const dashboard = "http://127.0.0.1:3101";
const outage = process.argv.includes("--outage");
const surveyId = "e2e-apk-sign-1";
const passwords = new Map();
const wrongLogin = "Wrong email/username or password. Use Forgot Password or contact Master Admin (ICT).";
const lockedOut = "Too many failed sign-in attempts. Try again in 15 minutes.";
// Same keys as lib/auth/loginThrottle.ts, so cleanup can remove the attempt rows these checks create.
const attemptSubjects = ["user:e2e-apk-a", "user:e2e-apk-b", "user:e2e-apk-c", "name:e2e-apk-missing@example.com", "name:e2e-apk-ghost@example.com"];
let restStopped = false;

function assert(cond, message) {
  if (!cond) {
    console.error("FAIL", message);
    process.exitCode = 1;
    throw new Error("check failed");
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function leaks(text) {
  return /password_hash|scrypt:|eyJ[A-Za-z0-9_-]{8,}|Bearer |node:internal|SQLSTATE|syntax error at|\/Users\/|\/home\/|postgres:\/\//i.test(text);
}

async function send(pathname, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  let body;
  if (options.raw !== undefined) body = options.raw;
  else if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }
  const res = await fetch(`${dashboard}${pathname}`, { method: options.method || "GET", headers, body });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, type: res.headers.get("content-type") || "" };
}

function assertError(res, status, label) {
  const error = res.json && (res.json.error || res.json.message);
  assert(res.status === status, `${label} status ${res.status}`);
  assert(res.type.includes("json"), `${label} content-type`);
  assert(res.json && (res.json.success === false || typeof res.json.error === "string"), `${label} error shape`);
  assert(typeof error === "string" && error.trim().length > 0, `${label} error text`);
  assert(!leaks(res.text), `${label} hides internals`);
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

async function createCollector(id, email) {
  const password = `apk-${randomBytes(12).toString("base64url")}`;
  passwords.set(id, password);
  const created = await serviceFetch("app_users", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      id,
      email,
      full_name: "APK check",
      role: "data_collector",
      is_active: true,
      must_change_password: true,
      is_super_admin: false,
      password_hash: hashPassword(password),
    }),
  });
  assert(created.status === 201 || created.status === 200, `created ${id} (${created.status})`);
}

function record(id, userId, extra = {}) {
  return {
    id,
    asset_category: "sign",
    user_id: userId,
    gps: "-17.83 31.05",
    road_name: "APK check",
    source: "mobile_app",
    ...extra,
  };
}

async function sessionErrors(pathname, method, token, label, body) {
  const none = await send(pathname, { method, json: body });
  assertError(none, 401, `${label} no session`);
  const malformed = await send(pathname, { method, json: body, headers: { Authorization: "Bearer" } });
  assertError(malformed, 401, `${label} malformed authorization`);
  const forged = await send(pathname, { method, json: body, token: `e2e-apk-a.${Date.now() + 86_400_000}.deadbeef` });
  assertError(forged, 401, `${label} forged token`);
  const basic = await send(pathname, { method, json: body, headers: { Authorization: "Token abc" } });
  assertError(basic, 401, `${label} wrong authorization scheme`);
}

async function checkLockout() {
  await createCollector("e2e-apk-c", "e2e-apk-c@example.com");
  const passwordC = passwords.get("e2e-apk-c");
  for (let i = 1; i <= 4; i++) {
    const res = await send("/api/auth/login", {
      method: "POST",
      json: { usernameOrEmail: "e2e-apk-c@example.com", password: `wrong-${i}` },
    });
    assertError(res, 401, `lockout wrong password ${i}`);
  }
  // The fifth try uses the account id, so every name for one account shares the limit.
  const fifth = await send("/api/auth/login", { method: "POST", json: { usernameOrEmail: "e2e-apk-c", password: "wrong-5" } });
  assertError(fifth, 429, "fifth wrong password locks the account");
  assert(fifth.json.error === lockedOut, "lockout message");
  const correct = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-c@example.com", password: passwordC },
  });
  assertError(correct, 429, "right password while locked");
  assert(correct.json.token === undefined, "locked login gives no token");

  for (let i = 1; i <= 5; i++) {
    const res = await send("/api/auth/login", {
      method: "POST",
      json: { usernameOrEmail: "e2e-apk-ghost@example.com", password: `wrong-${i}` },
    });
    assertError(res, i < 5 ? 401 : 429, `unknown user attempt ${i}`);
  }

  await serviceFetch("app_users?id=eq.e2e-apk-a", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ is_active: false }),
  });
  const blockedWrong = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-a@example.com", password: "not-the-password" },
  });
  assertError(blockedWrong, 401, "blocked account with wrong password");
  assert(blockedWrong.json.error === wrongLogin, "blocked account is not revealed without the password");
  await serviceFetch("app_users?id=eq.e2e-apk-a", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ is_active: true }),
  });
}

async function main() {
  assert(gateway.startsWith("http") && anon && service, "local gateway is configured");
  await serviceFetch("app_users?id=like.e2e-apk-*", { method: "DELETE", headers: { Prefer: "return=minimal" } });
  const fileUsers = JSON.parse(fs.readFileSync(path.join(root, "data", "users-db.json"), "utf8"));
  const admin = fileUsers.find((user) => user.is_active && user.is_super_admin);
  assert(!!admin, "admin account in seed file");
  const adminToken = createSessionToken(admin.id);

  await createCollector("e2e-apk-a", "e2e-apk-a@example.com");
  await createCollector("e2e-apk-b", "e2e-apk-b@example.com");
  const passwordA = passwords.get("e2e-apk-a");

  const login = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-a@example.com", password: passwordA },
  });
  assert(login.status === 200 && login.json?.success === true, "collector login success");
  assert(login.json?.user?.id === "e2e-apk-a" && login.json?.user?.role === "data_collector", "collector login user id and role");
  assert(typeof login.json?.token === "string" && login.json.token.length > 0, "collector login token");
  assert(login.json?.must_change_password === true && login.json?.user?.must_change_password === true, "collector login must_change_password");
  assert(login.json?.user?.password_hash === undefined && !leaks(login.text), "collector login omits the password hash");

  const training = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: creds.TRAINING_EMAIL, password: creds.TRAINING_PASSWORD },
  });
  assert(training.status === 200 && training.json?.success === true && training.json?.user?.role, "training login success");
  assert(training.json?.user?.password_hash === undefined && !leaks(training.text), "training login omits the password hash");
  const trainingToken = training.json.token;

  const wrong = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-a@example.com", password: "not-the-password" },
  });
  assertError(wrong, 401, "wrong password");
  assert(wrong.json.error === wrongLogin, "wrong password message");

  const unknown = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-missing@example.com", password: "whatever" },
  });
  assertError(unknown, 401, "unknown user");
  assert(unknown.json.error === wrongLogin, "unknown user gets the wrong password message");

  const empty = await send("/api/auth/login", { method: "POST", json: { usernameOrEmail: "", password: "" } });
  assertError(empty, 400, "empty login");
  assert(empty.json.error === "Please enter both Email/Username and Password", "empty login message");

  const typed = await send("/api/auth/login", { method: "POST", json: { usernameOrEmail: 1, password: true } });
  assertError(typed, 400, "login wrong types");

  const badJson = await send("/api/auth/login", { method: "POST", raw: "{", headers: { "Content-Type": "application/json" } });
  assertError(badJson, 400, "login invalid JSON");

  await checkLockout();

  let token = login.json.token;
  const me = await send("/api/auth/me", { token });
  assert(me.status === 200 && me.json?.success === true && me.json?.user?.id === "e2e-apk-a", "me success");
  assert(me.json?.user?.password_hash === undefined, "me omits the password hash");
  const meTraining = await send("/api/auth/me", { token: trainingToken });
  assert(meTraining.status === 200 && meTraining.json?.user?.id, "training me success");
  await sessionErrors("/api/auth/me", "GET", token, "me");

  const dbToken = await send("/api/auth/db-token", { method: "POST", token });
  assert(dbToken.status === 200 && dbToken.json?.success === true, "db-token success");
  assert(typeof dbToken.json?.token === "string" && dbToken.json.token.split(".").length === 3, "db-token jwt");
  assert(typeof dbToken.json?.supabase_url === "string" && dbToken.json.supabase_url.startsWith("http"), "db-token supabase_url");
  assert(typeof dbToken.json?.anon_key === "string" && dbToken.json.anon_key.length > 0, "db-token anon_key");
  assert(Number.isFinite(Date.parse(dbToken.json?.expires_at)), "db-token expires_at");
  assert(!leaks(JSON.stringify({ ...dbToken.json, token: "", anon_key: "" })), "db-token omits hash");
  const dbTraining = await send("/api/auth/db-token", { method: "POST", token: trainingToken });
  assert(dbTraining.status === 200 && dbTraining.json?.success === true, "training db-token success");
  await sessionErrors("/api/auth/db-token", "POST", token, "db-token");

  const signed = await send("/api/photos/sign", {
    method: "POST",
    token,
    json: { survey_id: surveyId, count: 1, content_type: "image/jpeg" },
  });
  assert(signed.status === 200 && signed.json?.success === true, "photo sign success");
  const upload = signed.json?.uploads?.[0];
  assert(upload?.path === `surveys/${surveyId}/1.jpg` && typeof upload?.url === "string", "photo sign path and url");
  const put = await fetch(upload.url, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "true" },
    body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  });
  await put.arrayBuffer().catch(() => {});
  assert(put.status === 200, `signed photo PUT (${put.status})`);

  await sessionErrors("/api/photos/sign", "POST", token, "photo sign", { survey_id: surveyId, count: 1 });
  const signJson = await send("/api/photos/sign", { method: "POST", token, raw: "{", headers: { "Content-Type": "application/json" } });
  assertError(signJson, 400, "photo sign invalid JSON");
  const signMissing = await send("/api/photos/sign", { method: "POST", token, json: {} });
  assertError(signMissing, 400, "photo sign missing fields");
  const signType = await send("/api/photos/sign", { method: "POST", token, json: { survey_id: surveyId, count: "1" } });
  assertError(signType, 400, "photo sign wrong count type");
  const signTypeName = await send("/api/photos/sign", {
    method: "POST",
    token,
    json: { survey_id: surveyId, count: 1, content_type: "text/html" },
  });
  assertError(signTypeName, 400, "photo sign wrong content type");

  const saved = await send("/api/roads", { method: "POST", token, json: { record: record(surveyId, "e2e-apk-a", { section_name: "kept" }) } });
  assert(saved.status === 200 && saved.json?.success === true && saved.json?.id === surveyId && saved.json?.source === "server", "roads post success");
  const otherSign = await send("/api/photos/sign", {
    method: "POST",
    token: createSessionToken("e2e-apk-b"),
    json: { survey_id: surveyId, count: 1, content_type: "image/jpeg" },
  });
  assertError(otherSign, 403, "photo sign other collector");
  assert(otherSign.json.error.includes("another collector"), "photo sign other collector message");
  const again = await send("/api/roads", { method: "POST", token, json: { record: record(surveyId, "e2e-apk-a", { road_name: "APK retry" }) } });
  assert(again.status === 200 && again.json?.success === true, "roads post retry");
  const rows = await serviceFetch(`survey_road_signs?survey_id=eq.${surveyId}&select=survey_id,section_name,road_name`);
  assert(Array.isArray(rows.json) && rows.json.length === 1, "roads post retry keeps one row");
  assert(rows.json[0]?.section_name === "kept" && rows.json[0]?.road_name === "APK retry", "roads post keeps fields left out");

  const stolen = await send("/api/roads", {
    method: "POST",
    token: createSessionToken("e2e-apk-b"),
    json: { record: record(surveyId, "e2e-apk-b") },
  });
  assertError(stolen, 403, "roads post other collector");
  assert(stolen.json.error.includes("another collector"), "roads post other collector message");

  await sessionErrors("/api/roads", "POST", token, "roads post", { record: record("e2e-apk-unused", "e2e-apk-a") });
  const roadsJson = await send("/api/roads", { method: "POST", token, raw: "{", headers: { "Content-Type": "application/json" } });
  assertError(roadsJson, 400, "roads post invalid JSON");
  const roadsMissing = await send("/api/roads", { method: "POST", token, json: {} });
  assertError(roadsMissing, 400, "roads post missing record");
  const roadsType = await send("/api/roads", { method: "POST", token, json: { record: "sign" } });
  assertError(roadsType, 400, "roads post wrong record type");
  const roadsBig = await send("/api/roads", {
    method: "POST",
    token,
    json: { record: record("e2e-apk-big", "e2e-apk-a", { notes: "x".repeat(5_300_000) }) },
  });
  assertError(roadsBig, 400, "roads post oversize");
  assert(roadsBig.json.error.includes("too large"), "roads post oversize message");
  // Phones below Android 8 send their photos inline through this route.
  const inlinePhotos = Array.from({ length: 6 }, () => `data:image/jpeg;base64,${"A".repeat(400_000)}`);
  const roadsInline = await send("/api/roads", {
    method: "POST",
    token,
    json: { record: record("e2e-apk-inline", "e2e-apk-a", { photos: inlinePhotos }) },
  });
  assert(roadsInline.status === 200 && roadsInline.json?.success === true, `roads post six inline photos (${roadsInline.status})`);

  const counts = await send("/api/roads?counts=1", { token });
  assert(counts.status === 200 && counts.json?.source === "server" && counts.json?.categories && typeof counts.json.categories === "object", "counts shape");
  assert(!counts.json.fallback && !leaks(counts.text), "counts does not leak secrets");
  const countsTraining = await send("/api/roads?counts=1", { token: trainingToken });
  assert(countsTraining.status === 200 && countsTraining.json?.source === "server", "training counts");
  await sessionErrors("/api/roads?counts=1", "GET", token, "counts");

  const refresh = await send("/api/roads?refresh=1", { token });
  assert(refresh.status === 200 && Array.isArray(refresh.json?.records) && refresh.json?.source === "server", "refresh shape");
  assert(!leaks(refresh.text), "refresh does not leak secrets");
  await sessionErrors("/api/roads?refresh=1", "GET", token, "refresh");

  const blocked = await serviceFetch("app_users?id=eq.e2e-apk-a", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ is_active: false }),
  });
  assert(blocked.status === 204 || blocked.status === 200, `blocked collector (${blocked.status})`);
  const blockedLogin = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-a@example.com", password: passwordA },
  });
  assertError(blockedLogin, 403, "blocked login");
  assert(blockedLogin.json.error === "This account has been deactivated. Contact Master Admin (ICT).", "blocked login message");

  const deadline = Date.now() + 35_000;
  let blockedMe = await send("/api/auth/me", { token });
  while (blockedMe.status !== 401 && Date.now() < deadline) {
    await sleep(1000);
    blockedMe = await send("/api/auth/me", { token });
  }
  assertError(blockedMe, 401, "blocked session");
  const blockedDb = await send("/api/auth/db-token", { method: "POST", token });
  assertError(blockedDb, 401, "blocked db-token");
  const blockedRoads = await send("/api/roads", { method: "POST", token, json: { record: record(surveyId, "e2e-apk-a") } });
  assertError(blockedRoads, 401, "blocked roads post");

  await serviceFetch("app_users?id=eq.e2e-apk-a", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ is_active: true }),
  });
  const restored = await send("/api/auth/login", {
    method: "POST",
    json: { usernameOrEmail: "e2e-apk-a@example.com", password: passwordA },
  });
  assert(restored.status === 200 && restored.json?.token, "login after unblock");
  token = restored.json.token;

  const signedOut = await send("/api/users/e2e-apk-a", {
    method: "PATCH",
    token: adminToken,
    json: { revoke_sessions: true },
  });
  assert(signedOut.status === 200, `sign out everywhere (${signedOut.status})`);
  const revoked = await send("/api/auth/me", { token });
  assertError(revoked, 401, "revoked session");
  const revokedDb = await send("/api/auth/db-token", { method: "POST", token });
  assertError(revokedDb, 401, "revoked db-token");
  const revokedCounts = await send("/api/roads?counts=1", { token });
  assertError(revokedCounts, 401, "revoked counts");

  for (const origin of ["https://localhost", "capacitor://localhost"]) {
    for (const pathName of ["/rest/v1/rpc/submit_survey", "/storage/v1/object/survey-photos/surveys/e2e-apk-sign-1/1.jpg"]) {
      const preflight = await fetch(`${gateway}${pathName}`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization,content-type,apikey",
        },
      });
      await preflight.arrayBuffer().catch(() => {});
      const allowOrigin = preflight.headers.get("access-control-allow-origin") || "";
      const allowHeaders = (preflight.headers.get("access-control-allow-headers") || "").toLowerCase();
      assert(preflight.status === 204 || preflight.status === 200, `preflight ${pathName} ${origin} (${preflight.status})`);
      assert(allowOrigin === "*" || allowOrigin === origin, `preflight origin ${pathName}`);
      assert(allowHeaders.includes("authorization") && allowHeaders.includes("content-type"), `preflight headers ${pathName}`);
    }
  }
}

async function runOutage() {
  const stopped = spawnSync("docker", ["compose", "--env-file", ".env.docker", "stop", "rest"], { cwd: root, encoding: "utf8" });
  assert(stopped.status === 0, "rest stopped");
  restStopped = true;
  const token = createSessionToken("e2e-apk-a");
  const deadline = Date.now() + 35_000;
  const probes = [
    ["/api/auth/login", { method: "POST", json: { usernameOrEmail: "e2e-apk-a@example.com", password: "x" } }],
    ["/api/auth/me", { token }],
    ["/api/auth/db-token", { method: "POST", token }],
    ["/api/roads?counts=1", { token }],
    ["/api/roads", { method: "POST", token, json: { record: record(surveyId, "e2e-apk-a") } }],
  ];
  for (const [pathname, options] of probes) {
    let res = await send(pathname, options);
    while (res.status !== 503 && Date.now() < deadline) {
      await sleep(1000);
      res = await send(pathname, options);
    }
    assertError(res, 503, `outage ${pathname}`);
    assert(/unavailable right now/i.test(res.json.error), `outage ${pathname} message`);
  }
}

async function startRest() {
  const started = spawnSync("docker", ["compose", "--env-file", ".env.docker", "start", "rest"], { cwd: root, encoding: "utf8" });
  restStopped = false;
  const deadline = Date.now() + 40_000;
  let up = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${gateway}/rest/v1/`, { headers: { apikey: anon, Authorization: `Bearer ${anon}` } });
      await res.arrayBuffer().catch(() => {});
      if (res.status === 200 || res.status === 401 || res.status === 404) {
        up = true;
        break;
      }
    } catch {
      up = false;
    }
    await sleep(1000);
  }
  const dash = await send("/api/auth/me");
  assert(started.status === 0 && up && dash.status === 401, "rest is healthy again");
}

async function cleanup() {
  if (service) {
    await serviceFetch("app_users?id=like.e2e-apk-*", { method: "DELETE", headers: { Prefer: "return=minimal" } });
    await serviceFetch("app_audit_logs?user_id=like.e2e-apk-*", { method: "DELETE", headers: { Prefer: "return=minimal" } });
    await serviceFetch("app_audit_logs?target_id=like.e2e-apk-*", { method: "DELETE", headers: { Prefer: "return=minimal" } });
    const keys = attemptSubjects.map((subject) => createHash("sha256").update(subject).digest("hex"));
    await serviceFetch(`app_login_attempts?attempt_key=in.(${keys.join(",")})`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  }
  const sql = spawnSync(
    "docker",
    [
      "exec",
      "road-condition-db-1",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "DO $$ DECLARE t text; BEGIN FOR t IN SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'survey_%' LOOP IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t AND column_name = 'survey_id') THEN EXECUTE format('DELETE FROM public.%I WHERE survey_id LIKE %L', t, 'e2e-apk-%'); END IF; END LOOP; END $$;",
    ],
    { encoding: "utf8" }
  );
  if (sql.status !== 0) console.error("sql cleanup failed");
  if (service) {
    await fetch(`${gateway}/storage/v1/object/survey-photos`, {
      method: "DELETE",
      headers: { apikey: service, Authorization: `Bearer ${service}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [`surveys/${surveyId}/1.jpg`, "surveys/e2e-apk-big/1.jpg", "surveys/e2e-apk-unused/1.jpg"] }),
    });
  }
  const leftover = spawnSync(
    "docker",
    [
      "exec",
      "road-condition-db-1",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-t",
      "-A",
      "-c",
      "SELECT 'users', count(*) FROM app_users WHERE id LIKE 'e2e-apk-%' UNION ALL SELECT 'surveys', (SELECT count(*) FROM road_surveys WHERE survey_id LIKE 'e2e-apk-%') UNION ALL SELECT 'storage', (SELECT count(*) FROM storage.objects WHERE name LIKE 'surveys/e2e-apk-%');",
    ],
    { encoding: "utf8" }
  );
  if (leftover.stdout) console.log(leftover.stdout.trim());
  if (leftover.status !== 0) console.error("leftover count failed");
}

try {
  await main();
  if (outage) await runOutage();
  console.log("collector api checks passed");
} catch (error) {
  if (!process.exitCode) process.exitCode = 1;
  if (error && error.message !== "check failed") console.error("FAIL", error instanceof Error ? error.name : "error");
} finally {
  if (restStopped) {
    try {
      await startRest();
    } catch {
      process.exitCode = 1;
    }
  }
  await cleanup();
}
if (process.exitCode) process.exit(process.exitCode);
