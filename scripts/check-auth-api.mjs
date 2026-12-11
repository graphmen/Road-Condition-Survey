/**
 * Smoke-test FastAPI Auth on :8001 (login → me → db-token).
 * Usage: node scripts/check-auth-api.mjs [usernameOrEmail] [password]
 */
const base = (process.env.AUTH_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const user = process.argv[2] || process.env.AUTH_CHECK_USER || "";
const pass = process.argv[3] || process.env.AUTH_CHECK_PASSWORD || "";

async function main() {
  const health = await fetch(`${base}/health`);
  if (!health.ok) throw new Error(`health ${health.status}`);
  console.log("health ok");

  if (!user || !pass) {
    console.log("Skip login: pass username and password args to exercise login/me/db-token");
    return;
  }

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: user, password: pass }),
  });
  const loginBody = await login.json();
  if (!login.ok || !loginBody.success || !loginBody.token) {
    throw new Error(`login failed ${login.status}: ${JSON.stringify(loginBody)}`);
  }
  console.log("login ok", loginBody.user?.email || loginBody.user?.id);

  const me = await fetch(`${base}/api/auth/me`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  const meBody = await me.json();
  if (!me.ok || !meBody.success) {
    throw new Error(`me failed ${me.status}: ${JSON.stringify(meBody)}`);
  }
  console.log("me ok", meBody.user?.id);

  const db = await fetch(`${base}/api/auth/db-token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  const dbBody = await db.json();
  if (!db.ok || !dbBody.success || !dbBody.token || !dbBody.supabase_url) {
    throw new Error(`db-token failed ${db.status}: ${JSON.stringify(dbBody)}`);
  }
  console.log("db-token ok", dbBody.supabase_url, "expires", dbBody.expires_at);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
