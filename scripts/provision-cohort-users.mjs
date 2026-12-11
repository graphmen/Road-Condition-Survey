import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hashPassword } from "../lib/auth/password.ts";
import { TRAINING_EMAIL } from "../lib/trainingCredentials.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE_SIZE = 1000;
const ROLE_VALUES = new Set([
  "master_admin",
  "ict_admin",
  "developer",
  "national_coordinator",
  "provincial_coordinator",
  "district_coordinator",
  "data_collector",
]);
const ALLOWED_COLUMNS = new Set([
  "email",
  "full_name",
  "role",
  "province",
  "district",
  "phone_number",
  "username",
  "is_training_account",
  "is_super_admin",
]);
const REQUIRED_COLUMNS = ["email", "full_name", "role"];

function counters() {
  return {
    created: 0,
    skipped_existing: 0,
    skipped_invalid: 0,
    skipped_training: 0,
    failed: 0,
    would_create: 0,
  };
}

class CohortError extends Error {
  constructor(message) {
    super(message);
    this.name = "CohortError";
  }
}

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;
    process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
}

function parseArgs(argv) {
  const options = { dryRun: false, strict: false, help: false, csvPath: "" };
  for (const arg of argv) {
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("-")) throw new CohortError("Unknown option.");
    else if (!options.csvPath) options.csvPath = arg;
    else throw new CohortError("Only one CSV path may be provided.");
  }
  if (!options.help && !options.csvPath) throw new CohortError("A CSV path is required.");
  return options;
}

export function parseCsv(text) {
  const input = text.replace(/^\uFEFF/, "");
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
        quoteClosed = true;
      } else {
        field += char;
      }
      continue;
    }

    if (char === ",") {
      record.push(field);
      field = "";
      quoteClosed = false;
    } else if (char === "\r" || char === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      quoteClosed = false;
      if (char === "\r" && input[i + 1] === "\n") i += 1;
    } else if (char === '"') {
      if (field.length !== 0 || quoteClosed) throw new CohortError("CSV contains malformed quoting.");
      quoted = true;
    } else if (quoteClosed) {
      if (!/\s/.test(char)) throw new CohortError("CSV contains malformed quoting.");
    } else {
      field += char;
    }
  }

  if (quoted) throw new CohortError("CSV contains an unterminated quoted field.");
  if (field.length > 0 || record.length > 0 || quoteClosed) {
    record.push(field);
    records.push(record);
  }
  return records;
}

function readFlag(value) {
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["", "false", "0", "no"].includes(normalized)) return false;
  return null;
}

export function validateRows(records) {
  if (!records.length || !records[0].length) throw new CohortError("CSV is empty.");
  const headers = records[0].map((header) => header.trim().toLowerCase());
  if (headers.some((header) => !header)) throw new CohortError("CSV contains an empty column name.");
  if (new Set(headers).size !== headers.length) throw new CohortError("CSV contains duplicate column names.");

  const forbidden = headers.find((header) => ["id", "password", "password_hash"].includes(header));
  if (forbidden) throw new CohortError(`CSV column '${forbidden}' is forbidden.`);
  const unknown = headers.find((header) => !ALLOWED_COLUMNS.has(header));
  if (unknown) throw new CohortError(`CSV column '${unknown}' is not supported.`);
  const missing = REQUIRED_COLUMNS.filter((column) => !headers.includes(column));
  if (missing.length) throw new CohortError(`CSV is missing required column(s): ${missing.join(", ")}.`);

  const result = { candidates: [], events: [], counts: counters() };
  for (let index = 1; index < records.length; index += 1) {
    const values = records[index];
    if (values.every((value) => !String(value ?? "").trim())) continue;
    const rowNumber = index + 1;
    if (values.length > headers.length) {
      result.counts.skipped_invalid += 1;
      result.events.push({ rowNumber, outcome: "skipped_invalid", reason: "row has more values than the header" });
      continue;
    }

    const row = Object.fromEntries(headers.map((header, column) => [header, String(values[column] ?? "").trim()]));
    const trainingFlag = readFlag(row.is_training_account || "");
    if (row.email.toLowerCase() === TRAINING_EMAIL.toLowerCase() || trainingFlag === true) {
      result.counts.skipped_training += 1;
      result.events.push({ rowNumber, outcome: "skipped_training" });
      continue;
    }

    let invalidReason = "";
    if (trainingFlag === null) invalidReason = "is_training_account must be true/false when supplied";
    const superAdminFlag = readFlag(row.is_super_admin || "");
    if (!invalidReason && superAdminFlag === null) invalidReason = "is_super_admin must be true/false when supplied";
    if (!invalidReason && superAdminFlag === true) invalidReason = "super-admin accounts cannot be provisioned from CSV";
    if (!invalidReason && !/^\S+@\S+\.\S+$/.test(row.email)) invalidReason = "email is invalid";
    if (!invalidReason && !row.full_name) invalidReason = "full_name is required";
    if (!invalidReason && !ROLE_VALUES.has(row.role)) invalidReason = "role is not a supported UserRole";
    if (!invalidReason && row.role === "master_admin") invalidReason = "master_admin accounts cannot be provisioned from CSV";
    if (!invalidReason && ["provincial_coordinator", "district_coordinator", "data_collector"].includes(row.role) && !row.province) {
      invalidReason = "province is required for this role";
    }
    if (!invalidReason && ["district_coordinator", "data_collector"].includes(row.role) && !row.district) {
      invalidReason = "district is required for this role";
    }

    if (invalidReason) {
      result.counts.skipped_invalid += 1;
      result.events.push({ rowNumber, outcome: "skipped_invalid", reason: invalidReason });
      continue;
    }

    result.candidates.push({ rowNumber, user: row });
  }
  return result;
}

function createPayload(user, passwordHash) {
  const payload = {
    id: `usr-${Date.now()}-${randomBytes(6).toString("hex")}`,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
    is_active: true,
    must_change_password: true,
    is_super_admin: false,
    is_training_account: false,
    password_hash: passwordHash,
    created_at: new Date().toISOString(),
  };
  for (const field of ["username", "phone_number", "province", "district"]) {
    if (user[field]) payload[field] = user[field];
  }
  return payload;
}

export async function processCandidates(candidates, { existingEmails, dryRun, passwordHash, insertUser, counts, events }) {
  for (const candidate of candidates) {
    const emailKey = candidate.user.email.toLowerCase();
    if (existingEmails.has(emailKey)) {
      counts.skipped_existing += 1;
      events.push({ rowNumber: candidate.rowNumber, outcome: "skipped_existing" });
      continue;
    }

    if (dryRun) {
      counts.would_create += 1;
      existingEmails.add(emailKey);
      events.push({ rowNumber: candidate.rowNumber, outcome: "would_create" });
      continue;
    }

    try {
      const result = await insertUser(createPayload(candidate.user, passwordHash));
      if (result?.alreadyExists) {
        counts.skipped_existing += 1;
        existingEmails.add(emailKey);
        events.push({ rowNumber: candidate.rowNumber, outcome: "skipped_existing" });
        continue;
      }
      counts.created += 1;
      existingEmails.add(emailKey);
      events.push({ rowNumber: candidate.rowNumber, outcome: "created" });
    } catch {
      counts.failed += 1;
      events.push({ rowNumber: candidate.rowNumber, outcome: "failed" });
    }
  }
}

function getSupabaseConfig() {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || "";
  if (!base || !key) throw new CohortError("SUPABASE_URL and a service-role key are required.");
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new CohortError("SUPABASE_URL must be a valid HTTP(S) URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new CohortError("SUPABASE_URL must be a valid HTTP(S) URL without embedded credentials.");
  }
  return { base, key };
}

function createRestClient(base, key) {
  return async function rest(tableAndQuery, init = {}) {
    let response;
    try {
      response = await fetch(`${base}/rest/v1/${tableAndQuery}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          ...(init.headers || {}),
        },
      });
    } catch {
      throw new CohortError("Supabase request failed or timed out.");
    }
    return response;
  };
}

async function loadExistingEmails(rest) {
  const emails = new Set();
  for (let offset = 0; ; ) {
    const response = await rest(`app_users?select=email&order=id.asc&limit=${PAGE_SIZE}&offset=${offset}`, {
      headers: { Prefer: "count=exact" },
    });
    if (!response.ok) throw new CohortError(`Could not check existing users (HTTP ${response.status}).`);
    let rows;
    try {
      rows = await response.json();
    } catch {
      throw new CohortError("Supabase returned an unreadable user list.");
    }
    if (!Array.isArray(rows)) throw new CohortError("Supabase returned an invalid user list.");
    for (const row of rows) {
      if (typeof row.email === "string") emails.add(row.email.toLowerCase());
    }
    const range = response.headers.get("content-range") || "";
    const totalPart = range.split("/")[1] || "";
    const total = /^\d+$/.test(totalPart) ? Number(totalPart) : null;
    if (total !== null && offset + rows.length >= total) return emails;
    if (total === null && rows.length < PAGE_SIZE) return emails;
    if (!rows.length) throw new CohortError("Supabase returned an incomplete user list.");
    offset += rows.length;
  }
}

async function insertUser(rest, payload) {
  const response = await rest("app_users", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(payload),
  });
  if (response.status === 409) return { alreadyExists: true };
  if (!response.ok) throw new CohortError(`Supabase rejected a user insert (HTTP ${response.status}).`);
  return { alreadyExists: false };
}

function printSummary(summary, dryRun) {
  const fields = [
    `created=${summary.created}`,
    `skipped_existing=${summary.skipped_existing}`,
    `skipped_invalid=${summary.skipped_invalid}`,
    `skipped_training=${summary.skipped_training}`,
    `failed=${summary.failed}`,
  ];
  if (dryRun) fields.push(`would_create=${summary.would_create}`);
  console.log(`summary ${fields.join(" ")}`);
}

function printUsage() {
  console.log("Usage: node scripts/provision-cohort-users.mjs <csv-path> [--dry-run] [--strict]");
}

async function main() {
  const summary = counters();
  let dryRun = false;
  let strict = false;
  let exitCode = 0;
  try {
    const options = parseArgs(process.argv.slice(2));
    dryRun = options.dryRun;
    strict = options.strict;
    if (options.help) {
      printUsage();
      return;
    }

    loadEnvFile(path.join(root, ".env.local"));
    const tempPassword = process.env.COHORT_TEMP_PASSWORD || "";
    if (!tempPassword.trim()) throw new CohortError("COHORT_TEMP_PASSWORD is required.");

    let csvText;
    try {
      csvText = fs.readFileSync(path.resolve(options.csvPath), "utf8");
    } catch {
      throw new CohortError("CSV file could not be read.");
    }
    const validation = validateRows(parseCsv(csvText));
    Object.assign(summary, validation.counts);
    for (const event of validation.events) {
      const reason = event.reason ? ` (${event.reason})` : "";
      console.log(`row ${event.rowNumber}: ${event.outcome}${reason}`);
    }

    const { base, key } = getSupabaseConfig();
    const rest = createRestClient(base, key);
    const existingEmails = await loadExistingEmails(rest);
    const passwordHash = hashPassword(tempPassword);
    await processCandidates(validation.candidates, {
      existingEmails,
      dryRun,
      passwordHash,
      insertUser: (payload) => insertUser(rest, payload),
      counts: summary,
      events: validation.events,
    });
    for (const event of validation.events.slice(validation.events.length - validation.candidates.length)) {
      if (["would_create", "created", "skipped_existing", "failed"].includes(event.outcome)) {
        console.log(`row ${event.rowNumber}: ${event.outcome}`);
      }
    }
    if (summary.failed > 0 || (strict && summary.skipped_invalid > 0)) exitCode = 1;
  } catch (error) {
    summary.failed += 1;
    console.error(`error: ${error instanceof CohortError ? error.message : "Cohort provisioning failed."}`);
    exitCode = 1;
  } finally {
    printSummary(summary, dryRun);
  }
  if (strict && summary.skipped_invalid > 0) exitCode = 1;
  process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}