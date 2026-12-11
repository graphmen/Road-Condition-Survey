/**
 * Smoke-test Auth API deletions list via FastAPI and Next proxy.
 * Usage: node scripts/check-auth-deletions.mjs [usernameOrEmail] [password]
 */
const api = (process.env.AUTH_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const dash = (process.env.DASHBOARD_URL || "http://127.0.0.1:3101").replace(/\/$/, "");
const user = process.argv[2] || process.env.AUTH_CHECK_USER || "training@transport.gov.zw";
const pass = process.argv[3] || process.env.AUTH_CHECK_PASSWORD || "Training@ZimRoads2026!";

async function login(base) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: user, password: pass }),
  });
  const body = await res.json();
  if (!res.ok || !body.success || !body.token) {
    throw new Error(`login ${base} failed ${res.status}: ${JSON.stringify(body)}`);
  }
  return body.token;
}

async function listDeletions(base, token) {
  const res = await fetch(`${base}/api/deletions`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok || !body.success || !Array.isArray(body.requests)) {
    throw new Error(`deletions ${base} failed ${res.status}: ${JSON.stringify(body)}`);
  }
  console.log("deletions ok", base, "count", body.count);
}

async function main() {
  const apiToken = await login(api);
  await listDeletions(api, apiToken);

  const bad = await fetch(`${api}/api/deletions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "nope" }),
  });
  const badBody = await bad.json();
  if (bad.status !== 400 || badBody.success !== false) {
    throw new Error(`invalid action expected 400 got ${bad.status}: ${JSON.stringify(badBody)}`);
  }
  console.log("invalid action gated ok");

  const dashToken = await login(dash);
  await listDeletions(dash, dashToken);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
