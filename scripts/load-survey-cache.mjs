/**
 * Load data/roads-cache.json into the local Docker survey tables.
 * The cache is not served from public/.
 * Prints table names and row counts only.
 */
import fs from "fs";
import { spawnSync } from "child_process";

const container = "road-condition-db-1";
const categoryToTable = {
  sealed: "survey_sealed_roads",
  gravel: "survey_gravel_roads",
  earth: "survey_earth_roads",
  bridge: "survey_bridges",
  footbridge: "survey_footbridges",
  rail_crossing: "survey_rail_crossings",
  tollgate: "survey_tollgates",
  layby: "survey_laybys",
  busstop: "survey_busstops",
  junction: "survey_junctions",
  road_rupture: "survey_road_ruptures",
  sign: "survey_road_signs",
  shelvet: "survey_shelvets",
  culvert: "survey_culverts",
  piped_causeway: "survey_piped_causeways",
  drift: "survey_drifts",
  grid: "survey_grids",
  catchpit: "survey_catchpits",
  traffic_calming: "survey_traffic_calming",
  traffic_lights: "survey_traffic_lights",
  streetlight: "survey_streetlights",
};

const roadTables = new Set([
  "survey_sealed_roads",
  "survey_gravel_roads",
  "survey_earth_roads",
]);

function psql(sql) {
  const result = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      "-e", "PGHOST=/var/run/postgresql",
      "-e", "PGUSER=postgres",
      "-e", "PGDATABASE=postgres",
      container,
      "psql",
      "-v", "ON_ERROR_STOP=1",
      "-At",
    ],
    { encoding: "utf8", input: sql, maxBuffer: 32 * 1024 * 1024 }
  );
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  if (result.status !== 0) {
    console.error(output);
    process.exit(result.status || 1);
  }
  return output.trim();
}

function quoteIdent(name) {
  return `"${name.replace(/"/g, "\"\"")}"`;
}

function geometryJson(value) {
  if (!value) return null;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (parsed && parsed.type === "Feature" && parsed.geometry) {
      return JSON.stringify(parsed.geometry);
    }
    if (parsed && parsed.type && parsed.type !== "FeatureCollection") {
      return JSON.stringify(parsed);
    }
  } catch {
    return null;
  }
  return null;
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function coerce(value, dataType) {
  if (value === undefined || value === null || value === "") return null;
  if (dataType === "jsonb") return value;
  if (dataType === "integer" || dataType === "bigint" || dataType === "smallint") {
    const number = numberOrNull(value);
    return number === null ? null : Math.trunc(number);
  }
  if (dataType === "double precision" || dataType === "numeric" || dataType === "real") {
    return numberOrNull(value);
  }
  if (dataType === "boolean") return value === true || value === "true" || value === "yes";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const columnCache = new Map();

function columnsFor(table) {
  if (columnCache.has(table)) return columnCache.get(table);
  const rows = psql(`
    SELECT column_name || '|' || data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = '${table.replace(/'/g, "''")}'
    ORDER BY ordinal_position
  `).split("\n").filter(Boolean);
  const columns = rows.map((row) => {
    const splitAt = row.indexOf("|");
    return { name: row.slice(0, splitAt), dataType: row.slice(splitAt + 1) };
  }).filter((column) => column.dataType !== "USER-DEFINED" && column.name !== "created_at");
  columnCache.set(table, columns);
  return columns;
}

function rowFor(record, table, columns) {
  const surveyId = record.id || record._id;
  if (!surveyId) return null;
  const values = {
    survey_id: String(surveyId),
    asset_category: record.asset_category || null,
    gps_point: record.gps || record.gps_point || null,
    image_sadc_compliant: record.image_sadc_compliant || record.image_SADC_compliant || null,
    raw_data: record,
    source: record.source || "roads-data.json",
  };
  if (roadTables.has(table)) {
    values.segment_geojson = geometryJson(record.road_segment_geojson || record.segment_geojson);
    values.segment_length_m = numberOrNull(record.road_segment_length_m ?? record.segment_length_m);
    values.segment_point_count = numberOrNull(record.road_segment_point_count ?? record.segment_point_count);
    values.segment_avg_accuracy = numberOrNull(record.road_segment_avg_accuracy_m ?? record.segment_avg_accuracy);
    values.segment_start_time = record.road_segment_start_time || record.segment_start_time || null;
    values.segment_end_time = record.road_segment_end_time || record.segment_end_time || null;
  }

  const row = {};
  for (const column of columns) {
    const direct = values[column.name] !== undefined ? values[column.name] : record[column.name];
    row[column.name] = coerce(direct, column.dataType);
  }
  return row;
}

const cache = JSON.parse(fs.readFileSync("data/roads-cache.json", "utf8"));
const records = cache.records || cache;
const grouped = new Map();
let skipped = 0;
for (const record of records) {
  const table = categoryToTable[record.asset_category];
  if (!table) {
    skipped += 1;
    continue;
  }
  if (!grouped.has(table)) grouped.set(table, new Map());
  const columns = grouped.get(table);
  const built = rowFor(record, table, columnsFor(table));
  if (!built) {
    skipped += 1;
    continue;
  }
  columns.set(built.survey_id, built);
}

console.log(`Preparing ${records.length - skipped} survey rows. Skipped ${skipped}.`);

function writeContainerFile(path, contents) {
  const result = spawnSync(
    "docker",
    ["exec", "-i", container, "sh", "-c", `cat > ${path}`],
    { encoding: "utf8", input: contents, maxBuffer: 8 * 1024 * 1024 }
  );
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}

const statements = ["BEGIN;"];
const files = [];
const truncateList = [...grouped.keys()].map((table) => `public.${quoteIdent(table)}`).join(", ");
if (truncateList) {
  statements.push(`TRUNCATE TABLE ${truncateList} RESTART IDENTITY CASCADE;`);
}

for (const [table, rows] of grouped) {
  const payload = [...rows.values()];
  const file = `/tmp/${table}.json`;
  files.push(file);
  writeContainerFile(file, JSON.stringify(payload));
  const columnList = columnsFor(table).map((column) => quoteIdent(column.name)).join(", ");
  statements.push(`
    INSERT INTO public.${quoteIdent(table)} (${columnList})
    SELECT ${columnList}
    FROM jsonb_populate_recordset(
      NULL::public.${quoteIdent(table)},
      pg_read_file('${file}')::jsonb
    );
  `);
}
statements.push("COMMIT;");
psql(statements.join("\n"));
for (const file of files) {
  spawnSync("docker", ["exec", container, "rm", "-f", file]);
}

console.log("Local row counts:");
for (const table of grouped.keys()) {
  const count = psql(`SELECT count(*) FROM public.${quoteIdent(table)}`);
  console.log(`${table}\t${count}`);
}
