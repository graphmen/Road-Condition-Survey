import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const fileEnv = readDotEnv(path.join(root, ".env.local"));
const base = (process.env.SUPABASE_URL || fileEnv.SUPABASE_URL || "").replace(/\/$/, "");
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  fileEnv.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  fileEnv.SUPABASE_SERVICE_KEY ||
  "";
const out = process.argv[2] || path.join(root, "mobile", "public", "zimbabwe_roads.geojson");

function readDotEnv(file) {
  const parsed = {};
  if (!fs.existsSync(file)) return parsed;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    parsed[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return parsed;
}

if (!base || !key) {
  console.error("error database is not configured");
  process.exit(1);
}

const rows = [];
for (let offset = 0; ; offset += 1000) {
  const response = await fetch(
    `${base}/rest/v1/ref_road_network?select=feature_key,name,highway,oneway,geom&order=feature_key.asc`,
    {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Range: `${offset}-${offset + 999}`,
      },
    }
  );
  if (!response.ok) {
    console.error(`error ${response.status}`);
    process.exit(1);
  }
  const page = await response.json();
  rows.push(...page);
  if (!Array.isArray(page) || page.length < 1000) break;
}

rows.sort((a, b) => Number(a.feature_key) - Number(b.feature_key));
const features = rows.map((row) => ({
  type: "Feature",
  properties: {
    name: row.name ?? null,
    highway: row.highway ?? null,
    oneway: row.oneway ?? null,
  },
  geometry: row.geom,
}));

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ type: "FeatureCollection", features }));
console.log(`exported ${features.length}`);
