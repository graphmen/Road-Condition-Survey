import type { RoadSegmentSurvey } from "./roadSegmentSurvey";
// .ts extension so scripts/check-sync-payload.mjs can load this file with plain node.
import { slimRawData } from "./slimRawData.ts";

const SYNC_RAW_OMIT = new Set([
  "photo",
  "photos",
  "uploaded_photos",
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

/** Older drafts copied the whole draft into attrs; keep only the plain form fields. */
function slimSegmentAttrs(attrs: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!attrs || typeof attrs !== "object") return attrs;
  return Object.fromEntries(
    Object.entries(attrs).filter(
      ([key, val]) =>
        key !== "raw_data" &&
        !SYNC_RAW_OMIT.has(key) &&
        !key.startsWith("road_segment_") &&
        !(typeof val === "string" && val.startsWith("data:"))
    )
  );
}

/** Drop heavy GPS point arrays from segment surveys — keep attrs + line GeoJSON for map. */
function slimSegmentSurveysForSync(surveys: unknown): unknown {
  if (!Array.isArray(surveys)) return surveys;
  return (surveys as RoadSegmentSurvey[]).map((seg) => ({
    vegetation: seg.vegetation,
    chainage_from_km: seg.chainage_from_km,
    chainage_to_km: seg.chainage_to_km,
    survey_notes: seg.survey_notes,
    attrs: slimSegmentAttrs(seg.attrs),
    photo_count: Array.isArray(seg.photos) ? seg.photos.length : 0,
    geometry: seg.geometry
      ? {
          length_m: seg.geometry.length_m,
          point_count: seg.geometry.point_count,
          geojson: seg.geometry.geojson,
          start_time: seg.geometry.start_time,
          end_time: seg.geometry.end_time,
          avg_accuracy_m: seg.geometry.avg_accuracy_m,
        }
      : undefined,
  }));
}

/**
 * GPS point arrays the server never reads. The line it stores is road_segment_geojson, and
 * every point also sits in road_segment_parts and in each segment survey's geometry.
 */
const SYNC_TOP_LEVEL_OMIT = new Set([
  "road_segment_points",
  "road_segment_points_2",
  "road_segment_parts",
  "road_segment_parts_2",
  "last_sync_error",
  "uploaded_photos",
]);

/** Matches MAX_ROAD_PHOTOS in App.tsx and MAX_SYNC_PHOTOS on the server. */
const MAX_SYNC_PHOTOS = 6;

/** Photos the survey will upload: `photos`, then `photo`, trimmed, unique, at most 6. */
export function collectSyncPhotos(draft: Record<string, unknown>): string[] {
  const photos: string[] = [];
  const addPhoto = (item: unknown) => {
    if (typeof item === "string" && item.trim()) photos.push(item.trim());
  };
  if (Array.isArray(draft.photos)) draft.photos.forEach(addPhoto);
  addPhoto(draft.photo);
  return Array.from(new Set(photos)).slice(0, MAX_SYNC_PHOTOS);
}

/**
 * Strip blobs and duplicate geometry before upload — keeps map + attributes intact.
 * `photos`, when passed, replaces the photos collected from the draft (storage paths
 * after a successful upload).
 */
export function prepareSyncPayload(draft: Record<string, unknown>, photos?: string[]): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  const top: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(draft)) {
    if (key === "road_segment_surveys" || key === "road_segment_surveys_2") {
      // Keep each segment's attributes and line; drop its GPS points and photos.
      const slim = slimSegmentSurveysForSync(val);
      raw[key] = slim;
      top[key] = slim;
      continue;
    }
    if (!SYNC_TOP_LEVEL_OMIT.has(key)) top[key] = val;
  }
  for (const [key, val] of Object.entries(slimRawData(draft))) {
    if (!SYNC_RAW_OMIT.has(key) && !SYNC_TOP_LEVEL_OMIT.has(key)) raw[key] = val;
  }

  const uniquePhotos = photos
    ? photos.filter((item) => item.trim()).map((item) => item.trim()).slice(0, MAX_SYNC_PHOTOS)
    : collectSyncPhotos(draft);

  return {
    ...top,
    photo: uniquePhotos[0] || undefined,
    photos: uniquePhotos.length > 0 ? uniquePhotos : undefined,
    raw_data: raw,
    source: "mobile_app",
  };
}

export class SyncTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`No reply from the server after ${Math.round(timeoutMs / 1000)} s`);
    this.name = "SyncTimeoutError";
  }
}

/** 2 minutes plus 1 minute per MB, so a large road survey on a weak 3G link is not cut off. */
export function syncTimeoutMs(bodyLength: number): number {
  return 120_000 + Math.ceil(bodyLength / 1_048_576) * 60_000;
}

/**
 * CapacitorHttp replaces fetch on the phone and ignores AbortSignal, so race a timer as well.
 * The abort still stops the request in the browser build.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 120_000
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SyncTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  try {
    return await Promise.race([fetch(url, { ...init, signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Plain-language reason a survey upload failed, for the field user. */
export async function describeSyncResponse(res: Response): Promise<string> {
  const data = await res.json().catch(() => null);
  const serverMessage = data ? [data.error, data.detail].filter(Boolean).join(" — ") : "";
  if (res.status === 413) return "Survey is too large to upload. Remove a photo and queue it again.";
  if (serverMessage) return serverMessage;
  if (res.status >= 500) return `Server problem (HTTP ${res.status}). Try again later.`;
  return `Server refused the survey (HTTP ${res.status}).`;
}

export function describeSyncError(err: unknown): string {
  if (err instanceof SyncTimeoutError) {
    return `${err.message}. It may still have arrived; syncing again is safe and will not duplicate it.`;
  }
  if (err instanceof DOMException && err.name === "AbortError") return "Upload timed out. Check the signal and try again.";
  if (err instanceof TypeError) return "No connection to the server. Check mobile data or Wi-Fi.";
  if (err instanceof Error) return err.message || "Upload failed.";
  if (typeof err === "string" && err.trim()) return err;
  return "Upload failed.";
}
