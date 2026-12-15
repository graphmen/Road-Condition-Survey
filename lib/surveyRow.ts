/** Pure survey-row mapping shared by the dashboard and the collector. No env, no filesystem. */

import { isStoragePhotoPath } from "./photoStorage.ts";
import { buildSyncRawData, limitSyncPhotos } from "./syncPayload.ts";

/** Metadata fields that match /image/ in the name but are not photo blobs. */
const NON_PHOTO_FIELD_KEYS = new Set([
  "image_SADC_compliant",
  "image_sadc_compliant",
  "sadc_compliant",
  "sign_sadc_compliant",
]);

/** True when a string is a renderable photo src (data URL, http URL, storage path, or long base64). */
export function isValidPhotoSrc(value: string): boolean {
  const s = value.trim();
  if (!s) return false;
  if (/^(yes|no|mixed|true|false|null|none|n\/a)$/i.test(s)) return false;
  if (s.startsWith("data:image")) return true;
  if (isStoragePhotoPath(s)) return true;
  if (/^https?:\/\//i.test(s)) return true;
  if (s.startsWith("blob:")) return true;
  if (s.startsWith("/") && s.length > 20) return true;
  // Bare base64 without data-URL prefix (mobile occasionally sends this)
  if (s.length > 500 && /^[A-Za-z0-9+/=\r\n]+$/.test(s.replace(/\s/g, ""))) return true;
  return false;
}

/** Browser <img> can use these directly. Storage paths need ?photoFor= signing first. */
export function isBrowserPhotoSrc(value: string): boolean {
  const s = value.trim();
  if (!s || isStoragePhotoPath(s)) return false;
  return isValidPhotoSrc(s);
}

/** True when the list still has storage object paths that are not usable as img src. */
export function photosNeedSigning(photos: string[]): boolean {
  return photos.some((item) => isStoragePhotoPath(item));
}

function isPhotoFieldKey(key: string): boolean {
  if (NON_PHOTO_FIELD_KEYS.has(key)) return false;
  if (/sadc|compliant/i.test(key)) return false;
  return /(_photo|photo_|^photos?$|^picture$|attachment)/i.test(key) || key === "image";
}

/** Resolve photo list from record / raw_data (mobile multi-photo & attachments). */
export function normalizePhotos(r: any): string[] {
  if (!r) return [];
  const photos: string[] = [];

  const addPhoto = (item: any) => {
    if (!item) return;
    if (typeof item === "string" && item.trim().length > 0) {
      const s = item.trim();
      // Postgres JSONB occasionally arrives as a stringified array
      if (s.startsWith("[") && s.endsWith("]")) {
        try {
          const parsed = JSON.parse(s);
          if (Array.isArray(parsed)) {
            parsed.forEach(addPhoto);
            return;
          }
        } catch {
          /* keep as single URL/data URL */
        }
      }
      if (!isValidPhotoSrc(s)) return;
      photos.push(s);
    } else if (Array.isArray(item)) {
      item.forEach(addPhoto);
    } else if (typeof item === "object") {
      const url = item.download_url || item.url || item.path || item.filename;
      if (typeof url === "string" && isValidPhotoSrc(url)) {
        photos.push(url.trim());
      }
    }
  };

  // Dedicated multi-photo column (Supabase JSONB)
  addPhoto(r.photos);
  addPhoto(r._allPhotos);
  addPhoto(r.photo);
  addPhoto(r.image);
  if (Array.isArray(r.images)) r.images.forEach(addPhoto);

  const raw = r.raw_data;
  if (raw && typeof raw === "object") {
    addPhoto(raw.photos);
    addPhoto(raw.photo);
    addPhoto(raw.image);
    if (Array.isArray(raw.images)) raw.images.forEach(addPhoto);
    if (Array.isArray(raw._attachments)) raw._attachments.forEach(addPhoto);
    // Legacy / mobile field names (Bridge_Photo, Road_Photo, etc.)
    for (const [key, val] of Object.entries(raw)) {
      if (isPhotoFieldKey(key)) addPhoto(val);
    }
  }

  return Array.from(new Set(photos));
}

interface ZimLocation {
  name: string;
  province: string;
  district: string;
  lat: number;
  lng: number;
}

export const ZIM_LOCATIONS: ZimLocation[] = [
  { name: "Harare", province: "Harare", district: "Harare", lat: -17.8292, lng: 31.0522 },
  { name: "Chinhoyi", province: "Mashonaland West", district: "Makonde", lat: -17.3606, lng: 30.2014 },
  { name: "Karoi", province: "Mashonaland West", district: "Hurungwe", lat: -16.8833, lng: 29.6167 },
  { name: "Chirundu", province: "Mashonaland West", district: "Hurungwe", lat: -16.0392, lng: 28.8475 },
  { name: "Mutoko", province: "Mashonaland East", district: "Mutoko", lat: -17.4333, lng: 32.2167 },
  { name: "Nyamapanda", province: "Mashonaland East", district: "Mudzi", lat: -16.9667, lng: 32.8500 },
  { name: "Chegutu", province: "Mashonaland West", district: "Chegutu", lat: -18.0833, lng: 30.4500 },
  { name: "Kadoma", province: "Mashonaland West", district: "Sanyati", lat: -18.3333, lng: 29.9167 },
  { name: "Kwekwe", province: "Midlands", district: "Kwekwe", lat: -18.9167, lng: 29.8167 },
  { name: "Gweru", province: "Midlands", district: "Gweru", lat: -19.4500, lng: 29.8167 },
  { name: "Bulawayo", province: "Bulawayo", district: "Bulawayo", lat: -20.1500, lng: 28.5833 },
  { name: "Chivhu", province: "Mashonaland East", district: "Chikomba", lat: -19.0167, lng: 30.8833 },
  { name: "Mvuma", province: "Midlands", district: "Chirumhanzu", lat: -19.2792, lng: 30.2045 },
  { name: "Masvingo", province: "Masvingo", district: "Masvingo", lat: -20.0833, lng: 30.8333 },
  { name: "Beitbridge", province: "Matabeleland South", district: "Beitbridge", lat: -22.2178, lng: 30.0000 },
  { name: "Marondera", province: "Mashonaland East", district: "Marondera", lat: -18.1833, lng: 31.5500 },
  { name: "Rusape", province: "Mashonaland East", district: "Makoni", lat: -18.5333, lng: 32.1167 },
  { name: "Mutare", province: "Manicaland", district: "Mutare", lat: -18.9667, lng: 32.6333 }
];

export function classifyProvinceDistrict(lat: number | null | undefined, lng: number | null | undefined): { province: string; district: string } {
  if (lat === null || lat === undefined || lng === null || lng === undefined || isNaN(lat) || isNaN(lng)) {
    return { province: "Harare", district: "Harare" };
  }
  let minDistance = Infinity;
  let bestLoc = ZIM_LOCATIONS[0];
  for (const loc of ZIM_LOCATIONS) {
    const dist = Math.sqrt((lat - loc.lat) ** 2 + (lng - loc.lng) ** 2);
    if (dist < minDistance) {
      minDistance = dist;
      bestLoc = loc;
    }
  }
  return { province: bestLoc.province, district: bestLoc.district };
}

/** Parse lat/lng from gps string, array, GeoJSON point, or WKT-ish forms. */
function parseLatLng(value: unknown): [number, number] | null {
  if (value == null) return null;

  if (Array.isArray(value) && value.length >= 2) {
    const a = Number(value[0]);
    const b = Number(value[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    // Prefer [lat, lng] when first value looks like Zimbabwe latitude
    if (a >= -23 && a <= -15 && b >= 24 && b <= 34) return [a, b];
    if (b >= -23 && b <= -15 && a >= 24 && a <= 34) return [b, a];
    // Fallback: treat as [lat, lng]
    return [a, b];
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (obj.type === "Point" && Array.isArray(obj.coordinates) && obj.coordinates.length >= 2) {
      const lng = Number(obj.coordinates[0]);
      const lat = Number(obj.coordinates[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return [lat, lng];
    }
    if (obj.lat != null && (obj.lng != null || obj.lon != null)) {
      const lat = Number(obj.lat);
      const lng = Number(obj.lng ?? obj.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return [lat, lng];
    }
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // "lat lng ..." or "lat,lng"
    const parts = trimmed.replace(/,/g, " ").split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const a = parseFloat(parts[0]);
      const b = parseFloat(parts[1]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        if (a >= -23 && a <= -15 && b >= 24 && b <= 34) return [a, b];
        if (b >= -23 && b <= -15 && a >= 24 && a <= 34) return [b, a];
        return [a, b];
      }
    }
  }

  return null;
}

/** Midpoint of a LineString segment so road rows without gps_point still map. */
function midpointFromSegment(geojsonVal: unknown): [number, number] | null {
  try {
    const geo = typeof geojsonVal === "string" ? JSON.parse(geojsonVal) : geojsonVal;
    if (!geo || typeof geo !== "object") return null;
    const coords =
      (geo as any).type === "Feature"
        ? (geo as any).geometry?.coordinates
        : (geo as any).type === "LineString"
          ? (geo as any).coordinates
          : null;
    if (!Array.isArray(coords) || coords.length === 0) return null;
    const mid = coords[Math.floor(coords.length / 2)];
    if (!Array.isArray(mid) || mid.length < 2) return null;
    const lng = Number(mid[0]);
    const lat = Number(mid[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return [lat, lng];
  } catch {
    return null;
  }
}

/** First valid lat/lng from Kobo trace strings (Chainage_km_003_trace, etc.). */
function pointFromTrace(record: any): [number, number] | null {
  const searchObjects = [record, record?.raw_data].filter(Boolean);
  for (const obj of searchObjects) {
    for (const key of Object.keys(obj)) {
      const kl = key.toLowerCase();
      if (!kl.endsWith("_trace") && !kl.includes("trace")) continue;
      const traceStr = obj[key];
      if (typeof traceStr !== "string" || !traceStr.trim()) continue;
      for (const part of traceStr.split(";")) {
        if (!part.trim()) continue;
        const coords = part.trim().split(/\s+/);
        if (coords.length < 2) continue;
        const lat = parseFloat(coords[0]);
        const lng = parseFloat(coords[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)) {
          return [lat, lng];
        }
      }
    }
  }
  return null;
}

export function normaliseRecord(record: any) {
  const out: any = {};
  for (const [k, v] of Object.entries(record)) {
    out[k] = v;
    if (k.includes("/") && !k.startsWith("_")) {
      const short = k.split("/").pop()!;
      if (!(short in out)) out[short] = v;
    }
  }

  const raw = out.raw_data && typeof out.raw_data === "object" ? out.raw_data : null;
  const geoCandidates = [
    out._geolocation,
    out.gps,
    out.gps_point,
    out.geom_point,
    raw?._geolocation,
    raw?.gps,
    raw?.gps_point,
  ];
  let parsed: [number, number] | null = null;
  for (const c of geoCandidates) {
    parsed = parseLatLng(c);
    if (parsed) break;
  }
  if (!parsed) {
    parsed = midpointFromSegment(
      out.road_segment_geojson || out.segment_geojson || raw?.road_segment_geojson || raw?.segment_geojson
    );
  }
  if (!parsed) {
    parsed = pointFromTrace(out) || (raw ? pointFromTrace(raw) : null);
  }
  // If gps_point is the known mobile batch duplicate, prefer trace when available
  if (parsed && pointFromTrace(out)) {
    const tracePt = pointFromTrace(out) || (raw ? pointFromTrace(raw) : null);
    if (
      tracePt &&
      Math.abs(parsed[0] + 17.7635) < 0.0025 &&
      Math.abs(parsed[1] - 31.0025) < 0.0025 &&
      (Math.abs(tracePt[0] - parsed[0]) > 0.001 || Math.abs(tracePt[1] - parsed[1]) > 0.001)
    ) {
      parsed = tracePt;
    }
  }
  if (parsed) {
    out._geolocation = parsed;
    if (!out.gps) out.gps = `${parsed[0]} ${parsed[1]}`;
  }

  if (!out.road_name && out.road) out.road_name = out.road;
  if (!out.section_name && out.section) out.section_name = out.section;
  if (!out.surveyor_name && out.surveyor) out.surveyor_name = out.surveyor;
  if (!out.survey_date && out.date) out.survey_date = out.date;

  // Infer asset_category for legacy Kobo / incomplete rows
  if (!out.asset_category) {
    out.asset_category = inferAssetCategory(out);
  }

  // Classify province and district if not already set
  if (!out.province || !out.district) {
    const geo = out._geolocation;
    if (geo && geo.length >= 2 && geo[0] !== null && geo[0] !== undefined && geo[1] !== null && geo[1] !== undefined) {
      const { province, district } = classifyProvinceDistrict(geo[0], geo[1]);
      if (!out.province) out.province = province;
      if (!out.district) out.district = district;
    } else {
      if (!out.province) out.province = "Harare";
      if (!out.district) out.district = "Harare";
    }
  }

  // Normalize multi-photo fields from every source (column, raw_data, legacy)
  const allPhotos = normalizePhotos(out);
  if (allPhotos.length > 0) {
    out.photos = allPhotos;
    out.photo = allPhotos[0];
    out._allPhotos = allPhotos;
  } else if (out.photo && (!out.photos || out.photos.length === 0)) {
    out.photos = [out.photo];
  }

  return out;
}

/** Infer category from fields or legacy Kobo-style ids (..._rsign_0, ..._jxn_0, ...). */
export function inferAssetCategory(record: any): string {
  if (record?.asset_category) return record.asset_category;
  const id = String(record?._id || record?.id || "");
  const idMatch = id.match(/_(rsign|jxn|bstop|bridge|culvet|culvert|gv|sr|sl|shelvet|fb|rail|toll|layby|drift|grid|tl|causeway)_/i);
  if (idMatch) {
    const map: Record<string, string> = {
      rsign: "sign", jxn: "junction", bstop: "busstop", bridge: "bridge",
      culvet: "culvert", culvert: "culvert", gv: "gravel", sr: "sealed",
      sl: "streetlight", shelvet: "shelvet", fb: "footbridge", rail: "rail_crossing",
      toll: "tollgate", layby: "layby", drift: "drift", grid: "grid",
      tl: "traffic_lights", causeway: "piped_causeway",
    };
    if (map[idMatch[1].toLowerCase()]) return map[idMatch[1].toLowerCase()];
  }
  if (record.bridge || record.bridge_condition) return "bridge";
  if (record.footbridge_name) return "footbridge";
  if (record.rail_crossing_name) return "rail_crossing";
  if (record.tollgate_name) return "tollgate";
  if (record.layby_condition || record.layby_surface) return "layby";
  if (record.busstop_type || record.bus_stop_present) return "busstop";
  if (record.junction_type || record.junction_condition) return "junction";
  if (record.rupture_kind || record.rupture_cause) return "road_rupture";
  if (record.sign_type || record.sign_condition || record.sign_name) return "sign";
  if (record.shelvets_type || record.shelvet_condition) return "shelvet";
  if (record.culvet_class || record.culvet_serviceability) return "culvert";
  if (record.causeway_name) return "piped_causeway";
  if (record.drift_name || record.drift_condition) return "drift";
  if (record.grid_name || record.grid_condition) return "grid";
  if (record.catchpit_condition) return "catchpit";
  if (record.traffic_calming_type || record.traffic_calming_condition) return "traffic_calming";
  if (record.traffic_lights_location || record.traffic_lights_condition) return "traffic_lights";
  if (record.streetlight_type || record.streetlight_condition || record.Status_001) return "streetlight";
  if (record.gravel_road_name || record.gravel_condition) return "gravel";
  if (record.earth_road_name || record.earth_road_condition) return "earth";
  if (record.paved_road_name || record.paved_road_condition || record.road_segment_geojson) return "sealed";
  return "unknown";
}

export function buildPhotoPayload(draft: any): { photo: string | null; photos: string[]; raw_data: any } {
  const photos = limitSyncPhotos(draft && typeof draft === "object" ? draft : {});
  const raw_data =
    draft && typeof draft === "object" ? buildSyncRawData(draft as Record<string, unknown>) : draft;
  return {
    photo: photos[0] || null,
    photos,
    raw_data,
  };
}

/** Keep in step with public.submit_survey in backend/migrations/add_submit_survey.sql */
export const categoryToTable: Record<string, string> = {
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
  streetlight: "survey_streetlights"
};

/** 4th value of a "lat lng alt acc" GPS string, in metres. */
export function accuracyFromGpsText(gps: unknown): number | null {
  if (typeof gps !== "string") return null;
  const acc = Number(gps.trim().split(/\s+/)[3]);
  return Number.isFinite(acc) && acc > 0 ? acc : null;
}

/** Accuracy of a record: the collector's value, else the line average for roads, else the GPS string. */
export function recordAccuracyM(draft: any, isRoadTable: boolean): number | null {
  const explicit = Number(draft.gps_accuracy_m);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  if (isRoadTable) {
    const lineAvg = Number(draft.road_segment_avg_accuracy_m);
    if (Number.isFinite(lineAvg) && lineAvg > 0) return lineAvg;
  }
  return accuracyFromGpsText(draft.gps || draft.gps_point);
}

export const mapDraftToSupabaseTable = (draft: any, tableName: string) => {
  const photoPayload = buildPhotoPayload(draft);
  const row: any = {
    survey_id:            draft.id || draft._id,
    asset_category:       draft.asset_category || Object.keys(categoryToTable).find(k => categoryToTable[k] === tableName) || null,
    road_name:            draft.road_name || null,
    section_name:         draft.section_name || null,
    surveyor_name:        draft.surveyor_name || null,
    survey_date:          draft.survey_date || null,
    gps_point:            draft.gps || draft.gps_point || null,
    image_sadc_compliant: draft.image_SADC_compliant || draft.image_sadc_compliant || "yes",
    photo:                photoPayload.photo,
    photos:               photoPayload.photos.length > 0 ? photoPayload.photos : null,
    raw_data:             photoPayload.raw_data,
    source:               draft.source || "dashboard"
  };

  const isRoadTable = tableName === "survey_sealed_roads" || tableName === "survey_gravel_roads" || tableName === "survey_earth_roads";
  row.gps_accuracy_m = recordAccuracyM(draft, isRoadTable);

  if (isRoadTable) {
    row.segment_geojson = draft.road_segment_geojson || null;
    row.segment_length_m = draft.road_segment_length_m || null;
    row.segment_point_count = draft.road_segment_point_count || null;
    row.segment_avg_accuracy = draft.road_segment_avg_accuracy_m || null;
    row.segment_start_time = draft.road_segment_start_time || null;
    row.segment_end_time = draft.road_segment_end_time || null;
  }

  if (tableName === "survey_sealed_roads") {
    row.road_condition = draft.paved_road_condition || null;
    row.road_class = draft.paved_road_class || null;

    row.paved_road_name = draft.paved_road_name || null;
    row.paved_road_class = draft.paved_road_class || null;
    row.paved_road_type = draft.paved_road_type || draft.Road_Type || null;
    row.paved_road_condition = draft.paved_road_condition || null;
    row.pothole_patches = draft.pothole_patches || null;
    row.road_name_002 = draft.road_name_002 || draft.Road_Name_002 || null;
    row.route_number_004 = draft.Route_number_004 || null;
    row.road_class_002 = draft.Road_Class_002 || null;
    row.road_type = draft.road_type || draft.Road_Type || null;
    row.climate_region_001 = draft.climate_region_001 || draft.Climate_Region_001 || null;
    row.terrain_type_002 = draft.terrain_type_002 || draft.Terrain_Type_002 || null;
    row.datum_point_reference_description = draft.datum_point_reference_description || draft.Datum_point_reference_description || null;
    row.authority_name_002 = draft.authority_name_002 || draft.Authority_Name_002 || null;
    row.number_of_lanes_per_carriageway = draft.number_of_lanes_per_carriageway !== undefined ? Number(draft.number_of_lanes_per_carriageway) : (draft.Number_of_Lanes_per_carriageway !== undefined ? Number(draft.Number_of_Lanes_per_carriageway) : null);
    row.road_length_km = draft.road_length_km !== undefined ? Number(draft.road_length_km) : (draft.Road_Length_km !== undefined ? Number(draft.Road_Length_km) : null);
    row.chainage_from_km_002 = draft.chainage_from_km_002 !== undefined ? Number(draft.chainage_from_km_002) : (draft.Chainage_from_km_002 !== undefined ? Number(draft.Chainage_from_km_002) : null);
    row.chainage_to_km_002 = draft.chainage_to_km_002 !== undefined ? Number(draft.chainage_to_km_002) : (draft.Chainage_to_km_002 !== undefined ? Number(draft.Chainage_to_km_002) : null);
    row.segment_length_km_002 = draft.segment_length_km_002 !== undefined ? Number(draft.segment_length_km_002) : (draft.Segment_Length_Km_002 !== undefined ? Number(draft.Segment_Length_Km_002) : null);
    row.road_width_m_002 = draft.road_width_m_002 !== undefined ? Number(draft.road_width_m_002) : (draft.Road_width_m_002 !== undefined ? Number(draft.Road_width_m_002) : null);
    row.shoulder_width_m = draft.shoulder_width_m !== undefined ? Number(draft.shoulder_width_m) : (draft.Shoulder_Width_m !== undefined ? Number(draft.Shoulder_Width_m) : null);
    row.drainage_type_002_001 = draft.drainage_type_002_001 || draft.Drainage_Type_002_001 || null;
    row.servitude_vegetation_001 = draft.servitude_vegetation_001 || null;
    row.narrow_cracks_degree = draft.narrow_cracks_degree || draft.Narrow_cracks_degree || null;
    row.wide_cracks_degree = draft.wide_cracks_degree || draft.Wide_cracks_degree || null;
    row.pothole_patches_degree = draft.pothole_patches_degree || draft.Pothole_patches_degree || null;
    row.rutting_degree = draft.rutting_degree || draft.Rutting_degree || null;
    row.edge_breaks_degree = draft.edge_breaks_degree || draft.Edge_breaks_Degree || null;
    row.edge_drop_degree = draft.edge_drop_degree || draft.Edge_Drop_Degree || null;
    row.drainage_001 = draft.drainage_001 || draft.Drainage_001 || null;
    row.ravelling_degree = draft.ravelling_degree || draft.Ravelling_Degree || null;
    row.riding_quality_degree_001 = draft.riding_quality_degree_001 || draft.Riding_quality_degree_001 || null;
    row.road_markings = draft.road_markings || draft.Road_markings || null;
    row.road_studs = draft.road_studs || draft.Road_studs || null;
    row.passability_002 = draft.passability_002 || draft.Passability_002 || null;
    row.grid = draft.grid || draft.Grid || null;
    row.year_constructed_to_sealed_standard = draft.year_constructed_to_sealed_standard !== undefined ? Number(draft.year_constructed_to_sealed_standard) : (draft.Year_constructed_to_sealed_standard !== undefined ? Number(draft.Year_constructed_to_sealed_standard) : null);
    row.last_surface_year = draft.last_surface_year !== undefined ? Number(draft.last_surface_year) : (draft.Last_surface_year !== undefined ? Number(draft.Last_surface_year) : null);
    row.surface_type = draft.surface_type || draft.Surface_type || null;
    row.pothole_density = draft.pothole_density || draft.Pothole_density || null;
    row.cycle_track = draft.cycle_track || draft.Cycle_track || null;
    row.survey_side = draft.survey_side || draft.Survey_side || null;
    row.survey_direction = draft.survey_direction || draft.Survey_direction || null;
    row.drainage_lining = draft.drainage_lining || draft.Drainage_lining || null;
    row.road_markings_visible = draft.road_markings_visible || draft.Road_markings_visible || null;
    row.median_type = draft.median_type || draft.Median_type || null;
    row.carriage1_narrow_cracks = draft.carriage1_narrow_cracks || draft.Carriage1_Narrow_cracks || null;
    row.carriage1_wide_cracks = draft.carriage1_wide_cracks || draft.Carriage1_Wide_cracks || null;
    row.carriage1_pothole_patches = draft.carriage1_pothole_patches || draft.Carriage1_Pothole_patches || null;
    row.carriage1_rutting = draft.carriage1_rutting || draft.Carriage1_Rutting || null;
    row.carriage1_edge_breaks = draft.carriage1_edge_breaks || draft.Carriage1_Edge_breaks || null;
    row.carriage1_edge_drop = draft.carriage1_edge_drop || draft.Carriage1_Edge_drop || null;
    row.carriage1_ravelling = draft.carriage1_ravelling || draft.Carriage1_Ravelling || null;
    row.carriage1_riding_quality = draft.carriage1_riding_quality || draft.Carriage1_Riding_quality || null;
    row.carriage2_narrow_cracks = draft.carriage2_narrow_cracks || draft.Carriage2_Narrow_cracks || null;
    row.carriage2_wide_cracks = draft.carriage2_wide_cracks || draft.Carriage2_Wide_cracks || null;
    row.carriage2_pothole_patches = draft.carriage2_pothole_patches || draft.Carriage2_Pothole_patches || null;
    row.carriage2_rutting = draft.carriage2_rutting || draft.Carriage2_Rutting || null;
    row.carriage2_edge_breaks = draft.carriage2_edge_breaks || draft.Carriage2_Edge_breaks || null;
    row.carriage2_edge_drop = draft.carriage2_edge_drop || draft.Carriage2_Edge_drop || null;
    row.carriage2_ravelling = draft.carriage2_ravelling || draft.Carriage2_Ravelling || null;
    row.carriage2_riding_quality = draft.carriage2_riding_quality || draft.Carriage2_Riding_quality || null;
    if (draft.chainage_from_km !== undefined) row.chainage_from_km_002 = Number(draft.chainage_from_km);
    if (draft.chainage_to_km !== undefined) row.chainage_to_km_002 = Number(draft.chainage_to_km);
  } else if (tableName === "survey_gravel_roads") {
    row.road_condition = draft.gravel_condition || null;
    row.road_class = draft.gravel_road_class || null;

    row.gravel_road_name = draft.gravel_road_name || null;
    row.gravel_road_class = draft.gravel_road_class || null;
    row.gravel_thickness = draft.gravel_thickness || draft.Gravel_Thickness_mm || null;
    row.gravel_condition = draft.gravel_condition || null;
    row.drainage_condition = draft.drainage_condition || draft.Drainage_condition || null;
    row.road_name_gravel = draft.gravel_road_name || draft.Road_Name || null;
    row.route_number = draft.route_number || draft.Route_Number || null;
    row.road_length = draft.road_length !== undefined ? Number(draft.road_length) : (draft.Road_Length !== undefined ? Number(draft.Road_Length) : null);
    row.datum_point_description = draft.datum_point_description || draft.Datum_point_description || null;
    row.road_class_raw = draft.road_class_raw || draft.Road_Class || null;
    row.authority_name = draft.authority_name || draft.Authority_Name || null;
    row.servitude_vegetation = draft.servitude_vegetation || null;
    row.climate_region = draft.climate_region || draft.Climate_Region || null;
    row.terrain_type = draft.terrain_type || draft.Terrain_Type || null;
    row.chainage_from_km = draft.chainage_from_km !== undefined ? Number(draft.chainage_from_km) : (draft.Chainage_From_km !== undefined ? Number(draft.Chainage_From_km) : null);
    row.chainage_to_km = draft.chainage_to_km !== undefined ? Number(draft.chainage_to_km) : (draft.Chainage_To_km !== undefined ? Number(draft.Chainage_To_km) : null);
    row.segment_length_km = draft.segment_length_km !== undefined ? Number(draft.segment_length_km) : (draft.Segment_Length_km !== undefined ? Number(draft.Segment_Length_km) : null);
    row.road_width_m = draft.road_width_m !== undefined ? Number(draft.road_width_m) : (draft.Road_Width_m !== undefined ? Number(draft.Road_Width_m) : null);
    row.drainage_type = draft.drainage_type || draft.Drainage_Type || null;
    row.cross_section = draft.cross_section || draft.Cross_section || null;
    row.gravel_thickness_mm = draft.gravel_thickness_mm || draft.Gravel_Thickness_mm || null;
    row.corrugations = draft.corrugations || draft.Corrugations || null;
    row.riding_quality_degree = draft.riding_quality_degree || draft.Riding_Quality_degree || null;
    row.potholes_degree = draft.potholes_degree || draft.Potholes_Degree || null;
    row.passability = draft.passability || draft.Passability || null;
    row.year_of_construction = draft.year_of_construction !== undefined ? Number(draft.year_of_construction) : (draft.Year_of_Counstruction !== undefined ? Number(draft.Year_of_Counstruction) : null);
    row.age_in_years = draft.age_in_years !== undefined ? Number(draft.age_in_years) : (draft.Age_in_Years !== undefined ? Number(draft.Age_in_Years) : null);
    row.last_year_of_re_gravelling = draft.last_year_of_re_gravelling !== undefined ? Number(draft.last_year_of_re_gravelling) : (draft.Last_year_of_re_gravelling !== undefined ? Number(draft.Last_year_of_re_gravelling) : null);
    row.drainage_condition_raw = draft.drainage_condition_raw || draft.Drainage_condition || null;
    row.gravel_corrugations_severity = draft.gravel_corrugations_severity || null;
    row.gravel_cross_section_severity = draft.gravel_cross_section_severity || null;
    row.gravel_drainage_severity = draft.gravel_drainage_severity || null;
    row.gravel_potholes_severity = draft.gravel_potholes_severity || null;
    row.gravel_riding_severity = draft.gravel_riding_severity || null;
  } else if (tableName === "survey_earth_roads") {
    row.road_condition = draft.earth_road_condition || null;
    row.road_class = draft.earth_road_class || null;

    row.earth_road_name = draft.earth_road_name || null;
    row.earth_road_class = draft.earth_road_class || null;
    row.earth_road_width = draft.earth_road_width !== undefined ? Number(draft.earth_road_width) : null;
    row.earth_road_length = draft.earth_road_length !== undefined ? Number(draft.earth_road_length) : null;
    row.earth_road_condition = draft.earth_road_condition || null;
    row.earth_road_passability = draft.earth_road_passability || null;
    row.earth_drainage_type = draft.earth_drainage_type || null;
    row.earth_drainage_condition = draft.earth_drainage_condition || null;
    row.earth_terrain = draft.earth_terrain || null;
    row.earth_climate = draft.earth_climate || null;
    row.earth_authority = draft.earth_authority || null;
    row.earth_year_constructed = draft.earth_year_constructed !== undefined ? Number(draft.earth_year_constructed) : null;
    if (draft.chainage_from_km !== undefined) row.chainage_from_km = Number(draft.chainage_from_km);
    if (draft.chainage_to_km !== undefined) row.chainage_to_km = Number(draft.chainage_to_km);
  } else if (tableName === "survey_bridges") {
    row.bridge = draft.bridge || null;
    row.bridge_crossing = draft.bridge_crossing || null;
    row.bridge_type = draft.bridge_type || null;
    row.bridge_bearing = draft.bridge_bearing || null;
    row.bridge_joints = draft.bridge_joints || null;
    row.bearings_state = draft.bearings_state || null;
    row.parapet = draft.parapet || null;
    row.chemical_effect = draft.chemical_effect || null;
    row.vegetation_growth = draft.vegetation_growth || null;
    row.drainage = draft.drainage || null;
    row.bridge_condition = draft.bridge_condition || null;
  } else if (tableName === "survey_footbridges") {
    row.footbridge_name = draft.footbridge_name || null;
    row.footbridge_type = draft.footbridge_type || null;
    row.footbridge_condition = draft.footbridge_condition || null;
    row.footbridge_width = draft.footbridge_width !== undefined ? Number(draft.footbridge_width) : null;
    row.footbridge_span = draft.footbridge_span !== undefined ? Number(draft.footbridge_span) : null;
    row.footbridge_material = draft.footbridge_material || null;
    row.footbridge_crossing = draft.footbridge_crossing || null;
  } else if (tableName === "survey_rail_crossings") {
    row.rail_crossing_name = draft.rail_crossing_name || null;
    row.rail_crossing_type = draft.rail_crossing_type || null;
    row.rail_crossing_condition = draft.rail_crossing_condition || null;
    row.rail_crossing_control = draft.rail_crossing_control || null;
    row.rail_crossing_road_class = draft.rail_crossing_road_class || null;
  } else if (tableName === "survey_tollgates") {
    row.tollgate_name = draft.tollgate_name || null;
    row.tollgate_type = draft.tollgate_type || null;
    row.tollgate_condition = draft.tollgate_condition || null;
    row.tollgate_lanes = draft.tollgate_lanes !== undefined ? Number(draft.tollgate_lanes) : null;
    row.tollgate_operational = draft.tollgate_operational || null;
  } else if (tableName === "survey_laybys") {
    row.layby_condition = draft.layby_condition || null;
    row.layby_surface = draft.layby_surface || null;
    row.layby_length = draft.layby_length !== undefined ? Number(draft.layby_length) : null;
    row.layby_drainage = draft.layby_drainage || null;
  } else if (tableName === "survey_busstops") {
    row.busstop_type = draft.busstop_type || null;
    row.busstop_condition = draft.busstop_condition || null;
    row.busstop_shelter = draft.busstop_shelter || null;
    row.busstop_drainage = draft.busstop_drainage || null;
  } else if (tableName === "survey_junctions") {
    row.junction_type = draft.junction_type || null;
    row.junction_condition = draft.junction_condition || null;
    row.junction_control = draft.junction_control || null;
    row.junction_road_markings = draft.junction_road_markings || null;
    row.junction_signage = draft.junction_signage || null;
    row.junction_has_filter_lanes = draft.junction_has_filter_lanes || "no";
    row.junction_filter_lanes = Array.isArray(draft.junction_filter_lanes) ? draft.junction_filter_lanes : [];
  } else if (tableName === "survey_road_ruptures") {
    row.rupture_kind = draft.rupture_kind || null;
    row.rupture_cause = draft.rupture_cause || null;
    row.rupture_detour = draft.rupture_detour || null;
    row.rupture_condition = draft.rupture_condition || null;
    row.road_condition = draft.rupture_kind === "under_construction"
      ? "under_construction"
      : (draft.rupture_condition || "poor");
  } else if (tableName === "survey_road_signs") {
    row.sign_name = draft.sign_name || null;
    row.sign_type = draft.sign_type || null;
    row.sign_condition = draft.sign_condition || null;
    row.sign_sadc_compliant = draft.sign_sadc_compliant || draft.sadc_compliant || null;
    row.sign_visibility = draft.sign_visibility || null;
  } else if (tableName === "survey_shelvets") {
    row.shelvets_type = draft.shelvets_type || null;
    row.shelvet_condition = draft.shelvet_condition || null;
  } else if (tableName === "survey_culverts") {
    row.culvet_class = draft.culvet_class || null;
    row.culvet_type = draft.culvet_type || null;
    row.culvet_serviceability = draft.culvet_serviceability || null;
  } else if (tableName === "survey_piped_causeways") {
    row.causeway_name = draft.causeway_name || null;
    row.causeway_condition = draft.causeway_condition || null;
    row.causeway_pipe_material = draft.causeway_pipe_material || null;
    row.causeway_pipe_diameter = draft.causeway_pipe_diameter || null;
    row.causeway_drainage = draft.causeway_drainage || null;
    row.causeway_serviceability = draft.causeway_serviceability || null;
  } else if (tableName === "survey_drifts") {
    row.drift_name = draft.drift_name || null;
    row.drift_condition = draft.drift_condition || null;
    row.drift_surface = draft.drift_surface || null;
    row.drift_passability = draft.drift_passability || null;
    row.drift_width = draft.drift_width !== undefined ? Number(draft.drift_width) : null;
  } else if (tableName === "survey_grids") {
    row.grid_name = draft.grid_name || null;
    row.grid_condition = draft.grid_condition || null;
    row.grid_material = draft.grid_material || null;
    row.grid_operational = draft.grid_operational || null;
  } else if (tableName === "survey_traffic_lights") {
    row.traffic_lights_location = draft.traffic_lights_location || null;
    row.traffic_lights_condition = draft.traffic_lights_condition || null;
    row.traffic_lights_operational = draft.traffic_lights_operational || null;
    row.traffic_lights_type = draft.traffic_lights_type || null;
    row.traffic_lights_phases = draft.traffic_lights_phases !== undefined ? Number(draft.traffic_lights_phases) : null;
  } else if (tableName === "survey_catchpits") {
    row.catchpit_condition = draft.catchpit_condition || null;
    row.road_condition = draft.catchpit_condition || null;
  } else if (tableName === "survey_traffic_calming") {
    row.traffic_calming_type = draft.traffic_calming_type || null;
    row.traffic_calming_condition = draft.traffic_calming_condition || null;
    row.road_condition = draft.traffic_calming_condition || null;
  } else if (tableName === "survey_streetlights") {
    row.streetlight_type = draft.streetlight_type || null;
    row.streetlight_condition = draft.streetlight_condition || null;
    row.streetlight_power_source = draft.streetlight_power_source || null;
    row.streetlight_operational = draft.streetlight_operational || null;
    row.streetlight_count = draft.streetlight_count !== undefined ? Number(draft.streetlight_count) : null;
  }

  return row;
};

