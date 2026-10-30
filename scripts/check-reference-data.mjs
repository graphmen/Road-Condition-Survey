import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PANEL_DISTRICTS_BY_PROVINCE, ZIM_PROVINCES_DISTRICTS } from "../lib/zimbabwe.ts";
import { ZIM_LOCATIONS, categoryToTable } from "../lib/surveyRow.ts";
import { HIGHWAY_CORRIDORS } from "../lib/highways.ts";
import { DOCUMENT_REPOSITORY, VIDEO_TUTORIALS } from "../lib/libraryContent.ts";

const root = path.resolve(import.meta.dirname, "..");
const env = readDotEnv(path.join(root, ".env.local"));
if (!process.env.AUTH_SECRET && env.AUTH_SECRET) process.env.AUTH_SECRET = env.AUTH_SECRET;
const { createSessionToken } = await import("../lib/auth/session.ts");

const gateway = (env.SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const anon = env.SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";
const service =
  env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  "";
const dashboard = "http://127.0.0.1:3101";
let failed = 0;

function assert(cond, message) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", message);
    return;
  }
  console.log("ok", message);
}

function readDotEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

const countColumn = {
  ref_provinces: "name",
  ref_districts: "name",
  ref_places: "name",
  ref_highways: "id",
  ref_categories: "key",
  app_documents: "id",
  ref_road_network: "feature_key",
};

async function countOf(table) {
  const response = await fetch(`${gateway}/rest/v1/${table}?select=${countColumn[table]}`, {
    headers: {
      apikey: service,
      Authorization: `Bearer ${service}`,
      Prefer: "count=exact",
      Range: "0-0",
    },
  });
  const range = response.headers.get("content-range") || "";
  const total = Number(range.split("/")[1]);
  return { status: response.status, total };
}

function expectedDistricts() {
  const provinces = [...Object.keys(ZIM_PROVINCES_DISTRICTS)];
  for (const name of Object.keys(PANEL_DISTRICTS_BY_PROVINCE)) {
    if (!provinces.includes(name)) provinces.push(name);
  }
  let count = 0;
  for (const province of provinces) {
    const names = new Set([
      ...(ZIM_PROVINCES_DISTRICTS[province] || []),
      ...(PANEL_DISTRICTS_BY_PROVINCE[province] || []),
    ]);
    count += names.size;
  }
  return { provinces: provinces.length, districts: count };
}

function caseTables() {
  const sql = fs.readFileSync(path.join(root, "backend", "migrations", "add_submit_survey.sql"), "utf8");
  const pairs = [...sql.matchAll(/WHEN '([^']+)' THEN '([^']+)'/g)].map((match) => [match[1], match[2]]);
  return pairs;
}

function round6(value) {
  return Math.round(Number(value) * 1e6) / 1e6;
}

function featureKey(feature) {
  return JSON.stringify({
    name: feature.properties?.name ?? null,
    highway: feature.properties?.highway ?? null,
    oneway: feature.properties?.oneway ?? null,
    coordinates: (feature.geometry?.coordinates || []).map(([lng, lat]) => [round6(lng), round6(lat)]),
  });
}

const expected = expectedDistricts();
const tables = {
  ref_provinces: expected.provinces,
  ref_districts: expected.districts,
  ref_places: ZIM_LOCATIONS.length,
  ref_highways: HIGHWAY_CORRIDORS.length,
  ref_categories: Object.keys(categoryToTable).length,
  app_documents: VIDEO_TUTORIALS.length + DOCUMENT_REPOSITORY.length,
  ref_road_network: 10342,
};

for (const [table, want] of Object.entries(tables)) {
  const got = await countOf(table);
  const readable = Number.isFinite(got.total) ? got.total : got.status;
  assert(got.total === want, `${table} count ${readable} expected ${want}`);
}

const categories = await fetch(`${gateway}/rest/v1/ref_categories?select=key,table_name&order=sort_order.asc`, {
  headers: { apikey: service, Authorization: `Bearer ${service}` },
}).then((response) => response.json());
const fromCode = Object.entries(categoryToTable);
const fromSql = caseTables();
assert(
  JSON.stringify(categories.map((row) => [row.key, row.table_name])) === JSON.stringify(fromCode),
  "ref_categories match categoryToTable"
);
assert(JSON.stringify(fromCode) === JSON.stringify(fromSql), "ref_categories match submit_survey CASE");

for (const table of ["ref_provinces", "ref_districts", "ref_places", "ref_highways", "ref_categories", "ref_road_network", "app_documents", "app_users"]) {
  const response = await fetch(`${gateway}/rest/v1/${table}?select=*&limit=1`, {
    headers: { apikey: anon, Authorization: `Bearer ${anon}` },
  });
  assert(response.status === 401 || response.status === 403, `anon ${table} refused (${response.status})`);
}

const openList = await fetch(`${dashboard}/api/roads?page=0&pageSize=5`);
assert(openList.status === 401, `anonymous /api/roads is ${openList.status}`);
const openRef = await fetch(`${dashboard}/api/reference`);
assert(openRef.status === 401, `anonymous /api/reference is ${openRef.status}`);
const publicFile = await fetch(`${dashboard}/roads-data.json`);
assert(publicFile.status === 404, `/roads-data.json is ${publicFile.status}`);

const token = createSessionToken("usr-training-1");
const signed = await fetch(`${dashboard}/api/roads?page=0&pageSize=5`, {
  headers: { Authorization: `Bearer ${token}` },
});
assert(signed.status === 200, `signed-in /api/roads is ${signed.status}`);
const signedRef = await fetch(`${dashboard}/api/reference`, {
  headers: { Authorization: `Bearer ${token}` },
});
assert(signedRef.status === 200, `signed-in /api/reference is ${signedRef.status}`);

const exported = path.join(os.tmpdir(), "ref-road-network-roundtrip.geojson");
const ran = spawnSync(process.execPath, ["scripts/export-road-network.mjs", exported], {
  cwd: root,
  encoding: "utf8",
});
assert(ran.status === 0, `export-road-network exit ${ran.status}`);
if (ran.status === 0) {
  const original = JSON.parse(fs.readFileSync(path.join(root, "mobile", "public", "zimbabwe_roads.geojson"), "utf8"));
  const copy = JSON.parse(fs.readFileSync(exported, "utf8"));
  assert(original.features.length === copy.features.length, `road features ${copy.features.length}`);
  let same = original.features.length === copy.features.length;
  for (let i = 0; same && i < original.features.length; i += 1) {
    if (featureKey(original.features[i]) !== featureKey(copy.features[i])) same = false;
  }
  assert(same, "road network round-trip matches the collector GeoJSON");
}

if (failed) process.exit(1);
console.log("reference data checks passed");
