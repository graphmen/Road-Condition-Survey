/** Accuracy in metres from a "lat lng alt acc" GPS string, rounded to 0.1 m. */
export function accuracyFromGps(gps: string | undefined): number | undefined {
  const acc = Number((gps || "").trim().split(/\s+/)[3]);
  return Number.isFinite(acc) && acc > 0 ? Math.round(acc * 10) / 10 : undefined;
}

/** Average accuracy of one or two recorded lanes, weighted by their GPS point counts. */
export function lineAccuracy(lanes: { avg?: number; count?: number }[]): number | undefined {
  let weightedSum = 0;
  let weight = 0;
  for (const { avg, count } of lanes) {
    if (!avg || avg <= 0) continue;
    const w = count && count > 0 ? count : 1;
    weightedSum += avg * w;
    weight += w;
  }
  return weight > 0 ? Math.round((weightedSum / weight) * 10) / 10 : undefined;
}
