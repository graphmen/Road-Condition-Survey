/**
 * Smoke-test Next → FastAPI auth proxy (AUTH_API_URL on the dashboard).
 * Usage: node scripts/check-auth-proxy.mjs [usernameOrEmail] [password]
 */
const dash = (process.env.DASHBOARD_URL || "http://127.0.0.1:3101").replace(/\/$/, "");
const user = process.argv[2] || process.env.AUTH_CHECK_USER || "training@transport.gov.zw";
const pass = process.argv[3] || process.env.AUTH_CHECK_PASSWORD || "Training@ZimRoads2026!";

async function main() {
  const login = await fetch(`${dash}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: user, password: pass }),
  });
  const loginBody = await login.json();
  if (!login.ok || !loginBody.success || !loginBody.token) {
    throw new Error(`proxy login failed ${login.status}: ${JSON.stringify(loginBody)}`);
  }
  console.log("proxy login ok", loginBody.user?.email || loginBody.user?.id);

  const me = await fetch(`${dash}/api/auth/me`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  const meBody = await me.json();
  if (!me.ok || !meBody.success) {
    throw new Error(`proxy me failed ${me.status}: ${JSON.stringify(meBody)}`);
  }
  console.log("proxy me ok");

  const db = await fetch(`${dash}/api/auth/db-token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  const dbBody = await db.json();
  if (!db.ok || !dbBody.success || !dbBody.token) {
    throw new Error(`proxy db-token failed ${db.status}: ${JSON.stringify(dbBody)}`);
  }
  console.log("proxy db-token ok", dbBody.supabase_url);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
