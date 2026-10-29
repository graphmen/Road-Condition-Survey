import { NextResponse } from "next/server";
import roadsData from "@/public/roads-data.json";
import { mergePhotoLists, normalizePhotos, slimRecordForList, getRecordStatus, getCategoryKey, getAssetName, getSadcValue } from "@/components/helpers";
import { accuracyFromGpsText, categoryToTable, classifyProvinceDistrict, inferAssetCategory, mapDraftToSupabaseTable, normaliseRecord } from "@/lib/surveyRow";
import { rejectWriter } from "@/lib/auth/requestAuth";
import { databaseConfigured, supabaseUrl, supabaseWriteHeaders, supabaseRestHeaders } from "@/lib/supabaseServer";
import { recordedByForSurvey } from "@/lib/surveyOwner";
import { createSignedViewUrls, isStoragePhotoPath, photoStorageConfigured } from "@/lib/photoStorage";
import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";
/** Allow enough time for parallel slim Supabase fetches on Vercel (Pro). */
export const maxDuration = 60;

const OFFLINE_MODE = process.env["OFFLINE_MODE"] === "true";

const HIGHWAYS: Record<string, [number, number][]> = {
  "A1 Highway (Harare - Chirundu)": [
    [-17.8292, 31.0522],  // Harare
    [-17.3606, 30.2014],  // Chinhoyi
    [-16.8833, 29.6167],  // Karoi
    [-16.0392, 28.8475]   // Chirundu
  ],
  "A2 Highway (Harare - Nyamapanda)": [
    [-17.8292, 31.0522],  // Harare
    [-17.4333, 32.2167],  // Mutoko
    [-16.9667, 32.8500]   // Nyamapanda
  ],
  "A3 Highway (Harare - Bulawayo)": [
    [-17.8292, 31.0522],  // Harare
    [-18.0833, 30.4500],  // Chegutu
    [-18.9167, 29.8167],  // Kwekwe
    [-19.4500, 29.8167],  // Gweru
    [-20.1500, 28.5833]   // Bulawayo
  ],
  "A4 Highway (Harare - Masvingo - Beitbridge)": [
    [-17.8292, 31.0522],  // Harare
    [-19.0167, 30.8833],  // Chivhu
    [-20.0833, 30.8333],  // Masvingo
    [-22.2178, 30.0000]   // Beitbridge
  ],
  "A5 Highway (Harare - Mutare)": [
    [-17.8292, 31.0522],  // Harare
    [-18.1833, 31.5500],  // Marondera
    [-18.5333, 32.1167],  // Rusape
    [-18.9667, 32.6333]   // Mutare
  ]
};

function pointToSegmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) {
    return Math.sqrt((px - x1) ** 2 + (py - y1) ** 2);
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  return Math.sqrt((px - closestX) ** 2 + (py - closestY) ** 2);
}

function pointToPathDistance(px: number, py: number, path: [number, number][]): number {
  let minDistance = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const dist = pointToSegmentDistance(px, py, path[i][0], path[i][1], path[i + 1][0], path[i + 1][1]);
    if (dist < minDistance) {
      minDistance = dist;
    }
  }
  return minDistance;
}

function classifyHighway(lat: number | null | undefined, lng: number | null | undefined): string {
  if (lat === null || lat === undefined || lng === null || lng === undefined || isNaN(lat) || isNaN(lng)) {
    return "A4 Highway (Harare - Masvingo - Beitbridge)";
  }
  let minDistance = Infinity;
  let bestHighway = "A4 Highway (Harare - Masvingo - Beitbridge)";
  for (const [name, path] of Object.entries(HIGHWAYS)) {
    const dist = pointToPathDistance(lat, lng, path);
    if (dist < minDistance) {
      minDistance = dist;
      bestHighway = name;
    }
  }
  return bestHighway;
}

function flattenAndNormaliseRecords(rawSubmissions: any[]): any[] {
  const flatRecords: any[] = [];

  for (const r of rawSubmissions) {
    const section = r.section;
    const hasRepeats = Object.keys(r).some((k) => k.startsWith("repeat_"));

    if (!section || !hasRepeats) {
      flatRecords.push(normaliseRecord(r));
      continue;
    }

    let repeatKey = "";
    if (section === "bridge") repeatKey = "repeat_bridges";
    else if (section === "culvet") repeatKey = "repeat_culvets";
    else if (section === "rsign") repeatKey = "repeat_road_sign";
    else if (section === "bstop") repeatKey = "repeat_bus_stop";
    else if (section === "gv") repeatKey = "repeat_gravel";
    else if (section === "jxn") repeatKey = "repeat_junction";
    else if (section === "sl") repeatKey = "repeat_group_ub9az10";
    else if (section === "sr") repeatKey = "repeat_group_ui4fh40";

    const items = r[repeatKey] || [];
    if (!items.length) {
      continue;
    }

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const flat: any = {};
      const submissionId = r._id;
      flat._id = `${submissionId}_${section}_${idx}`;

      // Metadata
      flat.survey_date = (r._submission_time || "").split("T")[0];
      const submittedBy = r._submitted_by || "zingsa";
      flat.surveyor_name = `Eng. ${submittedBy.charAt(0).toUpperCase() + submittedBy.slice(1)}`;
      flat.section_name = "Main Highway Section";
      flat.vegetation = "none";
      flat.image_SADC_compliant = "yes";

      // GPS
      let gpsVal: string | null = null;
      for (const [ik, iv] of Object.entries(item)) {
        if (["location", "coordinates", "road_sign_001", "Mark_Location"].some((x) => ik.includes(x))) {
          gpsVal = iv as string;
          break;
        }
      }

      if (gpsVal) {
        flat.gps = gpsVal;
        const parts = gpsVal.split(" ");
        if (parts.length >= 2) {
          try {
            const lat = parseFloat(parts[0]);
            const lng = parseFloat(parts[1]);
            flat._geolocation = [lat, lng];
            flat.road_name = classifyHighway(lat, lng);
          } catch (e) {}
        }
      }

      if (!flat.road_name) {
        for (const [ik, iv] of Object.entries(item)) {
          if (["Road_Name", "Road_Name_001", "Road_Name_002"].some((x) => ik.includes(x))) {
            flat.road_name = iv;
            break;
          }
        }
        if (!flat.road_name) {
          flat.road_name = "A4 Highway (Harare - Masvingo - Beitbridge)";
        }
      }

      // Copy short keys
      for (const [ik, iv] of Object.entries(item)) {
        const shortKey = ik.split("/").pop()!;
        if (!["location", "coordinates", "road_sign_001", "Mark_Location"].some((x) => shortKey.includes(x))) {
          flat[shortKey] = iv;
        }
      }

      // Map conditional fields
      if (section === "bridge") {
        flat.bridge = flat.bridge || "Bridge Structure";
        const btype = flat.btype;
        if (btype === "single_lane") flat.bridge_type = "slc";
        else if (btype === "high_level") flat.bridge_type = "hldc";
        else flat.bridge_type = btype || "hldc";

        const parapetVal = flat.parapet;
        if (parapetVal === "no") flat.parapet = "undamaged";
        else if (parapetVal === "yes") flat.parapet = "damaged";
        else flat.parapet = parapetVal || "undamaged";

        const chem = flat.chemical_effect;
        if (chem === "fair") flat.chemical_effect = "mild";
        else if (chem === "poor") flat.chemical_effect = "severe";
        else flat.chemical_effect = chem || "none";

        flat.bridge_joints = flat.bridge_joints || "good";
        flat.bearings_state = flat.bearings_state || "good";
        flat.bridge_crossing = flat.crossing || "river";

        const drain = flat.drainage;
        if (drain === "poor") flat.drainage = "clogged";
        else flat.drainage = drain || "good";

        const conds = [flat.bridge_joints, flat.bearings_state, flat.drainage];
        if (conds.includes("poor") || conds.includes("clogged")) {
          flat.bridge_condition = "poor";
        } else if (conds.includes("fair")) {
          flat.bridge_condition = "fair";
        } else {
          flat.bridge_condition = "good";
        }
      } else if (section === "culvet") {
        const cclass = flat.culvet_class;
        if (cclass === "pipe") flat.culvet_class = "pipe_culvert";
        else if (cclass === "box") flat.culvet_class = "box_culvert";
        else flat.culvet_class = cclass || "pipe_culvert";
        flat.culvet_type = flat.culvet_type || "concrete";
        flat.culvet_serviceability = flat.culvet_serviceability || "good";
      } else if (section === "rsign") {
        flat.image_SADC_compliant = flat.sadc_compliant || "yes";
        flat.sign_condition = flat.Condition || "good";
        flat.sign_name = flat.Signage_Name || "SADC Sign";
      } else if (section === "jxn") {
        flat.junction_type = flat.What_is_the_type_of_junction || "t_junction";
        flat.junction_condition = flat.junction_condition || "good";
        flat.kerbs = flat.Kerbs || "no";
        flat.junction_sign = flat.junction_sign || "no";
      } else if (section === "bstop") {
        flat.bus_stop_present = flat.bus_stop_present || "yes";
        flat.bus_stop_condition = flat.Condition_001 || "good";
        flat.route_number = flat.Route_number_010 || "";
      } else if (section === "gv") {
        flat.gravel_road_name = flat.Road_Name || "Gravel Road Segment";
        flat.gravel_road_class = flat.Road_Class || "urban_collector";
        flat.gravel_thickness = flat.Gravel_Thickness_mm || "";
        flat.gravel_condition = flat.Riding_Quality_degree || "good";
        flat.drainage_condition = flat.Drainage_condition || "good";
        flat.vegetation = flat.servitude_vegetation || "none";
      } else if (section === "sr") {
        flat.paved_road_name = flat.Road_Name_002 || "Paved Road Segment";
        flat.paved_road_class = flat.Road_Class_002 || "secondary";
        flat.paved_road_type = flat.Road_Type || "";
        flat.paved_road_condition = flat.Riding_quality_degree_001 || "good";
        flat.pothole_patches = flat.Pothole_patches_degree || "none";
        flat.vegetation = flat.servitude_vegetation_001 || "none";
      }

      // Ensure province/district classification for repeat group records
      if (!flat.province || !flat.district) {
        const geo = flat._geolocation;
        if (geo && geo.length >= 2 && geo[0] !== null && geo[0] !== undefined && geo[1] !== null && geo[1] !== undefined) {
          const { province, district } = classifyProvinceDistrict(geo[0], geo[1]);
          if (!flat.province) flat.province = province;
          if (!flat.district) flat.district = district;
        } else {
          if (!flat.province && r.province) flat.province = r.province;
          if (!flat.district && r.district) flat.district = r.district;
        }
      }

      // Final fallback if still missing
      if (!flat.province) flat.province = "Harare";
      if (!flat.district) flat.district = "Harare";

      flatRecords.push(normaliseRecord(flat));
    }
  }

  return flatRecords;
}

function getLocalCache() {
  try {
    const cachePath = path.resolve(process.cwd(), "public", "roads-data.json");
    if (fs.existsSync(cachePath)) {
      const fileContent = fs.readFileSync(cachePath, "utf-8");
      const json = JSON.parse(fileContent);
      const records = flattenAndNormaliseRecords(json.records || []).map(slimRecordForList);
      return {
        count: records.length,
        records: records,
        fallback: true
      };
    }
  } catch (e) {
    console.error("Error reading local cache dynamically:", e);
  }
  // Fallback to static import if file read fails. Do not rewrite the cache file.
  const json = roadsData as any;
  const records = flattenAndNormaliseRecords(json.records || []).map(slimRecordForList);
  return {
    count: records.length,
    records: records,
    fallback: true
  };
}

function loadLocalFallback() {
  return getLocalCache();
}

function databaseNotConfigured() {
  return NextResponse.json(
    { error: "Survey database is not configured" },
    { status: 503 }
  );
}
const FIREBASE_PROJECT = "road-condition-survey";
const FIREBASE_DB = "road-condition-survey";

/**
 * PostgREST rejects a row with an unknown column. Until add_gps_accuracy.sql has run on a
 * database, retry the write without gps_accuracy_m so syncing keeps working.
 */
async function writeSurveyRow(url: string, init: RequestInit, row: Record<string, unknown>): Promise<Response> {
  const res = await fetch(url, { ...init, body: JSON.stringify(row) });
  if (res.ok || !("gps_accuracy_m" in row)) return res;
  const errText = await res.clone().text().catch(() => "");
  if (!errText.includes("gps_accuracy_m")) return res;
  console.warn("gps_accuracy_m column missing; run backend/migrations/add_gps_accuracy.sql");
  const { gps_accuracy_m: _omitted, ...withoutAccuracy } = row;
  return fetch(url, { ...init, body: JSON.stringify(withoutAccuracy) });
}

// --- Server-side in-memory cache (survives Next.js hot-reload in dev) ---
let _cachedRecords: any[] | null = null;
let _cacheTimestamp = 0;
let _categoryCountsCache: { at: number; data: Record<string, number> } | null = null;
const CACHE_TTL_MS = 15_000; // 15 seconds — keep dashboard fresh during active field sync

function invalidateServerCache() {
  _cachedRecords = null;
  _cacheTimestamp = 0;
  _categoryCountsCache = null;
}

/** Persist merged records to roads-data.json — slim blobs; has_photo flags for gallery. */
function writeLocalCache(records: any[]): void {
  try {
    const cachePath = path.resolve(process.cwd(), "public", "roads-data.json");
    const slim = records.map((r: any) => slimRecordForList(r));
    const payload = { count: slim.length, records: slim, source: "merged" };
    fs.writeFileSync(cachePath, JSON.stringify(payload, null, 0), "utf-8");
    console.log(`Local cache updated: ${slim.length} records written to roads-data.json`);
  } catch (e: any) {
    console.error("Failed to write local cache:", e.message);
  }
}

// Columns available on the road_surveys VIEW
const VIEW_COLUMNS = [
  "survey_id", "asset_category", "road_name", "section_name",
  "surveyor_name", "survey_date", "gps_point", "road_condition", "road_class",
  "segment_length_m", "segment_point_count", "segment_avg_accuracy",
  "segment_start_time", "segment_end_time", "created_at", "source"
].join(",");

// Columns present on EVERY category table (roads + points)
const TABLE_COMMON_COLUMNS = [
  "survey_id", "asset_category", "road_name", "section_name",
  "surveyor_name", "survey_date", "gps_point", "image_sadc_compliant",
  "photo", "photos", "source", "created_at", "raw_data"
].join(",");

/** Dashboard list fetch — omit raw_data/photos (multi-MB); detail panes use ?photoFor=. */
const TABLE_LIST_COLUMNS = [
  "survey_id", "asset_category", "road_name", "section_name",
  "surveyor_name", "survey_date", "gps_point", "image_sadc_compliant",
  "source", "created_at"
].join(",");

/** Fallback when `photos` JSONB column is not migrated yet. */
const TABLE_COMMON_FALLBACK_COLUMNS = [
  "survey_id", "asset_category", "road_name", "section_name",
  "surveyor_name", "survey_date", "gps_point", "image_sadc_compliant",
  "photo", "source", "created_at", "raw_data"
].join(",");

const TABLE_LIST_FALLBACK_COLUMNS = TABLE_LIST_COLUMNS;

// Extra columns only on linear road tables
const ROAD_EXTRA_COLUMNS = [
  "road_condition", "road_class", "segment_length_m", "segment_point_count", "segment_avg_accuracy", "segment_start_time", "segment_end_time"
].join(",");

/** Per-category name/condition columns (no photo/raw_data). */
const CATEGORY_EXTRA: Record<string, string> = {
  sealed: "paved_road_name,paved_road_condition,paved_road_class,paved_road_type,authority_name_002,passability_002,riding_quality_degree_001",
  gravel: "gravel_road_name,gravel_condition,gravel_road_class,authority_name,passability,riding_quality_degree",
  earth: "earth_road_name,earth_road_condition,earth_road_class,earth_authority,earth_road_passability",
  bridge: "bridge,bridge_condition,bridge_type,bridge_crossing",
  footbridge: "footbridge_name,footbridge_condition,footbridge_type",
  rail_crossing: "rail_crossing_name,rail_crossing_condition,rail_crossing_type",
  tollgate: "tollgate_name,tollgate_condition,tollgate_type",
  layby: "layby_condition,layby_surface",
  busstop: "busstop_type,busstop_condition",
  junction: "junction_type,junction_condition,junction_has_filter_lanes,junction_filter_lanes",
  road_rupture: "rupture_kind,rupture_cause,rupture_detour,rupture_condition",
  sign: "sign_type,sign_name,sign_condition",
  shelvet: "shelvets_type,shelvet_condition",
  culvert: "culvet_class,culvet_type,culvet_serviceability",
  piped_causeway: "causeway_name,causeway_condition,causeway_serviceability",
  drift: "drift_name,drift_condition",
  grid: "grid_name,grid_condition",
  catchpit: "catchpit_condition",
  traffic_calming: "traffic_calming_type,traffic_calming_condition",
  traffic_lights: "traffic_lights_location,traffic_lights_condition",
  streetlight: "streetlight_type,streetlight_condition,streetlight_power_source",
};

const ROAD_TABLES = new Set([
  "survey_sealed_roads", "survey_gravel_roads", "survey_earth_roads"
]);

/** Fetch one Supabase table with a timeout, return [] on failure */
async function fetchTable(
  tableName: string,
  columns: string,
  signal: AbortSignal,
  fallbackColumns?: string
): Promise<any[]> {
  const roadExtras = ROAD_TABLES.has(tableName) ? `,${ROAD_EXTRA_COLUMNS}` : "";
  const stableCols = `${TABLE_LIST_COLUMNS}${roadExtras}`.replace(/\s+/g, "");
  const attempts = Array.from(new Set([
    columns.replace(/\s+/g, ""),
    stableCols,
    (fallbackColumns || TABLE_LIST_FALLBACK_COLUMNS).replace(/\s+/g, ""),
    `${TABLE_COMMON_FALLBACK_COLUMNS}${roadExtras}`.replace(/\s+/g, ""),
  ]));

  const headers = restHeaders({ Prefer: "count=none", Range: "0-9999" });

  for (const cleanCols of attempts) {
    try {
      const res = await fetch(
        `${supabaseUrl()}/rest/v1/${tableName}?select=${cleanCols}&order=created_at.desc`,
        { headers, cache: "no-store", signal }
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        console.warn(`fetchTable ${tableName} (${cleanCols.slice(0, 60)}…) failed: ${res.status} ${errText.slice(0, 120)}`);
        continue;
      }
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (e: any) {
      console.warn(`fetchTable ${tableName} error:`, e?.message || e);
    }
  }
  return [];
}


/** Fetch all category tables in parallel - reliable source for point + linear assets. */
async function fetchAllCategoryTables(signal: AbortSignal): Promise<any[]> {
  const entries = Object.entries(categoryToTable);
  const results = await Promise.all(
    entries.map(async ([cat, table]) => {
      const roadExtras = ROAD_TABLES.has(table) ? `,${ROAD_EXTRA_COLUMNS}` : "";
      const categoryExtra = CATEGORY_EXTRA[cat] ? `,${CATEGORY_EXTRA[cat]}` : "";
      // Slim list columns — no raw_data/photos (UI lazy-loads images via ?photoFor=).
      // gps_accuracy_m stays out of TABLE_LIST_COLUMNS so the fallback works before the migration.
      const cols = `${TABLE_LIST_COLUMNS},gps_accuracy_m${roadExtras}${categoryExtra}`;
      const rows = await fetchTable(table, cols, signal, TABLE_LIST_FALLBACK_COLUMNS);
      console.log(`  ${table}: ${rows.length} rows`);
      return rows.map((row) => rowToRecord(row, row.asset_category || cat));
    })
  );
  const allRecords = results.flat();
  return allRecords;
}

const CONDITION_COLUMN_BY_CATEGORY: Record<string, string> = {
  sealed: "paved_road_condition",
  gravel: "gravel_condition",
  earth: "earth_road_condition",
  bridge: "bridge_condition",
  footbridge: "footbridge_condition",
  rail_crossing: "rail_crossing_condition",
  tollgate: "tollgate_condition",
  layby: "layby_condition",
  busstop: "busstop_condition",
  junction: "junction_condition",
  road_rupture: "rupture_condition",
  sign: "sign_condition",
  shelvet: "shelvet_condition",
  culvert: "culvet_serviceability",
  piped_causeway: "causeway_condition",
  drift: "drift_condition",
  grid: "grid_condition",
  catchpit: "catchpit_condition",
  traffic_calming: "traffic_calming_condition",
  traffic_lights: "traffic_lights_condition",
  streetlight: "streetlight_condition",
};

const CONDITION_FILTER_VALUES: Record<string, string[]> = {
  good: ["good", "excellent", "working", "active", "operational", "undamaged"],
  fair: ["fair", "partially_blocked"],
  poor: ["poor", "bad", "damaged", "blocked", "failed", "inactive"],
  mixed: ["mixed"],
  under_construction: ["under_construction", "under construction", "rehabilitation"],
};

const NAME_COLUMN_BY_CATEGORY: Record<string, string> = {
  sealed: "paved_road_name",
  gravel: "gravel_road_name",
  earth: "earth_road_name",
  bridge: "bridge",
  footbridge: "footbridge_name",
  rail_crossing: "rail_crossing_name",
  tollgate: "tollgate_name",
  busstop: "busstop_type",
  junction: "junction_type",
  road_rupture: "rupture_kind",
  sign: "sign_name",
  shelvet: "shelvets_type",
  piped_causeway: "causeway_name",
  drift: "drift_name",
  grid: "grid_name",
  traffic_calming: "traffic_calming_type",
  traffic_lights: "traffic_lights_location",
  streetlight: "streetlight_type",
};

const COUNTS_TTL_MS = 30_000;

function escapePostgrestFilter(value: string): string {
  return value.replace(/[%(),]/g, "").trim();
}

function restHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return supabaseRestHeaders(extra);
}

function conditionOrExpr(category: string, condition: string): string {
  const col = CONDITION_COLUMN_BY_CATEGORY[category];
  const values = CONDITION_FILTER_VALUES[condition];
  if (!col || !values?.length) return "";
  return `or(${values.map((v) => `${col}.ilike.${escapePostgrestFilter(v)}`).join(",")})`;
}

function searchOrExpr(category: string, search: string): string {
  const q = escapePostgrestFilter(search);
  if (!q) return "";
  const parts = [
    `road_name.ilike.*${q}*`,
    `section_name.ilike.*${q}*`,
    `surveyor_name.ilike.*${q}*`,
  ];
  const nameCol = NAME_COLUMN_BY_CATEGORY[category];
  if (nameCol && nameCol !== "road_name") parts.push(`${nameCol}.ilike.*${q}*`);
  return `or(${parts.join(",")})`;
}

function buildCategoryFilters(opts: {
  category: string;
  search?: string;
  road?: string;
  condition?: string;
  surveyor?: string;
  sadc?: string;
}): string[] {
  const { category, search, road, condition, surveyor, sadc } = opts;
  const filters: string[] = [];

  if (road && road !== "all") {
    const compact = escapePostgrestFilter(road);
    if (/^A[1-5]$/i.test(compact)) {
      filters.push(`road_name=ilike.*${compact}*`);
    } else {
      filters.push(`road_name=eq.${encodeURIComponent(road)}`);
    }
  }
  if (surveyor && surveyor !== "all") {
    filters.push(`surveyor_name=eq.${encodeURIComponent(surveyor)}`);
  }
  if (sadc && sadc !== "all") {
    filters.push(`image_sadc_compliant=ilike.${escapePostgrestFilter(sadc)}`);
  }

  const ors: string[] = [];
  const searchOr = searchOrExpr(category, search || "");
  const conditionOr = condition && condition !== "all" ? conditionOrExpr(category, condition) : "";
  if (searchOr) ors.push(searchOr);
  if (conditionOr) ors.push(conditionOr);
  if (ors.length === 1) filters.push(ors[0].replace(/^or/, "or="));
  else if (ors.length > 1) filters.push(`and=(${ors.join(",")})`);

  return filters;
}

function listSelectCols(category: string): string {
  const table = categoryToTable[category];
  const roadExtras = table && ROAD_TABLES.has(table) ? `,${ROAD_EXTRA_COLUMNS}` : "";
  const categoryExtra = CATEGORY_EXTRA[category] ? `,${CATEGORY_EXTRA[category]}` : "";
  return `${TABLE_LIST_COLUMNS}${roadExtras}${categoryExtra}`.replace(/\s+/g, "");
}

function resolveOrder(category: string, sort?: string, dir?: string): string {
  const direction = dir === "asc" ? "asc" : "desc";
  const col =
    sort === "asset_name" ? (NAME_COLUMN_BY_CATEGORY[category] || "road_name")
    : sort === "condition" ? (CONDITION_COLUMN_BY_CATEGORY[category] || "created_at")
    : sort === "gps" ? "gps_point"
    : sort === "road_name" ? "road_name"
    : sort === "section_name" ? "section_name"
    : sort === "surveyor_name" ? "surveyor_name"
    : sort === "survey_date" ? "survey_date"
    : "created_at";
  return `order=${col}.${direction}`;
}

function countsFromCachedRecords(): Record<string, number> | null {
  if (!_cachedRecords || _cachedRecords.length === 0) return null;
  const data: Record<string, number> = {};
  for (const r of _cachedRecords) {
    const key = getCategoryKey(r) || r.asset_category || "unknown";
    data[key] = (data[key] || 0) + 1;
  }
  _categoryCountsCache = { at: Date.now(), data };
  return data;
}

function recordMatchesBrowse(r: any, opts: {
  category: string;
  search?: string;
  road?: string;
  condition?: string;
  surveyor?: string;
  sadc?: string;
  province?: string;
  district?: string;
}): boolean {
  const cat = getCategoryKey(r) || r.asset_category;
  if (cat !== opts.category) return false;

  if (opts.road && opts.road !== "all") {
    const roadName = String(r.road_name || "");
    if (/^A[1-5]$/i.test(opts.road)) {
      if (!roadName.toUpperCase().includes(opts.road.toUpperCase())) return false;
    } else if (roadName !== opts.road) {
      return false;
    }
  }

  if (opts.surveyor && opts.surveyor !== "all" && r.surveyor_name !== opts.surveyor) return false;

  if (opts.sadc && opts.sadc !== "all") {
    if (getSadcValue(r) !== opts.sadc) return false;
  }

  if (opts.province && opts.province !== "all" && r.province !== opts.province) return false;
  if (opts.district && opts.district !== "all" && r.district !== opts.district) return false;

  if (opts.condition && opts.condition !== "all" && getRecordStatus(r) !== opts.condition) return false;

  const q = (opts.search || "").trim().toLowerCase();
  if (q) {
    const blob = [
      r.road_name,
      r.section_name,
      r.surveyor_name,
      r.asset_name,
      getAssetName(r),
      r.province,
      r.district,
    ].join(" ").toLowerCase();
    if (!blob.includes(q)) return false;
  }

  return true;
}

function browseSortValue(r: any, sort?: string): string {
  if (sort === "asset_name") return String(getAssetName(r) || "");
  if (sort === "condition") return String(getRecordStatus(r) || "");
  if (sort === "gps") return String(r.gps || r.gps_point || "");
  if (sort === "province") return String(r.province || "");
  if (sort === "district") return String(r.district || "");
  if (sort === "road_name") return String(r.road_name || "");
  if (sort === "section_name") return String(r.section_name || "");
  if (sort === "surveyor_name") return String(r.surveyor_name || "");
  return String(r.survey_date || r.created_at || "");
}

function browseFromCache(opts: {
  category: string;
  page: number;
  pageSize: number;
  search?: string;
  road?: string;
  condition?: string;
  surveyor?: string;
  sadc?: string;
  province?: string;
  district?: string;
  sort?: string;
  dir?: string;
}): {
  records: any[];
  total: number;
  categories: Record<string, number>;
  roads: string[];
  surveyors: string[];
  stats: { total: number; good: number; fair: number; poor: number };
} {
  const all = _cachedRecords || [];
  const categories: Record<string, number> = {};
  const stats = { total: 0, good: 0, fair: 0, poor: 0 };
  const roadSet = new Set<string>();
  const surveyorSet = new Set<string>();
  const matched: any[] = [];

  for (const r of all) {
    const cat = getCategoryKey(r) || r.asset_category || "unknown";
    categories[cat] = (categories[cat] || 0) + 1;
    if (cat !== opts.category) continue;
    if (r.road_name) roadSet.add(String(r.road_name));
    if (r.surveyor_name) surveyorSet.add(String(r.surveyor_name));
    stats.total += 1;
    const status = getRecordStatus(r);
    if (status === "good") stats.good += 1;
    else if (status === "fair") stats.fair += 1;
    else if (status === "poor") stats.poor += 1;
    if (recordMatchesBrowse(r, opts)) matched.push(r);
  }

  const dirAsc = opts.dir === "asc";
  matched.sort((a, b) => {
    const cmp = browseSortValue(a, opts.sort).localeCompare(browseSortValue(b, opts.sort));
    return dirAsc ? cmp : -cmp;
  });

  const from = Math.max(0, opts.page) * opts.pageSize;
  _categoryCountsCache = { at: Date.now(), data: categories };
  return {
    records: matched.slice(from, from + opts.pageSize),
    total: matched.length,
    categories,
    roads: Array.from(roadSet).sort((a, b) => a.localeCompare(b)),
    surveyors: Array.from(surveyorSet).sort((a, b) => a.localeCompare(b)),
    stats,
  };
}

async function fetchCategoryCounts(signal: AbortSignal): Promise<Record<string, number>> {
  const fromRecords = countsFromCachedRecords();
  if (fromRecords) return fromRecords;
  if (_categoryCountsCache && Date.now() - _categoryCountsCache.at < COUNTS_TTL_MS) {
    return _categoryCountsCache.data;
  }
  const headers = restHeaders({ Prefer: "count=exact", Range: "0-0" });
  const entries = Object.entries(categoryToTable);
  const data: Record<string, number> = {};
  for (let i = 0; i < entries.length; i += 5) {
    const chunk = entries.slice(i, i + 5);
    const results = await Promise.all(
      chunk.map(async ([cat, table]) => {
        try {
          const res = await fetch(
            `${supabaseUrl()}/rest/v1/${table}?select=survey_id`,
            { headers, cache: "no-store", signal }
          );
          const total = Number((res.headers.get("content-range") || "").split("/")[1] || 0);
          return [cat, Number.isFinite(total) ? total : 0] as const;
        } catch {
          return [cat, 0] as const;
        }
      })
    );
    for (const [cat, count] of results) data[cat] = count;
  }
  _categoryCountsCache = { at: Date.now(), data };
  return data;
}

async function fetchDistinctColumn(category: string, column: string, signal: AbortSignal): Promise<string[]> {
  const table = categoryToTable[category];
  if (!table) return [];
  try {
    const res = await fetch(
      `${supabaseUrl()}/rest/v1/${table}?select=${column}&${column}=not.is.null&order=${column}.asc`,
      { headers: restHeaders({ Prefer: "count=none", Range: "0-4999" }), cache: "no-store", signal }
    );
    if (!res.ok) return [];
    const rows: any[] = await res.json();
    return Array.from(new Set(rows.map((r) => r[column]).filter(Boolean))).sort();
  } catch {
    return [];
  }
}

async function countTable(table: string, extraQuery: string, signal: AbortSignal): Promise<number> {
  const qs = extraQuery ? `select=survey_id&${extraQuery}` : "select=survey_id";
  try {
    const res = await fetch(`${supabaseUrl()}/rest/v1/${table}?${qs}`, {
      headers: restHeaders({ Prefer: "count=exact", Range: "0-0" }),
      cache: "no-store",
      signal,
    });
    const total = Number((res.headers.get("content-range") || "").split("/")[1] || 0);
    return Number.isFinite(total) ? total : 0;
  } catch {
    return 0;
  }
}

async function fetchCategoryStats(category: string, signal: AbortSignal): Promise<{ total: number; good: number; fair: number; poor: number }> {
  if (_cachedRecords && _cachedRecords.length > 0) {
    let total = 0;
    let good = 0;
    let fair = 0;
    let poor = 0;
    for (const r of _cachedRecords) {
      if ((getCategoryKey(r) || r.asset_category) !== category) continue;
      total += 1;
      const s = getRecordStatus(r);
      if (s === "good") good += 1;
      else if (s === "fair") fair += 1;
      else if (s === "poor") poor += 1;
    }
    return { total, good, fair, poor };
  }

  const table = categoryToTable[category];
  if (!table) return { total: 0, good: 0, fair: 0, poor: 0 };
  const col = CONDITION_COLUMN_BY_CATEGORY[category];
  if (!col) {
    const total = await countTable(table, "", signal);
    return { total, good: 0, fair: 0, poor: 0 };
  }
  try {
    const res = await fetch(
      `${supabaseUrl()}/rest/v1/${table}?select=${col}`,
      { headers: restHeaders({ Prefer: "count=exact", Range: "0-4999" }), cache: "no-store", signal }
    );
    if (!res.ok) return { total: 0, good: 0, fair: 0, poor: 0 };
    const rows: any[] = await res.json();
    const total = Number((res.headers.get("content-range") || "").split("/")[1] || rows.length);
    let good = 0;
    let fair = 0;
    let poor = 0;
    const goodList = CONDITION_FILTER_VALUES.good;
    const fairList = CONDITION_FILTER_VALUES.fair;
    const poorList = CONDITION_FILTER_VALUES.poor;
    const goodVals = new Set(goodList);
    const fairVals = new Set(fairList);
    const poorVals = new Set(poorList);
    for (const row of rows) {
      const raw = String(row[col] ?? "").toLowerCase().trim();
      if (goodVals.has(raw) || goodList.some((v) => raw.includes(v))) good += 1;
      else if (fairVals.has(raw) || fairList.some((v) => raw.includes(v))) fair += 1;
      else if (poorVals.has(raw) || poorList.some((v) => raw.includes(v))) poor += 1;
    }
    return { total: Number.isFinite(total) ? total : rows.length, good, fair, poor };
  } catch {
    return { total: 0, good: 0, fair: 0, poor: 0 };
  }
}

function mapCategoryRows(category: string, rows: any[]): any[] {
  return rows.map((row) => slimRecordForList(rowToRecord(row, row.asset_category || category)));
}

async function fetchCategoryPage(opts: {
  category: string;
  page: number;
  pageSize: number;
  search?: string;
  road?: string;
  condition?: string;
  surveyor?: string;
  sadc?: string;
  province?: string;
  district?: string;
  sort?: string;
  dir?: string;
  signal: AbortSignal;
}): Promise<{ records: any[]; total: number }> {
  const { category, page, pageSize, search, road, condition, surveyor, sadc, province, district, sort, dir, signal } = opts;
  const table = categoryToTable[category];
  if (!table) return { records: [], total: 0 };

  const filters = buildCategoryFilters({ category, search, road, condition, surveyor, sadc });
  const cols = listSelectCols(category);
  const order = resolveOrder(category, sort, dir);
  const locationFilter = (province && province !== "all") || (district && district !== "all");
  const derivedSort = sort === "province" || sort === "district";
  const queryBase = [`select=${cols}`, order, ...filters].join("&");

  if (locationFilter || derivedSort) {
    try {
      const res = await fetch(`${supabaseUrl()}/rest/v1/${table}?${queryBase}`, {
        headers: restHeaders({ Prefer: "count=none", Range: "0-4999" }),
        cache: "no-store",
        signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        console.warn(`fetchCategoryPage ${table} failed: ${res.status} ${errText.slice(0, 200)}`);
        return { records: [], total: 0 };
      }
      let records = mapCategoryRows(category, await res.json());
      if (province && province !== "all") records = records.filter((r) => r.province === province);
      if (district && district !== "all") records = records.filter((r) => r.district === district);
      if (derivedSort) {
        const key = sort === "district" ? "district" : "province";
        records.sort((a, b) => {
          const cmp = String(a[key] ?? "").localeCompare(String(b[key] ?? ""));
          return dir === "asc" ? cmp : -cmp;
        });
      }
      const from = Math.max(0, page) * pageSize;
      return { records: records.slice(from, from + pageSize), total: records.length };
    } catch (e: any) {
      console.warn(`fetchCategoryPage ${table} error:`, e?.message || e);
      return { records: [], total: 0 };
    }
  }

  const from = Math.max(0, page) * pageSize;
  const to = from + pageSize - 1;
  try {
    const res = await fetch(`${supabaseUrl()}/rest/v1/${table}?${queryBase}`, {
      headers: restHeaders({ Prefer: "count=exact", Range: `${from}-${to}` }),
      cache: "no-store",
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn(`fetchCategoryPage ${table} failed: ${res.status} ${errText.slice(0, 200)}`);
      return { records: [], total: 0 };
    }
    const rows: any[] = await res.json();
    const total = Number((res.headers.get("content-range") || "").split("/")[1] || rows.length);
    const records = mapCategoryRows(category, rows);
    return { records, total: Number.isFinite(total) ? total : records.length };
  } catch (e: any) {
    console.warn(`fetchCategoryPage ${table} error:`, e?.message || e);
    return { records: [], total: 0 };
  }
}

/** Normalise a row from any individual category table into a dashboard record */
function rowToRecord(row: any, cat: string): any {
  const raw = row.raw_data && typeof row.raw_data === "object" ? row.raw_data : null;

  const record: any = {
    id:             row.survey_id,
    _id:            row.survey_id,
    asset_category: cat,
    road_name:      row.road_name,
    section_name:   row.section_name,
    surveyor_name:  row.surveyor_name,
    survey_date:    row.survey_date,
    gps:            row.gps_point,
    image_sadc_compliant: row.image_sadc_compliant || raw?.image_SADC_compliant || raw?.image_sadc_compliant || undefined,
    image_SADC_compliant: row.image_sadc_compliant || raw?.image_SADC_compliant || raw?.image_sadc_compliant || undefined,
    raw_data:       raw || undefined,
    road_segment_geojson:        row.segment_geojson,
    road_segment_length_m:       row.segment_length_m,
    road_segment_point_count:    row.segment_point_count,
    road_segment_avg_accuracy_m: row.segment_avg_accuracy,
    gps_accuracy_m:
      row.gps_accuracy_m ??
      (row.segment_avg_accuracy > 0 ? row.segment_avg_accuracy : null) ??
      accuracyFromGpsText(row.gps_point),
    road_segment_start_time:     row.segment_start_time,
    road_segment_end_time:       row.segment_end_time,
    source: row.source || raw?.source,
  };

  // Merge typed table columns (condition, names, etc.) before raw_data
  const ROW_SKIP = new Set([
    "survey_id", "raw_data", "geom_point", "geom_segment", "created_at",
    "segment_geojson", "gps_point",
  ]);
  for (const [key, val] of Object.entries(row)) {
    if (ROW_SKIP.has(key)) continue;
    if (val === null || val === undefined || val === "") continue;
    if (typeof val === "string" && val.startsWith("data:image")) continue;
    if (record[key] === undefined || record[key] === null || record[key] === "") {
      record[key] = val;
    }
  }

  const allPhotos = normalizePhotos({ ...record, photo: row.photo, photos: row.photos, raw_data: raw || row.raw_data });
  record.photo = allPhotos[0] || null;
  record.photos = allPhotos;
  record._allPhotos = allPhotos;
  record.has_photo = allPhotos.length > 0;
  record.photo_count = allPhotos.length;

  // Merge useful detail fields from raw_data so names/inspector see mobile values
  if (raw) {
    const skip = new Set([
      "photo", "photos", "raw_data", "id", "_id", "gps",
      "road_segment_points", "road_segment_geojson",
      // Per-segment lines and attributes stay in raw_data; the list must stay slim.
      "road_segment_surveys", "road_segment_surveys_2",
    ]);
    for (const [key, val] of Object.entries(raw)) {
      if (skip.has(key)) continue;
      if (val === undefined || val === null) continue;
      if (record[key] !== undefined && record[key] !== null && record[key] !== "") continue;
      if (typeof val === "string" && val.startsWith("data:image")) continue;
      record[key] = val;
    }
  }

  const cond =
    row.road_condition ||
    row.bridge_condition ||
    row.gravel_condition ||
    row.earth_road_condition ||
    row.footbridge_condition ||
    row.rail_crossing_condition ||
    row.tollgate_condition ||
    row.layby_condition ||
    row.busstop_condition ||
    row.junction_condition ||
    row.rupture_condition ||
    row.sign_condition ||
    row.shelvet_condition ||
    row.culvet_serviceability ||
    row.causeway_condition ||
    row.drift_condition ||
    row.grid_condition ||
    row.catchpit_condition ||
    row.traffic_calming_condition ||
    row.traffic_lights_condition ||
    row.streetlight_condition ||
    "good";

  if (cat === "sealed")             { record.paved_road_condition = record.paved_road_condition || cond; record.paved_road_class  = record.paved_road_class || row.road_class; }
  else if (cat === "gravel")        { record.gravel_condition     = record.gravel_condition || cond; record.gravel_road_class = record.gravel_road_class || row.road_class; }
  else if (cat === "earth")         { record.earth_road_condition = record.earth_road_condition || cond; }
  else if (cat === "bridge")        { record.bridge_condition     = record.bridge_condition || cond; }
  else if (cat === "footbridge")    { record.footbridge_condition = record.footbridge_condition || cond; }
  else if (cat === "rail_crossing") { record.rail_crossing_condition = record.rail_crossing_condition || cond; }
  else if (cat === "tollgate")      { record.tollgate_condition   = record.tollgate_condition || cond; }
  else if (cat === "layby")         { record.layby_condition      = record.layby_condition || cond; }
  else if (cat === "busstop")       { record.busstop_condition = record.busstop_condition || cond; record.bus_stop_condition = record.bus_stop_condition || cond; record.bus_stop_present = true; }
  else if (cat === "junction")      { record.junction_condition   = record.junction_condition || cond; }
  else if (cat === "road_rupture")  { record.rupture_condition = record.rupture_condition || cond; record.rupture_kind = record.rupture_kind || (cond === "under_construction" ? "under_construction" : "rupture"); }
  else if (cat === "sign")          { record.sign_condition       = record.sign_condition || cond; }
  else if (cat === "shelvet")       { record.shelvet_condition    = record.shelvet_condition || cond; }
  else if (cat === "culvert")       { record.culvet_serviceability = record.culvet_serviceability || cond; }
  else if (cat === "piped_causeway"){ record.causeway_condition   = record.causeway_condition || cond; }
  else if (cat === "drift")         { record.drift_condition      = record.drift_condition || cond; }
  else if (cat === "grid")          { record.grid_condition       = record.grid_condition || cond; }
  else if (cat === "catchpit")      { record.catchpit_condition   = record.catchpit_condition || cond; }
  else if (cat === "traffic_calming") { record.traffic_calming_condition = record.traffic_calming_condition || cond; }
  else if (cat === "traffic_lights"){ record.traffic_lights_condition = record.traffic_lights_condition || cond; }
  else if (cat === "streetlight")   { record.streetlight_condition   = record.streetlight_condition || cond; }
  return normaliseRecord(record);
}

/** Turn storage paths into short-lived view URLs. data: photos stay as they are. */
async function presentPhotos(photos: string[]): Promise<string[]> {
  if (!photos.some((item) => isStoragePhotoPath(item))) return photos;
  if (!photoStorageConfigured()) {
    console.warn("Photo storage is not configured; storage paths were left out of the photo response");
    return photos.filter((item) => !isStoragePhotoPath(item));
  }
  try {
    const signed = await createSignedViewUrls(photos);
    return signed.filter((item) => item.startsWith("data:") || /^https?:\/\//i.test(item));
  } catch (err) {
    console.error("Photo view links failed:", err instanceof Error ? err.message : "storage error");
    return photos.filter((item) => !isStoragePhotoPath(item));
  }
}

/** Fetch all photos for a survey from category tables (authoritative source). */
async function fetchPhotosForSurveyId(surveyId: string): Promise<{ photo: string | null; photos: string[] }> {
  const headers = restHeaders();
  const tables = Array.from(new Set(Object.values(categoryToTable)));
  for (const table of tables) {
    try {
      const res = await fetch(
        `${supabaseUrl()}/rest/v1/${table}?survey_id=eq.${encodeURIComponent(surveyId)}&select=photo,photos,raw_data&limit=1`,
        { headers, cache: "no-store" }
      );
      if (!res.ok) continue;
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) continue;
      const photos = await presentPhotos(normalizePhotos(rows[0]));
      if (photos.length > 0) {
        return { photo: photos[0], photos };
      }
    } catch {
      /* try next table */
    }
  }
  // Fallback: unified view
  try {
    const res = await fetch(
      `${supabaseUrl()}/rest/v1/road_surveys?survey_id=eq.${encodeURIComponent(surveyId)}&select=photo,photos,raw_data&limit=1`,
      { headers, cache: "no-store" }
    );
    if (res.ok) {
      const rows = await res.json();
      if (rows.length > 0) {
        const photos = await presentPhotos(normalizePhotos(rows[0]));
        if (photos.length > 0) {
          return { photo: photos[0], photos };
        }
      }
    }
  } catch {
    /* ignore */
  }
  return { photo: null, photos: [] };
}

/** Backfill photos for records where list fetch omitted JSONB photo arrays. */
async function hydrateMissingPhotos(records: any[]): Promise<void> {
  const need = records.filter((r) => normalizePhotos(r).length === 0);
  if (need.length === 0) return;

  const cap = Math.min(need.length, 500);
  console.log(`Hydrating photos for ${cap}/${need.length} records without images…`);

  const batchSize = 25;
  for (let i = 0; i < cap; i += batchSize) {
    const batch = need.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (r) => {
        const id = String(r.id || r._id || r.survey_id || "").trim();
        if (!id) return;
        const { photos } = await fetchPhotosForSurveyId(id);
        if (photos.length > 0) {
          r.photos = photos;
          r.photo = photos[0];
          r._allPhotos = photos;
          r.has_photo = true;
          r.photo_count = photos.length;
        }
      })
    );
  }
}

export async function GET(req: Request) {
  if (OFFLINE_MODE || !databaseConfigured()) {
    return NextResponse.json(loadLocalFallback());
  }

  const url = new URL(req.url);
  const photoFor = url.searchParams.get("photoFor");
  if (photoFor) {
    const result = await fetchPhotosForSurveyId(photoFor);
    return NextResponse.json(result);
  }

  // Paginated survey list: ?page=0&pageSize=24&category=sealed
  const pageParam = url.searchParams.get("page");
  const countsOnly = url.searchParams.get("counts") === "1";
  if (pageParam !== null || countsOnly) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);
    try {
      if (countsOnly) {
        const categories = await fetchCategoryCounts(controller.signal);
        return NextResponse.json({ categories, source: "server" });
      }

      const category = url.searchParams.get("category") || "sealed";
      const page = Math.max(0, Number(pageParam) || 0);
      const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize")) || 24));
      const search = url.searchParams.get("search") || "";
      const road = url.searchParams.get("road") || "all";
      const condition = url.searchParams.get("condition") || "all";
      const surveyor = url.searchParams.get("surveyor") || "all";
      const sadc = url.searchParams.get("sadc") || "all";
      const province = url.searchParams.get("province") || "all";
      const district = url.searchParams.get("district") || "all";
      const sort = url.searchParams.get("sort") || "created_at";
      const dir = url.searchParams.get("dir") || "desc";
      const includeMeta = url.searchParams.get("meta") !== "0";
      const browseOpts = {
        category,
        page,
        pageSize,
        search,
        road,
        condition,
        surveyor,
        sadc,
        province,
        district,
        sort,
        dir,
      };

      if (_cachedRecords && _cachedRecords.length > 0) {
        const cached = browseFromCache(browseOpts);
        return NextResponse.json({
          records: cached.records,
          count: cached.records.length,
          total: cached.total,
          page,
          pageSize,
          category,
          categories: includeMeta ? cached.categories : {},
          roads: includeMeta ? cached.roads : [],
          surveyors: includeMeta ? cached.surveyors : [],
          stats: includeMeta ? cached.stats : { total: cached.total, good: 0, fair: 0, poor: 0 },
          source: "server",
          paginated: true,
          cached: true,
        });
      }

      const pageResult = await fetchCategoryPage({ ...browseOpts, signal: controller.signal });
      const [roads, surveyors, stats] = includeMeta
        ? await Promise.all([
            fetchDistinctColumn(category, "road_name", controller.signal),
            fetchDistinctColumn(category, "surveyor_name", controller.signal),
            fetchCategoryStats(category, controller.signal),
          ])
        : [undefined, undefined, undefined];

      return NextResponse.json({
        records: pageResult.records,
        count: pageResult.records.length,
        total: pageResult.total,
        page,
        pageSize,
        category,
        categories: includeMeta ? { [category]: pageResult.total } : {},
        roads: roads || [],
        surveyors: surveyors || [],
        stats: stats || { total: pageResult.total, good: 0, fair: 0, poor: 0 },
        source: "server",
        paginated: true,
      });
    } catch (err: any) {
      console.error("Paginated roads fetch failed:", err?.message || err);
      return NextResponse.json({ error: "Paginated fetch failed", records: [], total: 0 }, { status: 502 });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  const forceRefresh = url.searchParams.get("refresh") === "1";
  const fallbackOnly = url.searchParams.get("fallback") === "1";

  // ?fallback=1 ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â return local JSON cache immediately, no Supabase round-trip
  if (fallbackOnly) {
    return NextResponse.json(loadLocalFallback());
  }

  // Serve from server cache if still fresh
  if (!forceRefresh && _cachedRecords && (Date.now() - _cacheTimestamp) < CACHE_TTL_MS) {
    console.log(`Serving ${_cachedRecords.length} records from server cache (${Math.round((Date.now() - _cacheTimestamp) / 1000)}s old)`);
    return NextResponse.json({ count: _cachedRecords.length, records: _cachedRecords, source: "server", cached: true });
  }

  try {
    console.log("Fetching surveys from all Supabase category tables...");
    const t0 = Date.now();

    // 60s ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â raw_data payloads can be large
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60_000);

    // Primary: fetch every category table (bridges, culverts, signs, roads, ...)
    let serverRecords = await fetchAllCategoryTables(controller.signal);
    // Photos lazy-loaded per asset via ?photoFor= — bulk hydrate was timing out the dashboard.

    // Road lines are drawn by GeoServer WMS, not shipped as GeoJSON.

    // Fallback: union view if table fetches returned nothing
    if (serverRecords.length === 0) {
      console.warn("Category tables empty/failed ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â trying road_surveys viewÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦");
      const res = await fetch(
        `${supabaseUrl()}/rest/v1/road_surveys?select=${VIEW_COLUMNS}&order=created_at.desc`,
        {
          headers: restHeaders(),
          cache: "no-store",
          signal: controller.signal
        }
      );
      if (res.ok) {
        const db_records: any[] = await res.json();
        serverRecords = db_records.map((row: any) =>
          rowToRecord(row, row.asset_category || inferAssetCategory(row) || "unknown")
        );
      } else {
        const errText = await res.text();
        console.error("road_surveys view fetch error:", res.status, errText.slice(0, 300));
      }
    }

    clearTimeout(timeoutId);

    if (serverRecords.length > 0) {
      const liveCount = serverRecords.length;

      // Merge: server records win, then add any local-only records not yet on server
      const seenIds = new Set<string>();
      const merged: any[] = [];

      for (const r of serverRecords) {
        const id = String(r.id || r._id || "");
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          merged.push(r);
        } else if (!id) {
          merged.push(r);
        }
      }

      const localFallback = loadLocalFallback();
      for (const r of (localFallback.records || [])) {
        const id = String(r.id || r._id || "");
        if (!id || !seenIds.has(id)) {
          if (id) seenIds.add(id);
          // Ensure category on legacy local rows
          if (!r.asset_category) r.asset_category = inferAssetCategory(r);
          merged.push(normaliseRecord(r));
        }
      }

      merged.sort((a, b) => {
        const da = a.survey_date || a.created_at || "";
        const db_ = b.survey_date || b.created_at || "";
        return db_.localeCompare(da);
      });

      const byCat: Record<string, number> = {};
      for (const r of merged) {
        const c = r.asset_category || "unknown";
        byCat[c] = (byCat[c] || 0) + 1;
      }
      console.log(
        `Merged ${merged.length} records (${liveCount} live) in ${Date.now() - t0}ms`,
        byCat
      );

      _cachedRecords = merged.map(slimRecordForList);
      _cacheTimestamp = Date.now();
      _categoryCountsCache = { at: Date.now(), data: byCat };
      writeLocalCache(merged);

      return NextResponse.json({
        count: _cachedRecords.length,
        records: _cachedRecords,
        source: "server",
        categories: byCat,
      });
    }

    console.error("No records returned from Supabase tables or view");

  } catch (err: any) {
    if (err.name === "AbortError") {
      console.error("Server data fetch timed out");
    } else {
      console.error("Server data fetch failed:", err.message);
    }
  }

  // Stale server cache is better than nothing
  if (_cachedRecords) {
    console.warn("Serving stale server cache due to server unavailability");
    return NextResponse.json({ count: _cachedRecords.length, records: _cachedRecords, source: "server", cached: true, stale: true });
  }

  return NextResponse.json(loadLocalFallback());
}



/**
 * Turn a failed PostgREST write into a status the caller can act on. A 401 or 403 from the
 * database is a server key or grant problem, not the user's session, so it must not reach
 * the phone as 401 (the collector signs out on 401).
 */
function databaseWriteFailed(status: number, errText: string) {
  let detail = errText;
  try {
    const parsed = JSON.parse(errText);
    detail = [parsed.message, parsed.details, parsed.hint].filter(Boolean).join(" ") || errText;
  } catch {}
  const rejectedRecord = status >= 400 && status < 500 && status !== 401 && status !== 403;
  return NextResponse.json(
    {
      success: false,
      error: rejectedRecord
        ? "The survey database rejected this survey."
        : "The survey database is not accepting writes right now. Try again later.",
      detail: detail.slice(0, 500),
    },
    { status: rejectedRecord ? 400 : 502 }
  );
}

export async function POST(req: Request) {
  let body: any = null;
  let invalidJson = false;
  try {
    body = await req.json();
  } catch {
    invalidJson = true;
  }

  const rejected = rejectWriter(req, false, body?.record?.user_id);
  if (rejected) return rejected;

  if (invalidJson) {
    return NextResponse.json({ success: false, error: "Request body is not valid JSON" }, { status: 400 });
  }
  if (!body || !body.record || typeof body.record !== "object") {
    return NextResponse.json({ success: false, error: "Missing record data" }, { status: 400 });
  }

  const sentCategory = body.record.asset_category;
  if (sentCategory && !Object.prototype.hasOwnProperty.call(categoryToTable, sentCategory)) {
    return NextResponse.json(
      { success: false, error: `Unknown survey category "${sentCategory}". Update the app and try again.` },
      { status: 400 }
    );
  }

  const record = normaliseRecord(body.record);
  // The phone always sends its own id, so retries upsert the same row. The dashboard form does not.
  if (!record.id && !record._id) record.id = crypto.randomUUID();

  if (OFFLINE_MODE === false) {
    if (!databaseConfigured()) return databaseNotConfigured();
    const surveyKey = String(record.id || record._id || "").trim();
    if (surveyKey) {
      let storedBy: unknown;
      try {
        storedBy = await recordedByForSurvey(surveyKey);
      } catch {
        return NextResponse.json(
          { success: false, error: "Could not check who recorded this survey." },
          { status: 502 }
        );
      }
      // A survey with no recorded collector is a dashboard entry: only dashboard users may overwrite it.
      const ownedBySomeoneElse = storedBy === null ? rejectWriter(req, true) : rejectWriter(req, false, storedBy);
      if (ownedBySomeoneElse) return ownedBySomeoneElse;
    }
    const category = record.asset_category || "sealed";
    const tableName = categoryToTable[category] || "survey_sealed_roads";

    const toFirestoreDocument = (obj: any) => {
      const fields: any = {};
      for (const [key, val] of Object.entries(obj)) {
        if (val === null || val === undefined) continue;
        if (typeof val === "string") {
          fields[key] = { stringValue: val };
        } else if (typeof val === "number") {
          if (Number.isInteger(val)) {
            fields[key] = { integerValue: val.toString() };
          } else {
            fields[key] = { doubleValue: val };
          }
        } else if (typeof val === "boolean") {
          fields[key] = { booleanValue: val };
        } else if (Array.isArray(val)) {
          fields[key] = {
            arrayValue: {
              values: val.map(item => {
                if (typeof item === "object") {
                  return { stringValue: JSON.stringify(item) };
                }
                return { stringValue: String(item) };
              })
            }
          };
        } else if (typeof val === "object") {
          fields[key] = { stringValue: JSON.stringify(val) };
        }
      }
      return { fields };
    };

    try {
      const supabaseRow = mapDraftToSupabaseTable(record, tableName);

      // 1. Supabase write
      const supabaseRes = await writeSurveyRow(
        `${supabaseUrl()}/rest/v1/${tableName}`,
        { method: "POST", headers: supabaseWriteHeaders() },
        supabaseRow
      );

      if (!supabaseRes.ok) {
        return databaseWriteFailed(supabaseRes.status, await supabaseRes.text());
      }

      invalidateServerCache();

      // Do not echo the record: it carries the photos, and the phone would download them again.
      return NextResponse.json({ success: true, id: supabaseRow.survey_id, source: "server" });
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: "Cannot reach the survey database. Try again later.", detail: err.message },
        { status: 502 }
      );
    }
  } else {
    // Standalone cache write
    try {
      const cachePath = path.resolve(process.cwd(), "public", "roads-data.json");
      if (fs.existsSync(cachePath)) {
        const fileContent = fs.readFileSync(cachePath, "utf-8");
        const json = JSON.parse(fileContent);
        const maxId = json.records.reduce((max: number, r: any) => Math.max(max, r._id || 0), 1000);
        const newRecord = {
          ...record,
          _id: maxId + 1,
          _geolocation: record._geolocation || (record.gps ? [
            parseFloat(record.gps.split(" ")[0]),
            parseFloat(record.gps.split(" ")[1])
          ] : undefined)
        };
        json.records.unshift(newRecord);
        json.count = json.records.length;
        fs.writeFileSync(cachePath, JSON.stringify(json, null, 2), "utf-8");
        return NextResponse.json({ success: true, record: newRecord, source: "local_cache" });
      }
    } catch (fsErr: any) {
      return NextResponse.json({ error: `Failed to write to local cache: ${fsErr.message}` }, { status: 500 });
    }
  }
  return NextResponse.json({ error: "Survey was not saved" }, { status: 503 });
}

export async function DELETE(req: Request) {
  const rejected = rejectWriter(req, true);
  if (rejected) return rejected;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");

  if (!id) {
    return NextResponse.json({ error: "Missing record ID" }, { status: 400 });
  }

  if (OFFLINE_MODE === false) {
    if (!databaseConfigured()) return databaseNotConfigured();
    try {
      // 1. Fetch category from view first to identify table
      const getRes = await fetch(`${supabaseUrl()}/rest/v1/road_surveys?survey_id=eq.${id}&select=asset_category`, {
        headers: restHeaders()
      });
      let category = "sealed";
      if (getRes.ok) {
        const rows = await getRes.json();
        if (rows && rows.length > 0) {
          category = rows[0].asset_category || "sealed";
        }
      }
      const tableName = categoryToTable[category] || "survey_sealed_roads";

      // 2. Delete from Supabase specific table
      const res = await fetch(`${supabaseUrl()}/rest/v1/${tableName}?survey_id=eq.${id}`, {
        method: "DELETE",
        headers: restHeaders()
      });
      if (res.ok) {
        // Parallel delete from Firebase
        try {
          await fetch(
            `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/${FIREBASE_DB}/documents/${tableName}/${id}`,
            { method: "DELETE" }
          );
        } catch (e) {
          console.error("Firebase parallel delete failed:", e);
        }
        return NextResponse.json({ success: true, message: `Deleted survey ${id}`, source: "server" });
      } else {
        const errText = await res.text();
        return NextResponse.json({ error: `Server delete failed: ${errText}` }, { status: res.status });
      }
    } catch (err: any) {
      return NextResponse.json({ error: `Cannot reach server: ${err.message}` }, { status: 502 });
    }
  } else {
    try {
      const cachePath = path.resolve(process.cwd(), "public", "roads-data.json");
      if (fs.existsSync(cachePath)) {
        const fileContent = fs.readFileSync(cachePath, "utf-8");
        const json = JSON.parse(fileContent);
        const initialCount = json.records.length;
        json.records = json.records.filter((r: any) => String(r._id) !== String(id));
        json.count = json.records.length;
        if (json.records.length === initialCount) {
          return NextResponse.json({ error: `Record with ID ${id} not found` }, { status: 404 });
        }
        fs.writeFileSync(cachePath, JSON.stringify(json, null, 2), "utf-8");
        return NextResponse.json({ success: true, message: `Successfully deleted record ${id}`, source: "local_cache" });
      }
    } catch (fsErr: any) {
      return NextResponse.json({ error: fsErr.message }, { status: 500 });
    }
  }
  return NextResponse.json({ error: "Survey was not deleted" }, { status: 503 });
}

export async function PUT(req: Request) {
  const rejected = rejectWriter(req, true);
  if (rejected) return rejected;

  let body: any = null;
  try {
    body = await req.json();
  } catch (e) {}

  if (!body || !body.record) {
    return NextResponse.json({ error: "Missing record data" }, { status: 400 });
  }

  const record = normaliseRecord(body.record);
  const id = record._id || record.id;
  if (!id) {
    return NextResponse.json({ error: "Missing record ID" }, { status: 400 });
  }

  if (OFFLINE_MODE === false) {
    if (!databaseConfigured()) return databaseNotConfigured();
    const toFirestoreDocument = (obj: any) => {
      const fields: any = {};
      for (const [key, val] of Object.entries(obj)) {
        if (val === null || val === undefined) continue;
        if (typeof val === "string") {
          fields[key] = { stringValue: val };
        } else if (typeof val === "number") {
          if (Number.isInteger(val)) {
            fields[key] = { integerValue: val.toString() };
          } else {
            fields[key] = { doubleValue: val };
          }
        } else if (typeof val === "boolean") {
          fields[key] = { booleanValue: val };
        } else if (Array.isArray(val)) {
          fields[key] = {
            arrayValue: {
              values: val.map(item => {
                if (typeof item === "object") {
                  return { stringValue: JSON.stringify(item) };
                }
                return { stringValue: String(item) };
              })
            }
          };
        } else if (typeof val === "object") {
          fields[key] = { stringValue: JSON.stringify(val) };
        }
      }
      return { fields };
    };

    try {
      const category = record.asset_category || "sealed";
      const tableName = categoryToTable[category] || "survey_sealed_roads";
      const supabaseRow = mapDraftToSupabaseTable(record, tableName);

      // Update directly in Supabase using PATCH
      const res = await writeSurveyRow(
        `${supabaseUrl()}/rest/v1/${tableName}?survey_id=eq.${id}`,
        {
          method: "PATCH",
          headers: restHeaders({
            "Content-Type": "application/json",
            Prefer: "return=representation",
          }),
        },
        supabaseRow
      );

      if (res.ok) {
        // Parallel update in Firebase
        try {
          const firestoreDoc = toFirestoreDocument(supabaseRow);
          await fetch(
            `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/${FIREBASE_DB}/documents/${tableName}/${id}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(firestoreDoc)
            }
          );
        } catch (e) {
          console.error("Firebase parallel update failed:", e);
        }

        const updatedData = await res.json();
        invalidateServerCache();
        return NextResponse.json({ success: true, record: updatedData[0] || record, source: "server" });
      } else {
        const errText = await res.text();
        return NextResponse.json({ error: `Server update failed: ${errText}` }, { status: res.status });
      }
    } catch (err: any) {
      return NextResponse.json({ error: `Cannot reach server: ${err.message}` }, { status: 502 });
    }
  } else {
    try {
      const cachePath = path.resolve(process.cwd(), "public", "roads-data.json");
      if (fs.existsSync(cachePath)) {
        const fileContent = fs.readFileSync(cachePath, "utf-8");
        const json = JSON.parse(fileContent);
        const index = json.records.findIndex((r: any) => String(r._id) === String(id));
        if (index !== -1) {
          let updatedRecord = { ...json.records[index], ...record };
          if (record.gps) {
            const parts = String(record.gps).split(" ");
            if (parts.length >= 2) {
              try {
                const lat = parseFloat(parts[0]);
                const lng = parseFloat(parts[1]);
                updatedRecord._geolocation = [lat, lng];
                updatedRecord.road_name = classifyHighway(lat, lng);
              } catch (e) {}
            }
          }
          updatedRecord = normaliseRecord(updatedRecord);
          json.records[index] = updatedRecord;
          json.count = json.records.length;
          fs.writeFileSync(cachePath, JSON.stringify(json, null, 2), "utf-8");
          return NextResponse.json({ success: true, record: updatedRecord, source: "local_cache" });
        } else {
          return NextResponse.json({ error: `Record with ID ${id} not found` }, { status: 404 });
        }
      }
    } catch (fsErr: any) {
      return NextResponse.json({ error: fsErr.message }, { status: 500 });
    }
  }
  return NextResponse.json({ error: "Survey was not saved" }, { status: 503 });
}


