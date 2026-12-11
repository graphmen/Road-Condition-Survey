const base = (
  process.env.MUST_CHANGE_PASSWORD_CHECK_URL ||
  process.env.AUTH_API_URL ||
  "http://127.0.0.1:8001"
).replace(/\/$/, "");
const usernameOrEmail = process.env.AUTH_CHECK_MUST_CHANGE_USER || "";
const currentPassword = process.env.AUTH_CHECK_MUST_CHANGE_PASSWORD || "";
const newPassword = process.env.AUTH_CHECK_MUST_CHANGE_NEW_PASSWORD || "";
const REQUIRED_ERROR = "You must change your password before accessing survey data.";

async function requestJson(label, path, init) {
  let response;
  try {
    response = await fetch(`${base}${path}`, init);
  } catch {
    throw new Error(`${label} request failed.`);
  }
  const body = await response.json().catch(() => null);
  if (!body) throw new Error(`${label} returned invalid JSON (HTTP ${response.status}).`);
  return { response, body };
}

async function main() {
  if (!usernameOrEmail || !currentPassword || !newPassword) {
    console.log(
      "Skipped: set AUTH_CHECK_MUST_CHANGE_USER, AUTH_CHECK_MUST_CHANGE_PASSWORD, and AUTH_CHECK_MUST_CHANGE_NEW_PASSWORD for a dedicated flagged test account."
    );
    return;
  }
  if (newPassword.length < 8 || newPassword === currentPassword) {
    throw new Error("The new test password must be at least 8 characters and differ from the current password.");
  }

  const login = await requestJson("Login", "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail, password: currentPassword }),
  });
  if (!login.response.ok || !login.body.success || !login.body.token) {
    throw new Error(`Login failed (HTTP ${login.response.status}).`);
  }
  if (login.body.must_change_password !== true && login.body.user?.must_change_password !== true) {
    throw new Error("The test account is not flagged to change its password.");
  }

  const authHeaders = { Authorization: `Bearer ${login.body.token}` };
  const blocked = await requestJson("Flagged db-token", "/api/auth/db-token", {
    method: "POST",
    headers: authHeaders,
  });
  if (
    blocked.response.status !== 403 ||
    blocked.body.success !== false ||
    blocked.body.error !== REQUIRED_ERROR ||
    blocked.body.token
  ) {
    throw new Error(`Flagged db-token response was not the expected 403 (HTTP ${blocked.response.status}).`);
  }

  const changed = await requestJson("Change password", "/api/auth/change-password", {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
  if (!changed.response.ok || !changed.body.success) {
    throw new Error(`Password change failed (HTTP ${changed.response.status}).`);
  }

  const allowed = await requestJson("Updated db-token", "/api/auth/db-token", {
    method: "POST",
    headers: authHeaders,
  });
  if (!allowed.response.ok || !allowed.body.success || !allowed.body.token) {
    throw new Error(`Updated db-token request failed (HTTP ${allowed.response.status}).`);
  }
  console.log("Must-change-password flow passed: login, db-token denial, password change, and db-token success.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Must-change-password check failed.");
  process.exitCode = 1;
});