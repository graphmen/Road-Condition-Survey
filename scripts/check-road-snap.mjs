import { bearingFromThreePoints, chooseSnappedPoint, bearingDegrees, haversine, indexRoads, roadsNearPoint } from "../mobile/src/lib/roadSnap.ts";

const lat0 = -17.831;
const lat1 = -17.830;
const midLat = (lat0 + lat1) / 2;
const lngA = 31.05;
const metresPerDegLng = 111320 * Math.cos((midLat * Math.PI) / 180);
const lngB = lngA + 8 / metresPerDegLng;

function line(snapId, lng, fromLat, toLat, oneway) {
  return {
    snapId,
    bbox: [lng, Math.min(fromLat, toLat), lng, Math.max(fromLat, toLat)],
    geometry: { coordinates: [[lng, fromLat], [lng, toLat]] },
    properties: { name: snapId, highway: "trunk", oneway },
  };
}

const roads = [
  line("A", lngA, lat0, lat1, "yes"),
  line("B", lngB, lat1, lat0, "yes"),
];

function eastOf(metres) {
  return lngA + metres / metresPerDegLng;
}

function assert(cond, message) {
  if (!cond) {
    console.error("FAIL", message);
    process.exit(1);
  }
  console.log("ok", message);
}

const north = bearingDegrees(lat0, lngA, lat1, lngA);
assert(north < 1 || north > 359, `line A bearing is north (${north.toFixed(2)})`);

const onA = chooseSnappedPoint(midLat, lngA, roads, {});
assert(onA?.snapId === "A" && onA.dist < 1, "point on carriageway A snaps to A");

const hold = chooseSnappedPoint(midLat, eastOf(6), roads, { lockedSnapId: "A", travelBearing: 0 });
assert(hold?.snapId === "A" && hold.dist > 5 && hold.dist < 7, "lock stays on A while travel continues north");

const turned = chooseSnappedPoint(midLat, eastOf(6), roads, { lockedSnapId: "A", travelBearing: 180 });
assert(turned?.snapId === "B", "reversed bearing leaves A for the opposite carriageway");

const beyond = chooseSnappedPoint(midLat, eastOf(12), roads, { lockedSnapId: "A", travelBearing: 0 });
assert(beyond?.snapId === "B" && beyond.dist < 5, "a line beyond 10 m is dropped");

const missed = chooseSnappedPoint(midLat, eastOf(30), roads, { lockedSnapId: "A", travelBearing: 0 });
assert(missed === null, "no line within 10 m returns no snap");

// Resume Line: only the road locked before the pause, up to 20 m (SegmentTracker RESUME_SNAP_MAX_M)
const lockedOnly = roads.filter((road) => road.snapId === "A");
const resumeFar = chooseSnappedPoint(midLat, eastOf(-15), lockedOnly, { maxDistMeters: 20 });
assert(resumeFar?.snapId === "A" && resumeFar.dist > 14 && resumeFar.dist < 16, "resume rejoins the locked road from 15 m");

const resumeNearOther = chooseSnappedPoint(midLat, eastOf(15), lockedOnly, { maxDistMeters: 20 });
assert(resumeNearOther?.snapId === "A", "resume ignores the closer opposite carriageway");

const resumeTooFar = chooseSnappedPoint(midLat, eastOf(-25), lockedOnly, { maxDistMeters: 20 });
assert(resumeTooFar === null, "resume beyond 20 m keeps the point unsnapped");

const gap = haversine(midLat, lngA, midLat, lngB);
assert(gap > 7.5 && gap < 8.5, `carriageways are 8 m apart (${gap.toFixed(2)})`);

const trend = bearingFromThreePoints([
  { lat: lat0, lng: lngA },
  { lat: midLat, lng: eastOf(4) },
  { lat: lat1, lng: lngA },
]);
assert(trend != null && (trend < 5 || trend > 355), `three-point bearing stays north (${trend})`);

const near = roadsNearPoint(indexRoads(roads), lngA, midLat);
assert(near.some((road) => road.snapId === "A") && near.some((road) => road.snapId === "B"), "nearby search finds both carriageways");

console.log("road snap checks passed");
