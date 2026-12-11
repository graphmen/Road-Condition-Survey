export const SNAP_MAX_METERS = 10;
const DIRECTION_MATCH_DEG = 60;
const LOCK_REVERSE_DEG = 90;
const BBOX_BUFFER_DEG = 0.002;

export type RoadSnapFeature = {
  snapId: string;
  bbox?: [number, number, number, number];
  geometry?: { coordinates?: number[][] };
  properties?: { name?: string | null; oneway?: string | null };
};

export type SnapHit = {
  lat: number;
  lng: number;
  dist: number;
  roadName: string;
  snapId: string;
  oneway: string;
  segmentBearing: number;
};

export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(Δφ / 2) ** 2 +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Bearing along the last three positions, from the earliest to the latest. */
export function bearingFromThreePoints(
  points: Array<{ lat: number; lng: number }>,
): number | null {
  if (points.length < 3) return null;
  const start = points[points.length - 3];
  const end = points[points.length - 1];
  if (haversine(start.lat, start.lng, end.lat, end.lng) < 1) return null;
  return bearingDegrees(start.lat, start.lng, end.lat, end.lng);
}

const CELL_DEG = 0.01;

export type RoadIndex = {
  features: RoadSnapFeature[];
  buckets: Map<string, number[]>;
};

function cellKey(lng: number, lat: number): string {
  return `${Math.floor(lng / CELL_DEG)}:${Math.floor(lat / CELL_DEG)}`;
}

function visitSegmentCells(
  a: [number, number],
  b: [number, number],
  visit: (key: string) => void,
) {
  const x0 = Math.floor(a[0] / CELL_DEG);
  const y0 = Math.floor(a[1] / CELL_DEG);
  const x1 = Math.floor(b[0] / CELL_DEG);
  const y1 = Math.floor(b[1] / CELL_DEG);
  const steps = Math.min(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1), 400);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    visit(cellKey(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
  }
}

/** Group roads into ~1 km cells so a GPS fix does not scan the whole country. */
export function indexRoads(features: RoadSnapFeature[]): RoadIndex {
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < features.length; i++) {
    const coords = features[i]?.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const seen = new Set<string>();
    const visit = (key: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      const list = buckets.get(key);
      if (list) list.push(i);
      else buckets.set(key, [i]);
    };
    for (let j = 0; j < coords.length - 1; j++) {
      const ptA = coords[j];
      const ptB = coords[j + 1];
      if (typeof ptA?.[0] !== "number" || typeof ptB?.[0] !== "number") continue;
      visitSegmentCells(ptA as [number, number], ptB as [number, number], visit);
    }
  }
  return { features, buckets };
}

export function roadsNearPoint(index: RoadIndex, lng: number, lat: number): RoadSnapFeature[] {
  const x = Math.floor(lng / CELL_DEG);
  const y = Math.floor(lat / CELL_DEG);
  const ids = new Set<number>();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const list = index.buckets.get(`${x + dx}:${y + dy}`);
      if (!list) continue;
      for (const id of list) ids.add(id);
    }
  }
  const nearby: RoadSnapFeature[] = [];
  ids.forEach((id) => nearby.push(index.features[id]));
  return nearby;
}

export function bearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δλ = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function angleDiff(a: number, b: number): number {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

/** Digitizing direction for a one-way line. Two-way values return null. */
function directedBearing(oneway: string, segmentBearing: number): number | null {
  const v = oneway.trim().toLowerCase();
  if (v === "yes" || v === "1" || v === "true") return segmentBearing;
  if (v === "-1" || v === "reverse") return (segmentBearing + 180) % 360;
  return null;
}

function nearest(hits: SnapHit[]): SnapHit {
  let best = hits[0];
  for (let i = 1; i < hits.length; i++) {
    if (hits[i].dist < best.dist) best = hits[i];
  }
  return best;
}

function projectPointOnSegment(
  p: { lat: number; lng: number },
  a: [number, number],
  b: [number, number],
): { lat: number; lng: number } {
  const A_lng = a[0];
  const A_lat = a[1];
  const B_lng = b[0];
  const B_lat = b[1];
  const dLat = B_lat - A_lat;
  const dLng = B_lng - A_lng;

  if (dLat === 0 && dLng === 0) {
    return { lat: A_lat, lng: A_lng };
  }

  let t = ((p.lat - A_lat) * dLat + (p.lng - A_lng) * dLng) / (dLat * dLat + dLng * dLng);
  t = Math.max(0, Math.min(1, t));

  return {
    lat: A_lat + t * dLat,
    lng: A_lng + t * dLng,
  };
}

export function chooseSnappedPoint(
  lat: number,
  lng: number,
  roads: RoadSnapFeature[],
  options?: {
    lockedSnapId?: string | null;
    travelBearing?: number | null;
    maxDistMeters?: number;
  },
): SnapHit | null {
  if (!roads || roads.length === 0) return null;

  const maxDist = options?.maxDistMeters ?? SNAP_MAX_METERS;
  const hits: SnapHit[] = [];

  for (let i = 0; i < roads.length; i++) {
    const road = roads[i];
    if (!road?.bbox || !road.snapId) continue;

    const [minLon, minLat, maxLon, maxLat] = road.bbox;
    if (
      lng < minLon - BBOX_BUFFER_DEG ||
      lng > maxLon + BBOX_BUFFER_DEG ||
      lat < minLat - BBOX_BUFFER_DEG ||
      lat > maxLat + BBOX_BUFFER_DEG
    ) {
      continue;
    }

    const coords = road.geometry?.coordinates;
    if (!coords || coords.length < 2 || typeof coords[0]?.[0] !== "number") continue;

    const roadName = road.properties?.name || "Existing Road";
    const oneway = road.properties?.oneway ?? "";

    for (let j = 0; j < coords.length - 1; j++) {
      const ptA = coords[j];
      const ptB = coords[j + 1];
      if (typeof ptA?.[0] !== "number" || typeof ptB?.[0] !== "number") continue;

      const projected = projectPointOnSegment(
        { lat, lng },
        ptA as [number, number],
        ptB as [number, number],
      );
      const dist = haversine(lat, lng, projected.lat, projected.lng);
      if (dist > maxDist) continue;

      hits.push({
        lat: projected.lat,
        lng: projected.lng,
        dist,
        roadName,
        snapId: road.snapId,
        oneway,
        segmentBearing: bearingDegrees(ptA[1], ptA[0], ptB[1], ptB[0]),
      });
    }
  }

  if (hits.length === 0) return null;

  const lockedId = options?.lockedSnapId ?? null;
  const travel = options?.travelBearing;
  const travelKnown = travel != null && Number.isFinite(travel);

  if (lockedId) {
    const lockedHits = hits.filter((hit) => hit.snapId === lockedId);
    if (lockedHits.length > 0) {
      const locked = nearest(lockedHits);
      const allowed = directedBearing(locked.oneway, locked.segmentBearing);
      const reversed = travelKnown && allowed != null && angleDiff(travel, allowed) > LOCK_REVERSE_DEG;
      if (!reversed) return locked;
    }
  }

  if (travelKnown) {
    const matching = hits.filter((hit) => {
      const allowed = directedBearing(hit.oneway, hit.segmentBearing);
      return allowed != null && angleDiff(travel, allowed) <= DIRECTION_MATCH_DEG;
    });
    if (matching.length > 0) return nearest(matching);
  }

  return nearest(hits);
}
