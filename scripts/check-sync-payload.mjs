import { collectSyncPhotos, prepareSyncPayload, syncTimeoutMs } from "../mobile/src/lib/prepareSyncPayload.ts";
import { buildSyncRawData, limitSyncPhotos, MAX_SYNC_PHOTOS } from "../lib/syncPayload.ts";
import { isStoragePhotoPath, photoPathPrefix } from "../lib/photoStorage.ts";

function assert(cond, message) {
  if (!cond) {
    console.error("FAIL", message);
    process.exit(1);
  }
  console.log("ok", message);
}

const photo = (n) => `data:image/jpeg;base64,${"Q".repeat(1000)}${n}`;
const points = Array.from({ length: 50 }, (_, i) => ({ lat: -17.8 - i * 1e-5, lng: 31 + i * 1e-5, accuracy: 3 }));
const geometry = {
  points,
  geojson: JSON.stringify({ type: "LineString", coordinates: points.map((p) => [p.lng, p.lat]) }),
  length_m: 70,
  point_count: points.length,
  start_time: "2026-10-29T08:00:00Z",
  end_time: "2026-10-29T08:01:00Z",
  avg_accuracy_m: 3,
};
const segment = (cond, legacy) => ({
  geometry,
  vegetation: "low",
  photos: [photo("s1"), photo("s2")],
  chainage_from_km: 0,
  chainage_to_km: 1,
  // Older drafts copied the whole draft into attrs.
  attrs: legacy
    ? { paved_road_condition: cond, photos: [photo("x")], road_segment_points: points, raw_data: { a: 1 } }
    : { paved_road_condition: cond },
});

const draft = {
  id: "check-1",
  asset_category: "sealed",
  status: "queued",
  last_sync_error: "old failure",
  photos: [1, 2, 3, 4, 5, 6, 7].map(photo),
  road_segment_surveys: [segment("good", false), segment("poor", true)],
  road_segment_parts: [geometry],
  road_segment_points: points,
  road_segment_points_2: points,
  road_segment_geojson: geometry.geojson,
  road_segment_length_m: 70,
};

const payload = prepareSyncPayload(draft);
assert(!("road_segment_points" in payload) && !("road_segment_points_2" in payload), "no GPS point arrays at the top level");
assert(!("road_segment_parts" in payload), "no road_segment_parts at the top level");
assert(!("last_sync_error" in payload) && !("last_sync_error" in payload.raw_data), "last_sync_error is not uploaded");
assert(payload.road_segment_geojson === geometry.geojson && payload.road_segment_length_m === 70, "line columns the server maps are kept");
assert(payload.photos.length === 6, `upload keeps 6 photos (${payload.photos.length})`);

const segs = payload.road_segment_surveys;
assert(segs.length === 2 && segs[1].attrs.paved_road_condition === "poor", "each segment keeps its own attributes");
assert(segs.every((s) => !("points" in s.geometry) && !("photos" in s)), "segments drop GPS points and photos");
assert(segs.every((s) => s.geometry.geojson === geometry.geojson), "segments keep their line");
assert(
  Object.keys(segs[1].attrs).join() === "paved_road_condition",
  `legacy attrs drop photos, points and raw_data (${Object.keys(segs[1].attrs).join()})`
);
assert(Array.isArray(payload.raw_data.road_segment_surveys), "raw_data carries the segment surveys");

const raw = buildSyncRawData(JSON.parse(JSON.stringify(payload)));
assert(!("raw_data" in raw), "server raw_data is not nested");
assert(raw.road_segment_surveys?.length === 2, "server keeps the segment surveys in raw_data");
assert(raw.road_segment_surveys.every((s) => !("photos" in s) && !("points" in s.geometry)), "server segment surveys stay slim");
assert(
  Object.keys(buildSyncRawData({ road_segment_surveys: [segment("x", true)] }).road_segment_surveys[0].attrs).join() === "paved_road_condition",
  "server drops legacy attrs bloat too"
);
assert(!("photos" in raw) && !("road_segment_geojson" in raw), "server raw_data leaves out photos and the line column");
assert(buildSyncRawData({ raw_data: { raw_data: { deep: 1 } } }).deep === 1, "an older nested raw_data is flattened");

assert(MAX_SYNC_PHOTOS === 6 && limitSyncPhotos(draft).length === 6, "server keeps 6 photos");
assert(syncTimeoutMs(500_000) === 180_000 && syncTimeoutMs(3_000_000) === 300_000, "timeout grows with upload size");

assert(photoPathPrefix("check-1") === "surveys/check-1/", "photo prefix");
assert(isStoragePhotoPath("surveys/check-1/1.jpg") && isStoragePhotoPath("surveys/check-1/2.png") && isStoragePhotoPath("surveys/Ab_1/3.webp"), "storage path pattern");
assert(!isStoragePhotoPath("surveys/check-1/1.gif") && !isStoragePhotoPath("surveys/check-1/../1.jpg") && !isStoragePhotoPath("data:image/jpeg;base64,abc"), "storage path pattern rejects other values");

const mixed = limitSyncPhotos({
  id: "check-1",
  photos: [
    "surveys/check-1/1.jpg",
    "surveys/other/1.jpg",
    "data:image/jpeg;base64,abc",
    "notes.txt",
    "surveys/check-1/2.png",
    "surveys/check-1/3.webp",
    "surveys/check-1/4.gif",
    "surveys/check-1-extra/1.jpg",
  ],
});
assert(
  mixed.join("|") === ["surveys/check-1/1.jpg", "data:image/jpeg;base64,abc", "surveys/check-1/2.png", "surveys/check-1/3.webp"].join("|"),
  `storage paths stay with this survey (${mixed.join("|")})`
);
assert(limitSyncPhotos({ id: "check-1", photos: Array.from({ length: 8 }, (_, i) => `surveys/check-1/${i + 1}.jpg`) }).length === 6, "storage paths still cap at 6");
const signedView = "https://data.example.org/storage/v1/object/sign/survey-photos/surveys/check-1/2.jpg?token=abc";
assert(
  limitSyncPhotos({ id: "check-1", photos: [signedView, signedView.replace("check-1", "other")] }).join() === "surveys/check-1/2.jpg",
  "a dashboard edit stores signed view links as paths again"
);

const collected = collectSyncPhotos({
  photos: ["  b  ", "b", "a", "c", "d", "e", "f", "g"],
  photo: "  a  ",
});
assert(collected.join("|") === "b|a|c|d|e|f", `collectSyncPhotos trims, dedupes and caps (${collected.join("|")})`);
assert(collectSyncPhotos({ photo: " only " }).join() === "only", "collectSyncPhotos keeps a lone photo field");

const storagePaths = ["surveys/check-1/1.jpg", "surveys/check-1/2.jpg"];
const withPaths = prepareSyncPayload(
  { ...draft, photos: [photo(1)], uploaded_photos: { "12:abcdefghij": "surveys/check-1/1.jpg" } },
  storagePaths
);
assert(withPaths.photos.join("|") === storagePaths.join("|") && withPaths.photo === storagePaths[0], "prepareSyncPayload uses the given paths");
assert(!("uploaded_photos" in withPaths) && !("uploaded_photos" in withPaths.raw_data), "uploaded_photos stays off the payload and raw_data");
assert(!JSON.stringify(withPaths).includes("uploaded_photos"), "uploaded_photos is not copied under another key");

console.log("sync payload checks passed");
