/**
 * The phone's request helpers, with fetch stubbed. No device and no live server.
 */
const nav = { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36" };
Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
globalThis.CapacitorCustomPlatform = { name: "android" };
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};

const { describeSyncError, describeSyncResponse, SyncTimeoutError } = await import("../mobile/src/lib/prepareSyncPayload.ts");
const dbToken = await import("../mobile/src/lib/dbToken.ts");
const photo = await import("../mobile/src/lib/photoUpload.ts");
const { sendSurveyDirect } = await import("../mobile/src/lib/directSync.ts");
const { mobileAuthFetch, saveMobileAuth } = await import("../mobile/src/lib/auth.ts");

function assert(cond, message) {
  if (!cond) {
    console.error("FAIL", message);
    process.exit(1);
  }
  console.log("ok", message);
}

function jsonResponse(status, body, type = "application/json") {
  return new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": type },
  });
}

const calls = [];
function installFetch(handler) {
  calls.length = 0;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init, calls.length);
  };
}

const dbTokenBody = {
  success: true,
  token: "aaa.bbb.ccc",
  expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  supabase_url: "http://127.0.0.1:9",
  anon_key: "anon-test",
};

async function syncMessages() {
  const cases = [
    [400, { error: "Missing record data" }, "Missing record data"],
    [401, { error: "Authentication required" }, "Authentication required"],
    [403, { error: "This survey was recorded by another collector." }, "This survey was recorded by another collector."],
    [404, { error: "Not found" }, "Not found"],
    [413, {}, "Survey is too large to upload. Remove a photo and queue it again."],
    [500, { error: "Authentication error" }, "Authentication error"],
    [502, { error: "Paginated fetch failed" }, "Paginated fetch failed"],
    [503, { error: "Sign-in is unavailable right now. Try again shortly." }, "Sign-in is unavailable right now. Try again shortly."],
  ];
  for (const [status, body, expected] of cases) {
    const message = await describeSyncResponse(jsonResponse(status, body));
    assert(message === expected && !message.includes("[object Object]"), `describeSyncResponse ${status}`);
  }
  const html = await describeSyncResponse(new Response("<html>nope</html>", { status: 502, headers: { "content-type": "text/html" } }));
  assert(html === "Server problem (HTTP 502). Try again later.", "describeSyncResponse HTML");
  const empty = await describeSyncResponse(new Response("", { status: 400 }));
  assert(empty === "Server refused the survey (HTTP 400).", "describeSyncResponse empty");
  const timeout = describeSyncError(new SyncTimeoutError(120000));
  assert(timeout.includes("No reply from the server") && timeout.includes("will not duplicate"), "describeSyncError timeout");
  assert(describeSyncError(new TypeError("Failed to fetch")) === "No connection to the server. Check mobile data or Wi-Fi.", "describeSyncError network");
  assert(describeSyncError(new DOMException("The operation was aborted", "AbortError")) === "Upload timed out. Check the signal and try again.", "describeSyncError abort");
  assert(describeSyncError(new Error("Photo 1 of 1 did not upload (HTTP 400).")).includes("did not upload"), "describeSyncError Error");
  assert(describeSyncError({}) === "Upload failed.", "describeSyncError plain object");
  assert(describeSyncError("") === "Upload failed.", "describeSyncError blank");
}

async function tokenCache() {
  dbToken.clearDbToken();
  let hits = 0;
  installFetch(() => {
    hits += 1;
    return jsonResponse(200, dbTokenBody);
  });
  const first = await dbToken.getDbToken("http://127.0.0.1:3101", "session-token");
  const second = await dbToken.getDbToken("http://127.0.0.1:3101", "session-token");
  assert(first && second && first.token === second.token && hits === 1, "db token reused while fresh");

  dbToken.replaceDbTokenCache({ ...first, expiresAt: new Date(Date.now() + 60 * 1000).toISOString() });
  const third = await dbToken.getDbToken("http://127.0.0.1:3101", "session-token");
  assert(third && hits === 2, "db token refreshed inside five minutes");

  installFetch(() => jsonResponse(500, { error: "Survey upload tokens are not configured" }));
  dbToken.clearDbToken();
  let failed = null;
  try {
    await dbToken.getDbToken("http://127.0.0.1:3101", "session-token");
  } catch (error) {
    failed = error;
  }
  assert(failed instanceof Error && !(failed instanceof photo.SessionEndedError), "db token refresh failure is a plain Error");
  assert(failed && failed.message.includes("not configured"), "db token refresh failure keeps the server message");
}

function draft(extra = {}) {
  return {
    id: "e2e-apk-client",
    asset_category: "sign",
    status: "queued",
    gps: "-17.83 31.05",
    road_name: "Client",
    user_id: "e2e-apk-a",
    ...extra,
  };
}

async function expectError(run, needle, label) {
  let failed = null;
  try {
    await run();
  } catch (error) {
    failed = error;
  }
  assert(failed instanceof Error, `${label} throws`);
  assert(String(failed.message).includes(needle), `${label}: ${failed && failed.message}`);
}

async function direct() {
  nav.userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36";
  const photoData = "data:image/jpeg;base64,QQ==";
  nav.userAgent = "Mozilla/5.0 (Linux; Android 7.0; old) AppleWebKit/537.36";
  assert(photo.fileUploadWorks() === false, "fileUploadWorks is false on Android 7");
  installFetch(() => jsonResponse(200, dbTokenBody));
  await expectError(
    () =>
      sendSurveyDirect({
        draft: draft({ photo: photoData }),
        db: { updateDraft: async () => {} },
        apiBase: "http://127.0.0.1:3101",
        sessionToken: "session-token",
        uploaded: {},
      }),
    "cannot upload survey photos",
    "Android below 8"
  );
  assert(calls.length === 1, "Android below 8 only asked for a db-token");

  nav.userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36";
  assert(photo.fileUploadWorks() === true, "fileUploadWorks is true on Android 14");

  for (const status of [404, 503]) {
    dbToken.clearDbToken();
    installFetch(() => jsonResponse(status, { error: "down" }));
    await expectError(
      () =>
        sendSurveyDirect({
          draft: draft(),
          db: { updateDraft: async () => {} },
          apiBase: "http://127.0.0.1:3101",
          sessionToken: "session-token",
          uploaded: {},
        }),
      "not available",
      `db-token ${status}`
    );
  }

  dbToken.clearDbToken();
  installFetch(() => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
  await expectError(
    () =>
      sendSurveyDirect({
        draft: draft(),
        db: { updateDraft: async () => {} },
        apiBase: "http://127.0.0.1:3101",
        sessionToken: "session-token",
        uploaded: {},
      }),
    "not available",
    "non-JSON db-token"
  );

  async function rejectedOnce(status, body, type = "application/json") {
    dbToken.clearDbToken();
    let rpc = 0;
    let tokens = 0;
    installFetch((url) => {
      if (url.endsWith("/api/auth/db-token")) {
        tokens += 1;
        return jsonResponse(200, dbTokenBody);
      }
      rpc += 1;
      if (rpc === 1) return new Response(JSON.stringify(body), { status, headers: { "content-type": type } });
      return jsonResponse(200, { success: true });
    });
    const result = await sendSurveyDirect({
      draft: draft(),
      db: { updateDraft: async () => {} },
      apiBase: "http://127.0.0.1:3101",
      sessionToken: "session-token",
      uploaded: {},
    });
    assert(result === "sent" && tokens === 2 && rpc === 2, `token rejected ${status} refreshes once`);
  }

  await rejectedOnce(401, { message: "JWT expired" });
  await rejectedOnce(400, { message: "JWT expired" });
  await rejectedOnce(403, { message: "jwt malformed" });

  dbToken.clearDbToken();
  installFetch((url) => {
    if (url.endsWith("/api/auth/db-token")) return jsonResponse(200, dbTokenBody);
    return new Response("nope", { status: 404, headers: { "content-type": "text/plain" } });
  });
  await expectError(
    () =>
      sendSurveyDirect({
        draft: draft(),
        db: { updateDraft: async () => {} },
        apiBase: "http://127.0.0.1:3101",
        sessionToken: "session-token",
        uploaded: {},
      }),
    "HTTP 404",
    "non-JSON Supabase answer"
  ); // describeSyncResponse → "Server refused the survey (HTTP 404)."
}

async function photos() {
  nav.userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36";
  const data = "data:image/jpeg;base64,QQ==";
  const fingerprint = photo.photoFingerprint(data);
  const path = photo.assignedPath("e2e-apk-client", 0);
  assert(fingerprint.includes(String(data.length)) && path === "surveys/e2e-apk-client/1.jpg", "photo fingerprint and path");

  installFetch((url) => {
    if (url.endsWith("/api/photos/sign")) {
      return jsonResponse(200, { success: true, uploads: [{ path, url: "http://127.0.0.1:9/upload" }] });
    }
    return jsonResponse(200, { ok: true });
  });
  const reused = await photo.uploadDraftPhotos({
    apiBase: "http://127.0.0.1:3101",
    token: "session-token",
    surveyId: "e2e-apk-client",
    photos: [data],
    uploaded: { [fingerprint]: path },
  });
  assert(reused && reused[0] === path && calls.length === 1, "uploaded_photos skips the PUT on retry");

  installFetch((url) => {
    if (url.endsWith("/api/photos/sign")) {
      return jsonResponse(200, { success: true, uploads: [{ path, url: "http://127.0.0.1:9/upload" }] });
    }
    return jsonResponse(400, { error: "expired" });
  });
  let expired = null;
  try {
    await photo.uploadDraftPhotos({
      apiBase: "http://127.0.0.1:3101",
      token: "session-token",
      surveyId: "e2e-apk-client",
      photos: [data],
      uploaded: {},
    });
  } catch (error) {
    expired = error;
  }
  assert(expired instanceof Error && expired.message.includes("HTTP 400"), "expired signed URL is a plain error");
}

async function authHeader() {
  store.set("zim_roads_token", "session-token");
  saveMobileAuth({ id: "e2e-apk-a", email: "a@example.com", full_name: "A", role: "data_collector", is_active: true }, "session-token");
  installFetch(() => jsonResponse(200, { success: true }));
  await mobileAuthFetch("http://127.0.0.1:3101", "/api/roads?counts=1");
  const headers = new Headers(calls[0].init.headers);
  const url = new URL(calls[0].url);
  assert(headers.get("Authorization") === "Bearer session-token", "mobileAuthFetch sends the bearer token");
  assert(url.host === "127.0.0.1:3101", "mobileAuthFetch stays on the dashboard host");
}

await syncMessages();
await tokenCache();
await direct();
await photos();
await authHeader();
console.log("collector client checks passed");
