/** Shared upload slimming for mobile + dashboard API writes. */

import { isStoragePhotoPath, photoPathPrefix, storagePathFromSignedUrl } from "./photoStorage.ts";

const RAW_DATA_OMIT = new Set([
  "photo",
  "photos",
  "road_segment_points",
  "road_segment_geojson",
  "road_segment_length_m",
  "road_segment_start_time",
  "road_segment_end_time",
  "road_segment_avg_accuracy_m",
  "road_segment_point_count",
  "road_segment_points_2",
  "road_segment_geojson_2",
  "road_segment_length_m_2",
  "road_segment_start_time_2",
  "road_segment_end_time_2",
  "road_segment_avg_accuracy_m_2",
  "road_segment_point_count_2",
  "road_segment_parts",
  "road_segment_parts_2",
]);

/** Most photos one survey keeps. Matches MAX_ROAD_PHOTOS in the collector. */
export const MAX_SYNC_PHOTOS = 6;

/** Older drafts copied the whole draft into attrs; keep only the plain form fields. */
function slimSegmentAttrs(attrs: unknown): unknown {
  if (!attrs || typeof attrs !== "object" || Array.isArray(attrs)) return attrs;
  return Object.fromEntries(
    Object.entries(attrs as Record<string, unknown>).filter(
      ([key, val]) =>
        key !== "raw_data" &&
        !RAW_DATA_OMIT.has(key) &&
        !key.startsWith("road_segment_") &&
        !(typeof val === "string" && val.startsWith("data:"))
    )
  );
}

function slimSegmentSurveysForSync(surveys: unknown): unknown {
  if (!Array.isArray(surveys)) return surveys;
  return surveys.map((seg) => {
    if (!seg || typeof seg !== "object") return seg;
    const s = seg as Record<string, unknown>;
    const geometry = s.geometry as Record<string, unknown> | undefined;
    return {
      vegetation: s.vegetation,
      chainage_from_km: s.chainage_from_km,
      chainage_to_km: s.chainage_to_km,
      survey_notes: s.survey_notes,
      attrs: slimSegmentAttrs(s.attrs),
      photo_count: Array.isArray(s.photos) ? s.photos.length : 0,
      geometry: geometry
        ? {
            length_m: geometry.length_m,
            point_count: geometry.point_count,
            geojson: geometry.geojson,
            start_time: geometry.start_time,
            end_time: geometry.end_time,
            avg_accuracy_m: geometry.avg_accuracy_m,
          }
        : undefined,
    };
  });
}

export function buildSyncRawData(draft: Record<string, unknown>): Record<string, unknown> {
  // The collector also sends its own raw_data copy. Fold it in instead of nesting it.
  const nested = draft.raw_data;
  const raw: Record<string, unknown> =
    nested && typeof nested === "object" && !Array.isArray(nested)
      ? buildSyncRawData(nested as Record<string, unknown>)
      : {};
  for (const [key, val] of Object.entries(draft)) {
    if (key === "raw_data" || RAW_DATA_OMIT.has(key)) continue;
    if (key === "road_segment_surveys" || key === "road_segment_surveys_2") {
      raw[key] = slimSegmentSurveysForSync(val);
      continue;
    }
    raw[key] = val;
  }
  return raw;
}

export function limitSyncPhotos(draft: Record<string, unknown>, max = MAX_SYNC_PHOTOS): string[] {
  const surveyId = String(draft.id || draft._id || draft.survey_id || "").trim();
  const prefix = surveyId ? photoPathPrefix(surveyId) : "";
  const photos: string[] = [];
  const add = (item: unknown) => {
    if (typeof item !== "string") return;
    const value = item.trim();
    if (!value) return;
    // A dashboard edit sends back the signed view links it was given; store the path again.
    const path = storagePathFromSignedUrl(value) || value;
    if (isStoragePhotoPath(path)) {
      if (prefix && path.startsWith(prefix)) photos.push(path);
      else console.warn("Dropped a storage photo path that belongs to another survey");
      return;
    }
    // Old phones send data: URLs, and now and then bare base64.
    if (value.startsWith("data:") || /^https?:\/\//i.test(value) || (value.length > 500 && /^[A-Za-z0-9+/=\s]+$/.test(value))) {
      photos.push(value);
      return;
    }
    console.warn("Dropped a photo entry that is not an image or a storage path for this survey");
  };
  if (Array.isArray(draft.photos)) draft.photos.forEach(add);
  add(draft.photo);
  return Array.from(new Set(photos)).slice(0, max);
}
