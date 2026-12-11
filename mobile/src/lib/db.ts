export interface SurveyDraft {
  id: string;
  asset_category?: string;
  road_name: string;
  section_name: string;
  surveyor_name: string;
  survey_date: string;
  vegetation: string;
  gps: string; // "lat lng alt acc"
  image_SADC_compliant: "yes" | "no" | "mixed";
  /** First / primary photo (legacy + sync thumbnail). Prefer `photos` when present. */
  photo?: string;
  /** Multiple Base64 data URLs — especially for linear (road) surveys along a segment. */
  photos?: string[];
  /** Optional free-text notes for any asset survey. */
  survey_notes?: string;
  /** Authenticated collector — for per-user progress (future server filter). */
  user_id?: string;

  // Bridge optional fields
  bridge?: string;
  bridge_crossing?: string;
  bridge_type?: string;
  bridge_bearing?: string;
  bridge_joints?: string;
  bearings_state?: string;
  parapet?: string;
  chemical_effect?: string;
  vegetation_growth?: string;
  drainage?: string;
  bridge_condition?: string;
  bridge_structure_type?: string;
  bridge_length_m?: number;
  bridge_width_m?: number;
  bridge_spans?: number;
  bridge_approach_condition?: string;
  bridge_signage?: string;

  // Culvert optional fields
  culvet_class?: string;
  culvet_type?: string;
  culvet_serviceability?: string;
  culvert_size_m2?: number;
  culvert_openings?: number;
  /** Pipe culvert diameter in mm (450, 600, 750, 900, 1200). */
  culvert_pipe_diameter?: string;
  /** Number of barrel pipes (pipe culvert only). */
  culvert_barrels?: number;

  // Shelvet optional fields
  shelvets_type?: string;
  shelvet_condition?: string;
  /** Comma-separated when multiple serviceability states apply. */
  shelvet_serviceability?: string;
  shelvet_size_m2?: number;
  shelvet_openings?: number;

  // Sealed Roads optional fields
  paved_road_name?: string;
  paved_road_class?: string;
  paved_road_type?: string;
  paved_road_condition?: string;
  pothole_patches?: string;
  Road_Name_002?: string;
  Route_number_004?: string;
  Road_Class_002?: string;
  Road_Type?: string;
  Climate_Region_001?: string;
  Terrain_Type_002?: string;
  Datum_point_reference_description?: string;
  Authority_Name_002?: string;
  Number_of_Lanes_per_carriageway?: number;
  Road_Length_km?: number;
  Chainage_from_km_002?: number;
  Chainage_to_km_002?: number;
  Segment_Length_Km_002?: number;
  Road_width_m_002?: number;
  Shoulder_Width_m?: number;
  Drainage_Type_002_001?: string;
  servitude_vegetation_001?: string;
  Narrow_cracks_degree?: string;
  Wide_cracks_degree?: string;
  Pothole_patches_degree?: string;
  Rutting_degree?: string;
  Edge_breaks_Degree?: string;
  Edge_Drop_Degree?: string;
  Drainage_001?: string;
  Ravelling_Degree?: string;
  Riding_quality_degree_001?: string;
  Road_markings?: string;
  Road_studs?: string;
  Passability_002?: string;
  Grid?: string;
  Year_constructed_to_sealed_standard?: number;
  Last_surface_year?: number;
  Surface_type?: string;
  Pothole_density?: string;
  Cycle_track?: string;
  Survey_side?: string;
  Survey_direction?: string;
  Drainage_lining?: string;
  Road_markings_visible?: string;
  Median_type?: string;
  Carriage1_Narrow_cracks?: string;
  Carriage1_Wide_cracks?: string;
  Carriage1_Pothole_patches?: string;
  Carriage1_Rutting?: string;
  Carriage1_Edge_breaks?: string;
  Carriage1_Edge_drop?: string;
  Carriage1_Ravelling?: string;
  Carriage1_Riding_quality?: string;
  Carriage2_Narrow_cracks?: string;
  Carriage2_Wide_cracks?: string;
  Carriage2_Pothole_patches?: string;
  Carriage2_Rutting?: string;
  Carriage2_Edge_breaks?: string;
  Carriage2_Edge_drop?: string;
  Carriage2_Ravelling?: string;
  Carriage2_Riding_quality?: string;
  chainage_from_km?: number;
  chainage_to_km?: number;

  // Catchpit optional fields
  catchpit_condition?: string;

  // Traffic calming optional fields
  traffic_calming_type?: string;
  traffic_calming_condition?: string;

  // Gravel severity/extent fields
  gravel_corrugations_severity?: string;
  gravel_cross_section_severity?: string;
  gravel_drainage_severity?: string;
  gravel_potholes_severity?: string;
  gravel_riding_severity?: string;

  // Gravel Roads optional fields
  gravel_road_name?: string;
  gravel_road_class?: string;
  gravel_thickness?: string;
  gravel_condition?: string;
  drainage_condition?: string;
  Road_Name?: string;
  Route_Number?: string;
  Road_Length?: number;
  Datum_point_description?: string;
  Road_Class?: string;
  Authority_Name?: string;
  servitude_vegetation?: string;
  Climate_Region?: string;
  Terrain_Type?: string;
  Chainage_From_km?: number;
  Chainage_To_km?: number;
  Segment_Length_km?: number;
  Road_Width_m?: number;
  Drainage_Type?: string;
  Cross_section?: string;
  Gravel_Thickness_mm?: string;
  Corrugations?: string;
  Riding_Quality_degree?: string;
  Potholes_Degree?: string;
  Passability?: string;
  Year_of_Counstruction?: number;
  Age_in_Years?: number;
  Last_year_of_re_gravelling?: number;
  Drainage_condition?: string;

  // Concrete Roads optional fields
  concrete_road_name?: string;
  concrete_road_class?: string;
  concrete_thickness?: string;
  concrete_condition?: string;
  joint_condition?: string;

  // Earth Roads optional fields
  earth_road_name?: string;
  earth_road_class?: string;
  earth_road_width?: number;
  earth_road_length?: number;
  earth_road_condition?: string;
  earth_road_passability?: string;
  earth_drainage_type?: string;
  earth_drainage_condition?: string;
  earth_terrain?: string;
  earth_climate?: string;
  earth_authority?: string;
  earth_year_constructed?: number;

  // Footbridge optional fields
  footbridge_name?: string;
  footbridge_type?: string;
  footbridge_condition?: string;
  footbridge_width?: number;
  footbridge_span?: number;
  footbridge_material?: string;
  footbridge_crossing?: string;

  // Rail Level Crossing optional fields
  rail_crossing_name?: string;
  rail_crossing_type?: string;
  rail_crossing_condition?: string;
  rail_crossing_control?: string;
  rail_crossing_road_class?: string;

  // Tollgate optional fields
  tollgate_name?: string;
  tollgate_type?: string;
  tollgate_condition?: string;
  tollgate_lanes?: number;
  tollgate_operational?: string;
  tollgate_dualisation?: string;
  tollgate_vegetation?: string;

  // Lay-by optional fields
  layby_condition?: string;
  layby_surface?: string;
  layby_length?: number;
  layby_drainage?: string;
  layby_width?: number;
  layby_furniture?: string;
  layby_refuse_bin?: string;

  // Bus Stop optional fields
  busstop_type?: string;
  busstop_condition?: string;
  busstop_shelter?: string;
  busstop_drainage?: string;
  busstop_furniture_condition?: string;
  busstop_refuse_bin?: string;

  // Junction optional fields
  junction_type?: string;
  junction_condition?: string;
  junction_control?: string;
  junction_road_markings?: string;
  junction_signage?: string;
  junction_has_filter_lanes?: "yes" | "no";
  junction_filter_lanes?: { length_m: number; condition: string }[];

  // Road rupture / under-construction point
  rupture_kind?: string;
  rupture_cause?: string;
  rupture_detour?: string;
  rupture_condition?: string;

  // Road Sign optional fields
  sign_type?: string;
  sign_condition?: string;
  sign_sadc_compliant?: string;
  sign_visibility?: string;
  sign_name?: string;

  // Piped Causeway optional fields
  causeway_name?: string;
  causeway_condition?: string;
  causeway_type?: string;
  causeway_length_m?: number;
  causeway_openings?: number;
  causeway_box_size?: string;
  causeway_pipe_material?: string;
  causeway_pipe_diameter?: string;
  causeway_drainage?: string;
  causeway_serviceability?: string;

  // Drift optional fields
  drift_name?: string;
  drift_condition?: string;
  drift_surface?: string;
  drift_passability?: string;
  drift_width?: number;
  drift_length_m?: number;
  drift_type?: string;

  // Grid optional fields
  grid_name?: string;
  grid_condition?: string;
  grid_material?: string;
  grid_operational?: string;
  grid_serviceability?: string;
  grid_passability?: string;

  // Traffic Lights optional fields
  traffic_lights_location?: string;
  traffic_lights_condition?: string;
  traffic_lights_operational?: string;
  traffic_lights_type?: string;
  traffic_lights_phases?: number;
  traffic_lights_power_source?: string;

  // Streetlights optional fields
  streetlight_type?: string;
  streetlight_condition?: string;
  streetlight_power_source?: string;
  streetlight_operational?: string;
  streetlight_count?: number;

  // Road Segment GPS Geometry (Sealed / Gravel / Earth roads)
  road_segment_points?: Array<{ lat: number; lng: number; alt?: number; acc: number; ts: number; orig_lat?: number; orig_lng?: number }>;
  road_segment_geojson?: string;         // GeoJSON Feature (LineString) string — PostGIS ready
  road_segment_length_m?: number;        // Haversine distance in metres
  road_segment_start_time?: string;      // ISO 8601
  road_segment_end_time?: string;        // ISO 8601
  road_segment_avg_accuracy_m?: number;  // Mean GPS accuracy (metres)
  road_segment_point_count?: number;     // Total GPS waypoints collected
  road_segment_points_2?: Array<{ lat: number; lng: number; alt?: number; acc: number; ts: number; orig_lat?: number; orig_lng?: number }>;
  road_segment_geojson_2?: string;
  road_segment_length_m_2?: number;
  road_segment_start_time_2?: string;
  road_segment_end_time_2?: string;
  road_segment_avg_accuracy_m_2?: number;
  road_segment_point_count_2?: number;
  /** Individual GPS segments per carriageway (dual road multi-segment collection). */
  road_segment_parts?: Array<{
    points: Array<{ lat: number; lng: number; alt?: number; acc: number; ts: number; orig_lat?: number; orig_lng?: number }>;
    geojson: string;
    length_m: number;
    start_time: string;
    end_time: string;
    avg_accuracy_m: number;
    point_count: number;
  }>;
  road_segment_parts_2?: Array<{
    points: Array<{ lat: number; lng: number; alt?: number; acc: number; ts: number; orig_lat?: number; orig_lng?: number }>;
    geojson: string;
    length_m: number;
    start_time: string;
    end_time: string;
    avg_accuracy_m: number;
    point_count: number;
  }>;

  /** Per-segment surveys with individual attribute forms (single or dual road). */
  road_segment_surveys?: Array<{
    geometry: {
      points: Array<{ lat: number; lng: number; alt?: number; acc: number; ts: number; orig_lat?: number; orig_lng?: number }>;
      geojson: string;
      length_m: number;
      start_time: string;
      end_time: string;
      avg_accuracy_m: number;
      point_count: number;
    };
    vegetation: string;
    photos?: string[];
    chainage_from_km?: number;
    chainage_to_km?: number;
    survey_notes?: string;
    attrs?: Record<string, unknown>;
  }>;
  road_segment_surveys_2?: Array<{
    geometry: {
      points: Array<{ lat: number; lng: number; alt?: number; acc: number; ts: number; orig_lat?: number; orig_lng?: number }>;
      geojson: string;
      length_m: number;
      start_time: string;
      end_time: string;
      avg_accuracy_m: number;
      point_count: number;
    };
    vegetation: string;
    photos?: string[];
    chainage_from_km?: number;
    chainage_to_km?: number;
    survey_notes?: string;
    attrs?: Record<string, unknown>;
  }>;

  /** Sealed dual collection: sequential parallel carriageway surveys in one record. */
  sealed_collection_mode?: "single" | "dual";
  dual_road_phase?: 1 | 2;

  // Draft workflow status
  status?: "draft" | "queued";
  /** Why the last upload of this survey failed. Cleared when it uploads. */
  last_sync_error?: string;
  /** Storage paths already sent for this draft, keyed by a fingerprint of the photo. */
  uploaded_photos?: Record<string, string>;
  gps_accuracy_threshold?: number;
  /** Horizontal accuracy of the record in metres: the fix for points, the line average for roads. */
  gps_accuracy_m?: number;
}

/** Old store: every draft, photos included, in one localStorage key (about 5 MB on Android). */
const LEGACY_STORAGE_KEY = "roads_survey_drafts";

const DB_NAME = "roads_collector";
const DB_VERSION = 1;
const DRAFTS_STORE = "drafts";

/** `seq` keeps drafts in save order without adding a field to the synced draft. */
type DraftRow = { id: string; seq: number; draft: SurveyDraft };

let openPromise: Promise<IDBDatabase | null> | null = null;

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** Returns null when the stored value cannot be parsed, so callers never overwrite it. */
function readLegacyDrafts(): SurveyDraft[] | null {
  try {
    const data = localStorage.getItem(LEGACY_STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    console.error("Failed to load drafts from LocalStorage", e);
    return null;
  }
}

function writeLegacyDrafts(drafts: SurveyDraft[]): boolean {
  try {
    localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(drafts));
    return true;
  } catch (e) {
    console.error("Failed to save drafts to LocalStorage", e);
    return false;
  }
}

/**
 * Copy drafts from the old localStorage key into IndexedDB, then remove the key.
 * Drafts already in IndexedDB are kept as they are, so a repeated run cannot undo later edits.
 */
async function migrateLegacyDrafts(idb: IDBDatabase): Promise<void> {
  if (localStorage.getItem(LEGACY_STORAGE_KEY) === null) return;
  const legacy = readLegacyDrafts();
  if (legacy === null) throw new Error("Legacy drafts could not be read");

  if (legacy.length > 0) {
    const tx = idb.transaction(DRAFTS_STORE, "readwrite");
    const done = transactionDone(tx);
    const store = tx.objectStore(DRAFTS_STORE);
    const existing = new Set((await requestResult(store.getAllKeys())).map(String));
    legacy.forEach((draft, index) => {
      if (!existing.has(draft.id)) {
        const row: DraftRow = { id: draft.id, seq: index, draft };
        store.put(row);
      }
    });
    await done;
  }
  localStorage.removeItem(LEGACY_STORAGE_KEY);
}

/** Opens the drafts database once. Resolves to null when IndexedDB cannot be used. */
function openDraftsDatabase(): Promise<IDBDatabase | null> {
  if (openPromise) return openPromise;
  openPromise = (async () => {
    if (typeof indexedDB === "undefined") return null;
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(DRAFTS_STORE, { keyPath: "id" });
      };
      const idb = await requestResult(request);
      await migrateLegacyDrafts(idb);
      // Ask the WebView not to evict queued surveys under storage pressure.
      void navigator.storage?.persist?.();
      return idb;
    } catch (e) {
      console.error("IndexedDB unavailable; drafts stay in LocalStorage", e);
      return null;
    }
  })();
  return openPromise;
}

async function putRow(idb: IDBDatabase, row: DraftRow): Promise<boolean> {
  try {
    const tx = idb.transaction(DRAFTS_STORE, "readwrite");
    const done = transactionDone(tx);
    tx.objectStore(DRAFTS_STORE).put(row);
    await done;
    return true;
  } catch (e) {
    console.error("Failed to save draft", e);
    return false;
  }
}

function newDraftId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).substring(2, 9);
}

export const db = {
  async getDrafts(): Promise<SurveyDraft[]> {
    if (typeof window === "undefined") return [];
    const idb = await openDraftsDatabase();
    if (!idb) return readLegacyDrafts() ?? [];
    try {
      const rows = (await requestResult(
        idb.transaction(DRAFTS_STORE).objectStore(DRAFTS_STORE).getAll()
      )) as DraftRow[];
      return rows.sort((a, b) => a.seq - b.seq).map((row) => row.draft);
    } catch (e) {
      console.error("Failed to load drafts", e);
      return [];
    }
  },

  /** Returns the stored draft, or null when the device could not store it (for example, storage full). */
  async addDraft(draft: Omit<SurveyDraft, "id">): Promise<SurveyDraft | null> {
    const newDraft: SurveyDraft = { ...draft, id: newDraftId() };
    const idb = await openDraftsDatabase();
    if (!idb) {
      const drafts = readLegacyDrafts();
      if (drafts === null) return null;
      drafts.push(newDraft);
      return writeLegacyDrafts(drafts) ? newDraft : null;
    }
    return (await putRow(idb, { id: newDraft.id, seq: Date.now(), draft: newDraft })) ? newDraft : null;
  },

  /** Returns the updated draft, or null when it was not found or could not be stored. */
  async updateDraft(id: string, updatedFields: Partial<SurveyDraft>): Promise<SurveyDraft | null> {
    const idb = await openDraftsDatabase();
    if (!idb) {
      const drafts = readLegacyDrafts();
      const index = drafts?.findIndex((d) => d.id === id) ?? -1;
      if (!drafts || index === -1) return null;
      drafts[index] = { ...drafts[index], ...updatedFields } as SurveyDraft;
      return writeLegacyDrafts(drafts) ? drafts[index] : null;
    }
    try {
      const row = (await requestResult(
        idb.transaction(DRAFTS_STORE).objectStore(DRAFTS_STORE).get(id)
      )) as DraftRow | undefined;
      if (!row) return null;
      const draft = { ...row.draft, ...updatedFields } as SurveyDraft;
      return (await putRow(idb, { ...row, draft })) ? draft : null;
    } catch (e) {
      console.error("Failed to update draft", e);
      return null;
    }
  },

  async deleteDraft(id: string): Promise<boolean> {
    const idb = await openDraftsDatabase();
    if (!idb) {
      const drafts = readLegacyDrafts();
      return drafts !== null && writeLegacyDrafts(drafts.filter((d) => d.id !== id));
    }
    try {
      const tx = idb.transaction(DRAFTS_STORE, "readwrite");
      const done = transactionDone(tx);
      tx.objectStore(DRAFTS_STORE).delete(id);
      await done;
      return true;
    } catch (e) {
      console.error("Failed to delete draft", e);
      return false;
    }
  },
};
