/**
 * Smoke-test Auth API deletions (list scoping, request, review authz).
 * Usage: node scripts/check-auth-deletions.mjs [usernameOrEmail] [password]
 */
const api = (process.env.AUTH_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const dash = (process.env.DASHBOARD_URL || "http://127.0.0.1:3101").replace(/\/$/, "");
const user = process.argv[2] || process.env.AUTH_CHECK_USER || "training@transport.gov.zw";
const pass = process.argv[3] || process.env.AUTH_CHECK_PASSWORD || "Training@ZimRoads2026!";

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
  return { token: body.token, userId: body.user?.id };
}

async function listDeletions(base, token) {
  const res = await fetch(`${base}/api/deletions`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  assert(res.ok && body.success && Array.isArray(body.requests), `deletions ${base} failed ${res.status}: ${JSON.stringify(body)}`);
  return body;
}

async function main() {
  const noAuth = await fetch(`${api}/api/deletions`);
  assert(noAuth.status === 401, `expected 401 without token, got ${noAuth.status}`);
  console.log("401 without token ok");

  const { token, userId } = await login(api);
  const before = await listDeletions(api, token);
  console.log("deletions list ok", api, "count", before.count);

  const surveyId = `e2e-del-${Date.now()}`;
  const created = await fetch(`${api}/api/deletions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "request_deletion",
      survey_id: surveyId,
      table_name: "survey_sealed_roads",
      asset_category: "sealed",
      asset_name: "E2E deletion smoke",
      reason: "auth-api smoke",
    }),
  });
  const createdBody = await created.json();
  assert(
    created.ok && createdBody.success && createdBody.request?.id,
    `request_deletion failed ${created.status}: ${JSON.stringify(createdBody)}`
  );
  assert(createdBody.request.requested_by === userId, "created request must belong to caller");
  console.log("request_deletion ok", createdBody.request.id);

  const after = await listDeletions(api, token);
  assert(
    after.requests.some((r) => r.id === createdBody.request.id),
    "caller must see their own pending request in the list"
  );
  assert(
    after.requests.every((r) => r.requested_by === userId || r.assigned_approver_role),
    "list rows must be own or review-scoped"
  );
  console.log("list scoping ok");

  const forbiddenReview = await fetch(`${api}/api/deletions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "review_deletion",
      request_id: createdBody.request.id,
      decision: "approved",
    }),
  });
  const forbiddenBody = await forbiddenReview.json();
  // Training provincial_coordinator escalates to national_coordinator — cannot self-approve.
  assert(
    forbiddenReview.status === 403 && forbiddenBody.success === false,
    `expected 403 self-review, got ${forbiddenReview.status}: ${JSON.stringify(forbiddenBody)}`
  );
  console.log("out-of-scope review gated ok");

  const bad = await fetch(`${api}/api/deletions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "nope" }),
  });
  const badBody = await bad.json();
  assert(bad.status === 400 && badBody.success === false, `invalid action expected 400 got ${bad.status}`);
  console.log("invalid action gated ok");

  const dashToken = (await login(dash)).token;
  const proxied = await listDeletions(dash, dashToken);
  assert(
    proxied.requests.some((r) => r.id === createdBody.request.id),
    "proxy list must include own request"
  );
  console.log("deletions proxy ok", dash, "count", proxied.count);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
