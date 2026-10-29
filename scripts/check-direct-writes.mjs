import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const env = readDotEnv(path.join(root, ".env.local"));
const gateway = (env.SUPABASE_URL || "").replace(/\/$/, "");
const anon = env.SUPABASE_ANON_KEY || "";
const service = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || "";
const jwtSecret = env.SUPABASE_JWT_SECRET || "";
const dashboard = "http://localhost:3101";
const creds = await import(new URL("../mobile/src/lib/trainingCredentials.ts", import.meta.url));

let failed = 0;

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
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

function b64(value) {
  return Buffer.from(value).toString("base64url");
}

function mint(secret, claims) {
  const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64(JSON.stringify(claims));
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function collectorClaims(sub, extra = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub,
    role: "authenticated",
    aud: "authenticated",
    scope: "collector_write",
    iat: now,
    exp: now + 3600,
    ...extra,
  };
}

function messageOf(body) {
  if (!body) return "";
  if (typeof body === "string") return body.slice(0, 180);
  if (Array.isArray(body)) return messageOf(body[0]);
  return String(body.message || body.error || "");
}

function refused(status) {
  return status === 401 || status === 403;
}

async function send(url, token, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set("apikey", anon);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 180);
  }
  return { status: res.status, body };
}

function signRecord(id, extra = {}) {
  return {
    survey_id: id,
    asset_category: "sign",
    gps_point: "-17.83 31.05",
    road_name: "E2E",
    raw_data: { user_id: "someone-else" },
    source: "spoofed",
    ...extra,
  };
}

async function submit(token, record) {
  return send(`${gateway}/rest/v1/rpc/submit_survey`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ p_record: record }),
  });
}

function tinyJpeg() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
}

async function uploadPhoto(token, objectName) {
  return send(`${gateway}/storage/v1/object/survey-photos/${objectName}`, token, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "true" },
    body: tinyJpeg(),
  });
}

function categoriesMatch() {
  const route = fs.readFileSync(path.join(root, "lib/surveyRow.ts"), "utf8");
  const sql = fs.readFileSync(path.join(root, "backend/migrations/add_submit_survey.sql"), "utf8");
  const routePairs = [...route.matchAll(/([a-z_]+):\s*"(survey_[a-z_]+)"/g)].map((item) => `${item[1]}=${item[2]}`);
  const sqlPairs = [...sql.matchAll(/WHEN '([a-z_]+)' THEN '(survey_[a-z_]+)'/g)].map((item) => `${item[1]}=${item[2]}`);
  const routeSet = [...new Set(routePairs)].sort();
  const sqlSet = [...new Set(sqlPairs)].sort();
  return routeSet.length > 0 && routeSet.join("|") === sqlSet.join("|");
}

async function cleanup() {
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
      "DO $$ DECLARE t text; BEGIN FOR t IN SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'survey_%' LOOP IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t AND column_name = 'survey_id') THEN EXECUTE format('DELETE FROM public.%I WHERE survey_id LIKE %L', t, 'e2e-direct-%'); END IF; END LOOP; END $$;",
    ],
    { encoding: "utf8" }
  );
  console.log("sql cleanup", (sql.stdout || "").trim() || `exit ${sql.status}`);
  if (sql.status !== 0) console.log("sql cleanup error", (sql.stderr || "").trim().slice(0, 300));

  if (!gateway || !service) return;
  const del = await fetch(`${gateway}/storage/v1/object/survey-photos`, {
    method: "DELETE",
    headers: {
      apikey: service,
      Authorization: `Bearer ${service}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      prefixes: [
        "surveys/e2e-direct-1/1.jpg",
        "surveys/e2e-direct-1/1.html",
      ],
    }),
  });
  console.log("storage cleanup", del.status);
}

try {
  assert(categoriesMatch(), "submit_survey categories match categoryToTable");
  assert(gateway.startsWith("http") && anon && service && jwtSecret, "local gateway and keys are configured");

  const owner = collectorClaims("usr-direct-a");
  const ownerToken = mint(jwtSecret, owner);
  const otherToken = mint(jwtSecret, collectorClaims("usr-direct-b"));

  const anonRead = await send(`${gateway}/rest/v1/survey_road_signs?select=survey_id&limit=1`, anon);
  assert(refused(anonRead.status), `anon read refused (${anonRead.status})`);

  const anonInsert = await send(`${gateway}/rest/v1/survey_road_signs`, anon, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signRecord("e2e-direct-anon")),
  });
  assert(refused(anonInsert.status), `anon insert refused (${anonInsert.status})`);

  const anonRpc = await submit(anon, signRecord("e2e-direct-anon"));
  assert(refused(anonRpc.status), `anon submit_survey refused (${anonRpc.status})`);

  const created = await submit(ownerToken, signRecord("e2e-direct-1"));
  assert(created.status === 200 && messageOf(created.body).includes("") && JSON.stringify(created.body).includes("e2e-direct-1"), `submit new survey (${created.status} ${messageOf(created.body)})`);

  const retried = await submit(ownerToken, signRecord("e2e-direct-1", { road_name: "E2E retry" }));
  assert(retried.status === 200, `retry submit (${retried.status} ${messageOf(retried.body)})`);

  const stored = await send(
    `${gateway}/rest/v1/survey_road_signs?survey_id=eq.e2e-direct-1&select=survey_id,source,raw_data,geom_point,road_name`,
    service
  );
  const row = Array.isArray(stored.body) ? stored.body[0] : null;
  assert(stored.status === 200 && row && row.source === "mobile_app", `stored source is mobile_app (${stored.status})`);
  assert(row && row.raw_data && row.raw_data.user_id === "usr-direct-a", "stored user_id is the token sub");
  assert(row && row.geom_point, "point geometry was filled");
  assert(row && row.road_name === "E2E retry", "retry updated the same row");

  const count = await send(`${gateway}/rest/v1/survey_road_signs?survey_id=eq.e2e-direct-1&select=survey_id`, service);
  assert(Array.isArray(count.body) && count.body.length === 1, `one row after retry (${Array.isArray(count.body) ? count.body.length : "none"})`);

  const directInsert = await send(`${gateway}/rest/v1/survey_road_signs`, ownerToken, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signRecord("e2e-direct-insert")),
  });
  assert(refused(directInsert.status), `collector insert refused (${directInsert.status})`);

  const directUpdate = await send(`${gateway}/rest/v1/survey_road_signs?survey_id=eq.e2e-direct-1`, ownerToken, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ road_name: "hijack" }),
  });
  assert(refused(directUpdate.status), `collector update refused (${directUpdate.status})`);

  const directDelete = await send(`${gateway}/rest/v1/survey_road_signs?survey_id=eq.e2e-direct-1`, ownerToken, {
    method: "DELETE",
  });
  assert(refused(directDelete.status), `collector delete refused (${directDelete.status})`);

  const other = await submit(otherToken, signRecord("e2e-direct-1"));
  assert(refused(other.status) && messageOf(other.body).includes("another collector"), `second collector refused (${other.status} ${messageOf(other.body)})`);

  const otherCategory = await submit(ownerToken, signRecord("e2e-direct-1", { asset_category: "culvert" }));
  assert(otherCategory.status === 400 && messageOf(otherCategory.body).includes("another category"), `category change refused (${otherCategory.status} ${messageOf(otherCategory.body)})`);

  const now = Math.floor(Date.now() / 1000);
  const expired = await submit(mint(jwtSecret, collectorClaims("usr-direct-a", { iat: now - 120, exp: now - 60 })), signRecord("e2e-direct-expired"));
  assert(refused(expired.status), `expired token refused (${expired.status})`);

  const wrongSecret = await submit(mint("not-the-database-secret", collectorClaims("usr-direct-a")), signRecord("e2e-direct-wrong"));
  assert(refused(wrongSecret.status), `wrong secret refused (${wrongSecret.status})`);

  const noScopeClaims = collectorClaims("usr-direct-a");
  delete noScopeClaims.scope;
  const noScope = await submit(mint(jwtSecret, noScopeClaims), signRecord("e2e-direct-noscope"));
  assert(refused(noScope.status), `token without scope refused (${noScope.status} ${messageOf(noScope.body)})`);

  const unknown = await submit(ownerToken, signRecord("e2e-direct-unknown", { asset_category: "not-a-category" }));
  assert(unknown.status === 400 && messageOf(unknown.body).includes("not recognised"), `unknown category (${unknown.status} ${messageOf(unknown.body)})`);

  const badId = await submit(ownerToken, signRecord("bad id"));
  assert(badId.status === 400 && messageOf(badId.body).toLowerCase().includes("survey id"), `bad survey id (${badId.status} ${messageOf(badId.body)})`);

  const dataPhoto = await submit(ownerToken, signRecord("e2e-direct-data", { photo: "data:image/jpeg;base64,aaaa" }));
  assert(dataPhoto.status === 400 && messageOf(dataPhoto.body).includes("stored for this survey"), `data photo refused (${dataPhoto.status} ${messageOf(dataPhoto.body)})`);

  const otherPath = await submit(ownerToken, signRecord("e2e-direct-path", { photo: "surveys/e2e-direct-2/1.jpg" }));
  assert(otherPath.status === 400 && messageOf(otherPath.body).includes("stored for this survey"), `other survey photo refused (${otherPath.status} ${messageOf(otherPath.body)})`);

  const seven = await submit(ownerToken, signRecord("e2e-direct-seven", {
    photos: Array.from({ length: 7 }, (_, index) => `surveys/e2e-direct-seven/${index + 1}.jpg`),
  }));
  assert(seven.status === 400 && messageOf(seven.body).includes("at most 6"), `seven photos refused (${seven.status} ${messageOf(seven.body)})`);

  const tooBig = await submit(ownerToken, signRecord("e2e-direct-size", { notes: "x".repeat(1_100_000) }));
  assert(tooBig.status === 400 && messageOf(tooBig.body).includes("too large"), `oversize payload refused (${tooBig.status} ${messageOf(tooBig.body)})`);

  // A re-sync that leaves a field out keeps the stored value (dashboard edits survive).
  const { road_name: _omitted, ...withoutRoadName } = signRecord("e2e-direct-1", { section_name: "partial" });
  const partial = await submit(ownerToken, withoutRoadName);
  const afterPartial = await send(`${gateway}/rest/v1/survey_road_signs?survey_id=eq.e2e-direct-1&select=road_name,section_name`, service);
  const partialRow = Array.isArray(afterPartial.body) ? afterPartial.body[0] : null;
  assert(partial.status === 200 && partialRow?.road_name === "E2E retry" && partialRow?.section_name === "partial", `fields left out are kept (${partial.status} ${JSON.stringify(partialRow)})`);

  // A survey with no recorded collector (dashboard entry, old import) is off limits to collectors.
  const seed = spawnSync("docker", ["exec", "road-condition-db-1", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c",
    "INSERT INTO survey_road_signs (survey_id, asset_category, road_name, raw_data) VALUES ('e2e-direct-unowned', 'sign', 'Dashboard entry', '{}'::jsonb)"], { encoding: "utf8" });
  assert(seed.status === 0, "seeded a survey with no collector");
  const takeover = await submit(ownerToken, signRecord("e2e-direct-unowned"));
  assert(refused(takeover.status), `survey with no collector refused (${takeover.status} ${messageOf(takeover.body)})`);
  const takeoverPhoto = await uploadPhoto(ownerToken, "surveys/e2e-direct-unowned/1.jpg");
  assert(takeoverPhoto.status >= 400, `photo into a survey with no collector refused (${takeoverPhoto.status})`);

  const uploaded = await uploadPhoto(ownerToken, "surveys/e2e-direct-1/1.jpg");
  assert(uploaded.status === 200, `photo upload (${uploaded.status} ${messageOf(uploaded.body)})`);
  const upserted = await uploadPhoto(ownerToken, "surveys/e2e-direct-1/1.jpg");
  assert(upserted.status === 200, `photo upsert (${upserted.status} ${messageOf(upserted.body)})`);
  const html = await uploadPhoto(ownerToken, "surveys/e2e-direct-1/1.html");
  assert(html.status >= 400, `html name refused (${html.status})`);
  const otherUpload = await uploadPhoto(otherToken, "surveys/e2e-direct-1/2.jpg");
  assert(otherUpload.status >= 400, `other collector upload refused (${otherUpload.status})`);
  const otherRead = await send(`${gateway}/storage/v1/object/survey-photos/surveys/e2e-direct-1/1.jpg`, otherToken);
  assert(otherRead.status >= 400, `other collector read refused (${otherRead.status})`);
  const ownerRead = await send(`${gateway}/storage/v1/object/survey-photos/surveys/e2e-direct-1/1.jpg`, ownerToken);
  assert(ownerRead.status === 200, `owner can read the uploaded photo (${ownerRead.status})`);

  const noSession = await fetch(`${dashboard}/api/auth/db-token`, { method: "POST" });
  assert(noSession.status === 401, `db-token without a session (${noSession.status})`);

  const loginRes = await fetch(`${dashboard}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: creds.TRAINING_EMAIL, password: creds.TRAINING_PASSWORD }),
  });
  const login = await loginRes.json();
  assert(loginRes.status === 200 && login.token && login.user && login.user.id, `dashboard login (${loginRes.status})`);

  const dbTokenRes = await fetch(`${dashboard}/api/auth/db-token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${login.token}` },
  });
  const dbToken = await dbTokenRes.json();
  assert(dbTokenRes.status === 200 && dbToken.success && dbToken.token && dbToken.supabase_url && dbToken.anon_key, `db-token issued (${dbTokenRes.status})`);

  const viaSession = await submit(dbToken.token, signRecord("e2e-direct-session"));
  assert(viaSession.status === 200, `session token can submit_survey (${viaSession.status} ${messageOf(viaSession.body)})`);

  const list = await fetch(`${dashboard}/api/roads?page=0&pageSize=1&category=sign`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  const listBody = await list.json();
  assert(list.status === 200 && Array.isArray(listBody.records), `dashboard list (${list.status})`);

  const dashPost = await fetch(`${dashboard}/api/roads`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${login.token}` },
    body: JSON.stringify({
      record: {
        id: "e2e-direct-dash",
        asset_category: "sign",
        user_id: login.user.id,
        gps: "-17.83 31.05",
        road_name: "E2E dash",
        photo: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBxISEhUQEhIVFhUVFRUYFRUVFRUVFRUWFxUVFRUYHSggGBolGxUVITEhJSkrLi4uFx8zODMtNygtLisBCgoKDg0OGxAQGy0lICUtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLf/AABEIAAMBAAMBIgACEQEDEQH/xAAbAAACAwEBAQAAAAAAAAAAAAACAwABBAUGB//EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAEFAn//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/AX//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/AX//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAY/An//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/IX//2Q==",
      },
    }),
  });
  const dashBody = await dashPost.json();
  assert(dashPost.status === 200 && dashBody.success, `old server post (${dashPost.status} ${messageOf(dashBody)})`);

  const photoFor = await fetch(`${dashboard}/api/roads?photoFor=e2e-direct-dash`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  const photoBody = await photoFor.json();
  assert(photoFor.status === 200 && String(photoBody.photo || "").startsWith("data:image"), `photoFor keeps a data url (${photoFor.status})`);

  const deleted = await fetch(`${dashboard}/api/roads?id=e2e-direct-dash`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert(deleted.status === 200, `dashboard delete (${deleted.status})`);
} catch (err) {
  failed += 1;
  console.error("FAIL", err instanceof Error ? err.message : "check failed");
} finally {
  await cleanup();
}

if (failed > 0) {
  console.error(`direct write checks failed: ${failed}`);
  process.exit(1);
}
console.log("direct write checks passed");
