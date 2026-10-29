/**
 * Copy public table rows from the hosted database in .env DATABASE_URL
 * into the local Docker Postgres. Read-only on the hosted database.
 * Prints table names and row counts only.
 */
import fs from "fs";
import { spawnSync } from "child_process";

const container = "road-condition-db-1";
const skipTables = new Set([
  "spatial_ref_sys",
  "geometry_columns",
  "geography_columns",
  "raster_columns",
  "raster_overviews",
]);

function readEnv(file) {
  const values = {};
  if (!fs.existsSync(file)) {
    console.error(`Missing ${file}`);
    process.exit(1);
  }
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}

function run(args, { input } = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  return { status: result.status ?? 1, output };
}

function remoteEnv(remote) {
  const database = remote.pathname.replace(/^\//, "") || "postgres";
  return [
    "-e", `PGHOST=${remote.hostname}`,
    "-e", `PGPORT=${remote.port || "5432"}`,
    "-e", `PGUSER=${decodeURIComponent(remote.username)}`,
    "-e", `PGPASSWORD=${decodeURIComponent(remote.password)}`,
    "-e", `PGDATABASE=${database}`,
    "-e", "PGSSLMODE=require",
    "-e", "PGCONNECT_TIMEOUT=8",
  ];
}

function queryRemote(remote, sql) {
  return run([
    "exec",
    ...remoteEnv(remote),
    container,
    "psql",
    "-v", "ON_ERROR_STOP=1",
    "-At",
    "-c", sql,
  ]);
}

function remoteSql(remote, sql) {
  const result = queryRemote(remote, sql);
  if (result.status !== 0) {
    console.error(result.output.replace(/password=[^ \n]+/gi, "password=***"));
    process.exit(1);
  }
  return result.output.trim();
}

async function openRemote(start) {
  const candidates = [start];
  const user = decodeURIComponent(start.username);
  const dot = user.indexOf(".");
  if (dot > 0) {
    const direct = new URL(start.href);
    direct.username = user.slice(0, dot);
    direct.hostname = `db.${user.slice(dot + 1)}.supabase.co`;
    direct.port = "5432";
    candidates.push(direct);
  }

  let last = "";
  for (const candidate of candidates) {
    for (let attempt = 1; attempt <= 4; attempt++) {
      console.log(`Connecting to ${candidate.hostname} (${attempt}/4)`);
      const result = queryRemote(candidate, "SELECT 1");
      if (result.status === 0) return candidate;
      last = result.output;
      await new Promise((resolve) => setTimeout(resolve, 8000));
    }
  }
  console.error(last.replace(/password=[^ \n]+/gi, "password=***"));
  process.exit(1);
}

function localSql(sql) {
  const result = run([
    "exec",
    "-e", "PGHOST=/var/run/postgresql",
    "-e", "PGUSER=postgres",
    "-e", "PGDATABASE=postgres",
    container,
    "psql",
    "-v", "ON_ERROR_STOP=1",
    "-At",
    "-c", sql,
  ]);
  if (result.status !== 0) {
    console.error(result.output);
    process.exit(1);
  }
  return result.output.trim();
}

const tableSql = `
  SELECT c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
  ORDER BY 1
`;

const hosted = readEnv(".env");
const remoteUrl = hosted.DATABASE_URL;
if (!remoteUrl) {
  console.error("DATABASE_URL is missing from .env");
  process.exit(1);
}

if (hosted.SUPABASE_URL && hosted.SUPABASE_ANON_KEY) {
  const wake = await fetch(`${hosted.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/`, {
    headers: {
      apikey: hosted.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${hosted.SUPABASE_ANON_KEY}`,
    },
  });
  console.log(`Hosted API responded ${wake.status}. Waiting for the database to accept connections.`);
  await new Promise((resolve) => setTimeout(resolve, 8000));
}

const remote = await openRemote(new URL(remoteUrl));
console.log(`Reading hosted public tables from ${remote.hostname}`);

const remoteTables = remoteSql(remote, tableSql)
  .split("\n")
  .map((name) => name.trim())
  .filter((name) => name && !skipTables.has(name));

const localTables = new Set(
  localSql(tableSql)
    .split("\n")
    .map((name) => name.trim())
    .filter(Boolean)
);

const tables = remoteTables.filter((name) => localTables.has(name));
const skipped = remoteTables.filter((name) => !localTables.has(name));
if (skipped.length) {
  console.log(`Skipped hosted tables with no local table: ${skipped.join(", ")}`);
}
if (!tables.length) {
  console.error("No shared public tables to copy.");
  process.exit(1);
}

const columnSql = (table) => `
  SELECT a.attname || '|' || pg_catalog.format_type(a.atttypid, a.atttypmod)
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = '${table.replace(/'/g, "''")}'
    AND a.attnum > 0
    AND NOT a.attisdropped
  ORDER BY a.attnum
`;

function columnMap(fetcher, table) {
  const rows = fetcher(columnSql(table)).split("\n").filter(Boolean);
  const columns = new Map();
  for (const row of rows) {
    const splitAt = row.indexOf("|");
    columns.set(row.slice(0, splitAt), row.slice(splitAt + 1));
  }
  return columns;
}

const alters = [];
for (const table of tables) {
  const remoteColumns = columnMap((sql) => remoteSql(remote, sql), table);
  const existing = columnMap(localSql, table);
  for (const [name, type] of remoteColumns) {
    if (!existing.has(name)) {
      const quotedTable = table.replace(/"/g, "\"\"");
      const quotedName = name.replace(/"/g, "\"\"");
      alters.push(
        `ALTER TABLE public."${quotedTable}" ADD COLUMN IF NOT EXISTS "${quotedName}" ${type};`
      );
    }
  }
}

if (alters.length) {
  console.log(`Adding ${alters.length} missing column(s) on the local database.`);
  localSql(alters.join("\n"));
}

const dump = run([
  "exec",
  ...remoteEnv(remote),
  container,
  "pg_dump",
  "--data-only",
  "--no-owner",
  "--no-privileges",
  "--disable-triggers",
  "-f", "/tmp/hosted-public.sql",
  ...tables.flatMap((table) => ["-t", `public.${table}`]),
]);
if (dump.status !== 0) {
  console.error(dump.output.replace(/password=[^ \n]+/gi, "password=***"));
  process.exit(1);
}

const quoted = tables.map((table) => `public."${table.replace(/"/g, "\"\"")}"`).join(", ");
const restore = run([
  "exec",
  "-e", "PGHOST=/var/run/postgresql",
  "-e", "PGUSER=postgres",
  "-e", "PGDATABASE=postgres",
  container,
  "psql",
  "-v", "ON_ERROR_STOP=1",
  "--single-transaction",
  "-c", `TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`,
  "-f", "/tmp/hosted-public.sql",
]);
run(["exec", container, "rm", "-f", "/tmp/hosted-public.sql"]);
if (restore.status !== 0) {
  console.error(restore.output);
  process.exit(1);
}

console.log("Local row counts:");
for (const table of tables) {
  const safe = table.replace(/"/g, "\"\"");
  const count = localSql(`SELECT count(*) FROM public."${safe}"`);
  console.log(`${table}\t${count}`);
}
