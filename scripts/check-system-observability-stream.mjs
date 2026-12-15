/**
 * Smoke-test System observability SSE (developer gate + first tick).
 * Usage:
 *   node scripts/check-system-observability-stream.mjs [usernameOrEmail] [password]
 *
 * Defaults expect a non-developer account to receive 403.
 * Set SYSTEM_CHECK_DEVELOPER=1 with a developer login to assert stream events.
 *
 * Env:
 *   DASHBOARD_URL  (default http://127.0.0.1:3101)
 *   AUTH_API_URL   (default http://127.0.0.1:8001) — login only
 */
const dash = (process.env.DASHBOARD_URL || "http://127.0.0.1:3101").replace(/\/$/, "");
const api = (process.env.AUTH_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const user = process.argv[2] || process.env.AUTH_CHECK_USER || "training@transport.gov.zw";
const pass = process.argv[3] || process.env.AUTH_CHECK_PASSWORD || "Training@ZimRoads2026!";
const expectDeveloper = process.env.SYSTEM_CHECK_DEVELOPER === "1";

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function login() {
  const res = await fetch(`${api}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: user, password: pass }),
  });
  const body = await res.json();
  assert(res.ok && body.success && body.token, `login failed ${res.status}: ${JSON.stringify(body)}`);
  return body.token;
}

function parseSseChunk(buffer) {
  const frames = [];
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const block of parts) {
    if (!block.trim()) continue;
    let event = "message";
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    frames.push({ event, data: dataLines.join("\n") });
  }
  return { frames, rest };
}

async function openStream(token) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 45_000);
  try {
    const res = await fetch(`${dash}/api/system/observability/stream?hours=24&source=audit&page_size=10`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "text/event-stream",
      },
      signal: ac.signal,
      cache: "no-store",
    });
    return { res, ac, timer };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function consumeUntil(res, wantEvents) {
  assert(res.body, "stream response has no body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const seen = new Set();
  const deadline = Date.now() + 40_000;

  while (Date.now() < deadline) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSseChunk(buffer);
    buffer = parsed.rest;
    for (const frame of parsed.frames) {
      seen.add(frame.event);
      if (wantEvents.every((e) => seen.has(e))) {
        await reader.cancel().catch(() => undefined);
        return seen;
      }
    }
  }
  await reader.cancel().catch(() => undefined);
  return seen;
}

async function main() {
  const noAuth = await fetch(`${dash}/api/system/observability/stream?hours=1`, {
    headers: { Accept: "text/event-stream" },
  });
  assert(noAuth.status === 401, `expected 401 without token, got ${noAuth.status}`);
  console.log("401 without token ok");

  const token = await login();
  const { res, timer } = await openStream(token);

  try {
    if (!expectDeveloper) {
      assert(res.status === 403, `expected 403 for non-developer stream, got ${res.status}`);
      console.log("403 for non-developer ok");
      return;
    }

    assert(res.ok, `expected 200 stream for developer, got ${res.status}`);
    const seen = await consumeUntil(res, ["ready", "overview", "metrics", "failures", "heartbeat"]);
    for (const ev of ["ready", "overview", "metrics", "failures", "heartbeat"]) {
      assert(seen.has(ev), `missing SSE event: ${ev} (seen=${[...seen].join(",")})`);
    }
    console.log(`developer stream ok (events: ${[...seen].join(", ")})`);
  } finally {
    clearTimeout(timer);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
