/**
 * Smoke-test Auth API users list via FastAPI and Next proxy.
 * Usage: node scripts/check-auth-users.mjs [usernameOrEmail] [password]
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

async function listUsers(base, token) {
  const res = await fetch(`${base}/api/users`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok || !body.success || !Array.isArray(body.users)) {
    throw new Error(`users ${base} failed ${res.status}: ${JSON.stringify(body)}`);
  }
  console.log("users ok", base, "count", body.count, "roles", (body.provisionable_roles || []).length);
}

async function main() {
  const apiToken = await login(api);
  await listUsers(api, apiToken);

  const dashToken = await login(dash);
  await listUsers(dash, dashToken);

  const recover = await fetch(`${api}/api/auth/recover`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "nobody@example.com",
      recovery_key: "wrong-key",
      new_password: "Password1!",
    }),
  });
  const recoverBody = await recover.json();
  if (recover.status !== 403 && recover.status !== 503) {
    throw new Error(`recover expected 403/503 got ${recover.status}: ${JSON.stringify(recoverBody)}`);
  }
  console.log("recover gated ok", recover.status, recoverBody.error);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
