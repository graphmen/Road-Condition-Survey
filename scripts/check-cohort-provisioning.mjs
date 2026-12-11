import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hashPassword, verifyPassword } from "../lib/auth/password.ts";
import { parseCsv, processCandidates, validateRows } from "./provision-cohort-users.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const records = parseCsv(`\uFEFFemail,full_name,role,province,district,is_training_account,is_super_admin
new.collector@example.invalid,"Example, Collector",data_collector,Example Province,Example District,,
missing.province@example.invalid,Missing Province,data_collector,,Example District,,
training@transport.gov.zw,,, ,,,
marked.training@example.invalid,Training Marker,data_collector,Example Province,Example District,yes,
admin@example.invalid,Blocked Admin,master_admin,, ,,
privileged@example.invalid,Blocked Super Admin,national_coordinator,,,,true
district@example.invalid,Missing District,district_coordinator,Example Province,,,
`);
const validation = validateRows(records);
assert.equal(validation.candidates.length, 1);
assert.equal(validation.candidates[0].user.full_name, "Example, Collector");
assert.equal(validation.counts.skipped_training, 2);
assert.equal(validation.counts.skipped_invalid, 4);
assert.throws(() => validateRows(parseCsv("email,full_name,role,password\na@example.invalid,A,data_collector,")), /forbidden/);
assert.throws(() => parseCsv('email,full_name,role\na@example.invalid,"Broken,data_collector'), /unterminated/);

const sharedPassword = randomBytes(32).toString("base64url");
const sharedHash = hashPassword(sharedPassword);
assert.equal(verifyPassword(sharedPassword, sharedHash), true);
assert.equal(verifyPassword("not-the-password", sharedHash), false);

const dryRunCounts = { created: 0, skipped_existing: 0, skipped_invalid: 0, skipped_training: 0, failed: 0, would_create: 0 };
let writes = 0;
await processCandidates(validation.candidates, {
  existingEmails: new Set(),
  dryRun: true,
  passwordHash: sharedHash,
  insertUser: async () => { writes += 1; },
  counts: dryRunCounts,
  events: [],
});
assert.equal(writes, 0);
assert.equal(dryRunCounts.would_create, 1);

const existingEmails = new Set();
const createdUsers = [];
const liveCounts = { created: 0, skipped_existing: 0, skipped_invalid: 0, skipped_training: 0, failed: 0, would_create: 0 };
const insertUser = async (user) => {
  createdUsers.push(user);
  return { alreadyExists: false };
};
await processCandidates(validation.candidates, {
  existingEmails,
  dryRun: false,
  passwordHash: sharedHash,
  insertUser,
  counts: liveCounts,
  events: [],
});
await processCandidates(validation.candidates, {
  existingEmails,
  dryRun: false,
  passwordHash: sharedHash,
  insertUser,
  counts: liveCounts,
  events: [],
});
assert.equal(createdUsers.length, 1);
assert.equal(liveCounts.created, 1);
assert.equal(liveCounts.skipped_existing, 1);
assert.match(createdUsers[0].id, /^usr-\d+-[a-f0-9]{12}$/);
assert.equal(createdUsers[0].password_hash, sharedHash);
assert.equal(createdUsers[0].must_change_password, true);
assert.equal(createdUsers[0].is_active, true);
assert.equal(createdUsers[0].is_training_account, false);
assert.equal(createdUsers[0].is_super_admin, false);
assert.equal(Object.hasOwn(createdUsers[0], "created_by"), false);
assert.equal(Object.hasOwn(createdUsers[0], "username"), false);

const databaseUsers = [];
let rejectWrites = false;
const server = createServer((request, response) => {
  if (request.method === "GET" && request.url.startsWith("/rest/v1/app_users?")) {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(databaseUsers.map(({ email }) => ({ email }))));
    return;
  }
  if (request.method === "POST" && request.url === "/rest/v1/app_users") {
    if (rejectWrites) {
      response.writeHead(500);
      response.end();
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      databaseUsers.push(JSON.parse(body));
      response.writeHead(201);
      response.end();
    });
    return;
  }
  response.writeHead(404);
  response.end();
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const address = server.address();
  const secret = randomBytes(32).toString("base64url");
  const serviceKey = randomBytes(24).toString("hex");
  const runCli = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/provision-cohort-users.mjs", "data/cohort-users.example.csv", ...args], {
      cwd: root,
      env: {
        ...process.env,
        COHORT_TEMP_PASSWORD: secret,
        SUPABASE_URL: `http://127.0.0.1:${address.port}`,
        SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      },
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });

  const preview = await runCli("--dry-run");
  assert.equal(preview.code, 0, preview.output);
  assert.match(preview.output, /would_create=3/);
  assert.equal(databaseUsers.length, 0);

  rejectWrites = true;
  const failedWrites = await runCli();
  assert.equal(failedWrites.code, 1, failedWrites.output);
  assert.match(failedWrites.output, /failed=3/);
  assert.equal(databaseUsers.length, 0);
  rejectWrites = false;

  const provisioned = await runCli();
  assert.equal(provisioned.code, 0, provisioned.output);
  assert.match(provisioned.output, /created=3/);
  assert.equal(databaseUsers.length, 3);
  for (const user of databaseUsers) {
    assert.equal(verifyPassword(secret, user.password_hash), true);
    assert.equal(user.must_change_password, true);
    assert.equal(user.is_training_account, false);
  }
  const hashesBeforeRerun = databaseUsers.map((user) => user.password_hash);
  const rerun = await runCli();
  assert.equal(rerun.code, 0, rerun.output);
  assert.match(rerun.output, /skipped_existing=3/);
  assert.deepEqual(databaseUsers.map((user) => user.password_hash), hashesBeforeRerun);
  for (const output of [preview.output, failedWrites.output, provisioned.output, rerun.output]) {
    assert.equal(output.includes(secret), false);
    assert.equal(output.includes(serviceKey), false);
    for (const user of databaseUsers) assert.equal(output.includes(user.password_hash), false);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log("Cohort provisioning checks passed.");