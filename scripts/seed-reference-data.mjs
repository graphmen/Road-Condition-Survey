import fs from "node:fs";
import path from "node:path";
import { PANEL_DISTRICTS_BY_PROVINCE, ZIM_PROVINCES_DISTRICTS } from "../lib/zimbabwe.ts";
import { ZIM_LOCATIONS } from "../lib/surveyRow.ts";
import { HIGHWAY_CORRIDORS } from "../lib/highways.ts";
import { HIGHWAY_PATHS } from "../lib/highwayPaths.ts";
import { categoryToTable } from "../lib/surveyRow.ts";
import { CONDITION_COLUMN_BY_CATEGORY, NAME_COLUMN_BY_CATEGORY } from "../lib/categoryColumns.ts";
import { OVERLAY_GROUPS } from "../lib/mapLayers.ts";
import { DOCUMENT_REPOSITORY, VIDEO_TUTORIALS } from "../lib/libraryContent.ts";

const root = path.resolve(import.meta.dirname, "..");
const fileEnv = readDotEnv(path.join(root, ".env.local"));
const base = (process.env.SUPABASE_URL || fileEnv.SUPABASE_URL || "").replace(/\/$/, "");
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  fileEnv.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  fileEnv.SUPABASE_SERVICE_KEY ||
  "";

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

function fail(status, text) {
  let detail = "";
  try {
    detail = String(JSON.parse(text).code || JSON.parse(text).message || "");
  } catch {
    detail = "";
  }
  console.error(`error ${status} ${detail.slice(0, 180)}`.trim());
  process.exit(1);
}

async function rest(tableAndQuery, init = {}) {
  if (!base || !key) {
    console.error("error database is not configured");
    process.exit(1);
  }
  let response;
  try {
    response = await fetch(`${base}/rest/v1/${tableAndQuery}`, {
      ...init,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        ...(init.headers || {}),
      },
    });
  } catch {
    console.error("error database unreachable");
    process.exit(1);
  }
  if (!response.ok) fail(response.status, await response.text());
  if (response.status === 204) return [];
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

async function existingKeys(table, column) {
  const found = new Set();
  for (let offset = 0; ; offset += 1000) {
    const rows = await rest(`${table}?select=${column}`, {
      headers: { Range: `${offset}-${offset + 999}`, Prefer: "count=exact" },
    });
    for (const row of rows) found.add(String(row[column]));
    if (!Array.isArray(rows) || rows.length < 1000) break;
  }
  return found;
}

async function upsert(table, conflict, rows) {
  if (!rows.length) return { inserted: 0, updated: 0 };
  const keyName = conflict;
  const known = await existingKeys(table, keyName === "province,name" ? "name" : keyName);
  let inserted = 0;
  let updated = 0;
  const chunk = 40;
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk);
    await rest(`${table}?on_conflict=${encodeURIComponent(conflict)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(slice),
    });
    for (const row of slice) {
      const id = conflict === "province,name" ? `${row.province}|${row.name}` : String(row[keyName]);
      if (known.has(conflict === "province,name" ? row.name : id)) updated += 1;
      else inserted += 1;
    }
  }
  return { inserted, updated };
}

function lineWkt(latLngPairs) {
  const coords = latLngPairs.map(([lat, lng]) => `${lng} ${lat}`).join(", ");
  return `SRID=4326;LINESTRING(${coords})`;
}

function pointWkt(lng, lat) {
  return `SRID=4326;POINT(${lng} ${lat})`;
}

function unionDistricts() {
  const provinceOrder = [...Object.keys(ZIM_PROVINCES_DISTRICTS)];
  for (const name of Object.keys(PANEL_DISTRICTS_BY_PROVINCE)) {
    if (!provinceOrder.includes(name)) provinceOrder.push(name);
  }
  const rows = [];
  const notes = [];
  provinceOrder.forEach((province, index) => {
    const fromZim = ZIM_PROVINCES_DISTRICTS[province] || [];
    const fromPanel = PANEL_DISTRICTS_BY_PROVINCE[province] || [];
    if (!ZIM_PROVINCES_DISTRICTS[province]) notes.push(`province only in the user panel: ${province}`);
    if (!PANEL_DISTRICTS_BY_PROVINCE[province]) notes.push(`province only in lib/zimbabwe.ts: ${province}`);
    const onlyZim = fromZim.filter((name) => !fromPanel.includes(name));
    const onlyPanel = fromPanel.filter((name) => !fromZim.includes(name));
    if (onlyZim.length) notes.push(`${province} only in lib/zimbabwe.ts: ${onlyZim.join(", ")}`);
    if (onlyPanel.length) notes.push(`${province} only in the user panel: ${onlyPanel.join(", ")}`);
    const names = [...fromZim];
    for (const name of fromPanel) {
      if (!names.includes(name)) names.push(name);
    }
    names.forEach((name) => rows.push({ province, name, sort_order: index }));
  });
  return { provinceOrder, rows, notes };
}

function highwayRows() {
  const notes = [];
  const rows = HIGHWAY_CORRIDORS.map((corridor) => {
    const pathKey = Object.keys(HIGHWAY_PATHS).find((label) => label.startsWith(`${corridor.id} `));
    const path = pathKey ? HIGHWAY_PATHS[pathKey] : null;
    const compact = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
    const corridorLabel = compact(corridor.name);
    const pathLabel = pathKey ? compact(pathKey.replace(/^A\d+\s+Highway\s+/, "")) : "";
    if (!path) notes.push(`${corridor.id} ${corridor.name} has no waypoint line`);
    else if (pathLabel !== corridorLabel) {
      notes.push(`${corridor.id} corridor "${corridor.name}" uses waypoint line "${pathKey}"`);
    }
    return {
      id: corridor.id,
      name: corridor.name,
      color: corridor.color,
      km: corridor.km,
      geom: path ? lineWkt(path) : null,
    };
  });
  return { rows: rows.filter((row) => row.geom), notes };
}

function categoryRows() {
  const labels = {};
  OVERLAY_GROUPS.forEach((group) => {
    group.items.forEach((item) => {
      labels[item.key] = item.label;
    });
  });
  const lineKeys = new Set(["sealed", "gravel", "earth"]);
  return Object.keys(categoryToTable).map((key, index) => ({
    key,
    table_name: categoryToTable[key],
    label: labels[key] || key,
    condition_column: CONDITION_COLUMN_BY_CATEGORY[key] || null,
    name_column: NAME_COLUMN_BY_CATEGORY[key] || null,
    geometry_kind: lineKeys.has(key) ? "line" : "point",
    sort_order: index,
  }));
}

function documentRows() {
  const videos = VIDEO_TUTORIALS.map((video, index) => ({
    id: video.id,
    kind: "video",
    title: video.title,
    description: video.description,
    url: video.src,
    category: "Training",
    sort_order: index,
    details: { duration: video.duration, chapters: video.chapters },
  }));
  const docs = DOCUMENT_REPOSITORY.map((doc, index) => ({
    id: doc.id,
    kind: "document",
    title: doc.title,
    description: doc.description,
    url: doc.filename,
    category: doc.category,
    sort_order: index,
    details: { filename: doc.filename, format: doc.format, size: doc.size, date: doc.date },
  }));
  return [...videos, ...docs];
}

function roadRows() {
  const file = path.join(root, "mobile", "public", "zimbabwe_roads.geojson");
  const collection = JSON.parse(fs.readFileSync(file, "utf8"));
  return collection.features.map((feature, index) => {
    const coords = feature.geometry.coordinates.map(([lng, lat]) => `${lng} ${lat}`).join(", ");
    return {
      feature_key: String(index),
      name: feature.properties?.name ?? null,
      highway: feature.properties?.highway ?? null,
      oneway: feature.properties?.oneway ?? null,
      geom: `SRID=4326;LINESTRING(${coords})`,
    };
  });
}

const places = unionDistricts();
const highways = highwayRows();
for (const note of places.notes) console.log(`district-diff ${note}`);
for (const note of highways.notes) console.log(`highway-diff ${note}`);

const provinceCounts = await upsert(
  "ref_provinces",
  "name",
  places.provinceOrder.map((name, sort_order) => ({ name, sort_order }))
);
console.log(`provinces inserted=${provinceCounts.inserted} updated=${provinceCounts.updated}`);

const districtKnown = new Set((await rest("ref_districts?select=province,name")).map((row) => `${row.province}|${row.name}`));
let districtInserted = 0;
let districtUpdated = 0;
for (let i = 0; i < places.rows.length; i += 40) {
  const slice = places.rows.slice(i, i + 40).map(({ province, name }) => ({ province, name }));
  await rest("ref_districts?on_conflict=province,name", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(slice),
  });
  for (const row of slice) {
    if (districtKnown.has(`${row.province}|${row.name}`)) districtUpdated += 1;
    else districtInserted += 1;
  }
}
console.log(`districts inserted=${districtInserted} updated=${districtUpdated}`);

const placeCounts = await upsert(
  "ref_places",
  "name",
  ZIM_LOCATIONS.map((place) => ({
    name: place.name,
    province: place.province,
    district: place.district,
    geom: pointWkt(place.lng, place.lat),
  }))
);
console.log(`places inserted=${placeCounts.inserted} updated=${placeCounts.updated}`);

const highwayCounts = await upsert("ref_highways", "id", highways.rows);
console.log(`highways inserted=${highwayCounts.inserted} updated=${highwayCounts.updated}`);

const categoryCounts = await upsert("ref_categories", "key", categoryRows());
console.log(`categories inserted=${categoryCounts.inserted} updated=${categoryCounts.updated}`);

const documentCounts = await upsert("app_documents", "id", documentRows());
console.log(`documents inserted=${documentCounts.inserted} updated=${documentCounts.updated}`);

const network = roadRows();
const networkKnown = await existingKeys("ref_road_network", "feature_key");
let networkInserted = 0;
let networkUpdated = 0;
for (let i = 0; i < network.length; i += 40) {
  const slice = network.slice(i, i + 40);
  await rest("ref_road_network?on_conflict=feature_key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(slice),
  });
  for (const row of slice) {
    if (networkKnown.has(row.feature_key)) networkUpdated += 1;
    else networkInserted += 1;
  }
}
console.log(`road_network inserted=${networkInserted} updated=${networkUpdated} total=${network.length}`);
