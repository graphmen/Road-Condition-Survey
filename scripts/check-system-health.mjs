/**
 * Smoke-test System health/overview (developer gate + Auth API / dual-run).
 * Usage: node scripts/check-system-health.mjs [usernameOrEmail] [password]
 *
 * Non-developer accounts (e.g. training) must get 403. Set SYSTEM_CHECK_DEVELOPER=1
 * plus a developer login to assert 200 + services payload.
 */
const api = (process.env.AUTH_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const user = process.argv[2] || process.env.AUTH_CHECK_USER || "training@transport.gov.zw";
const pass = process.argv[3] || process.env.AUTH_CHECK_PASSWORD || "Training@ZimRoads2026!";
const expectDeveloper = process.env.SYSTEM_CHECK_DEVELOPER === "1";

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function login(base) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: user, password: pass }),
  });
  const body = await res.json();
  assert(res.ok && body.success && body.token, `login ${base} failed ${res.status}: ${JSON.stringify(body)}`);
  return body.token;
}

async function get(base, path, token) {
  const res = await fetch(`${base}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = await res.json().catch(() => ({}));
  return { res, body };
}

async function main() {
  const noAuth = await get(api, "/api/system/health");
  assert(noAuth.res.status === 401, `expected 401 without token, got ${noAuth.res.status}`);
  console.log("401 without token ok");

  const token = await login(api);
  const health = await get(api, "/api/system/health", token);
  const overview = await get(api, "/api/system/overview", token);

  if (expectDeveloper) {
    assert(health.res.ok && health.body.success && Array.isArray(health.body.services), `health ${health.res.status}: ${JSON.stringify(health.body)}`);
    assert(overview.res.ok && overview.body.success && overview.body.users, `overview ${overview.res.status}: ${JSON.stringify(overview.body)}`);
    console.log(`developer health ok (${health.body.services.length} services, overall=${health.body.overall})`);
  } else {
    assert(health.res.status === 403, `expected 403 for non-developer health, got ${health.res.status}`);
    assert(overview.res.status === 403, `expected 403 for non-developer overview, got ${overview.res.status}`);
    console.log("403 for non-developer ok");
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
