/**
 * GPS track maths for the outdoor recorder: haversine distances and route
 * projection for display. Pure functions — the server recomputes distance the
 * same way, so live and stored figures agree.
 */

export type TrackPoint = { lat: number; lng: number; t: number };

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two points, in metres. */
export function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Total distance over consecutive points, in metres. */
export function trackDistanceMeters(points: TrackPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1], points[i]);
  return total;
}

/** Pace in minutes per kilometre, or null when it cannot be computed. */
export function paceMinPerKm(distanceMeters: number, durationSeconds: number): number | null {
  if (distanceMeters <= 0 || durationSeconds <= 0) return null;
  return durationSeconds / 60 / (distanceMeters / 1000);
}

/**
 * Projects points into an SVG polyline `points` string fitting width×height with
 * padding, preserving aspect by using the dominant axis scale for both (lat is
 * inverted because SVG y grows downward). Fewer than 2 points yields "".
 */
export function routePolyline(points: TrackPoint[], width: number, height: number, padding = 8): string {
  if (points.length < 2) return "";
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of points) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }
  const latRange = Math.max(maxLat - minLat, 1e-9);
  const lngRange = Math.max(maxLng - minLng, 1e-9);
  const scale = Math.min((width - padding * 2) / lngRange, (height - padding * 2) / latRange);
  const originX = padding + ((width - padding * 2) - lngRange * scale) / 2;
  const originY = padding + ((height - padding * 2) - latRange * scale) / 2;
  return points
    .map((p) => {
      const x = originX + (p.lng - minLng) * scale;
      const y = originY + (maxLat - p.lat) * scale;
      return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
    })
    .join(" ");
}

/** Drops fixes with poor GPS accuracy (worse than the threshold), which would fabricate distance. */
export function filterAccuratePoints(points: (TrackPoint & { accuracy?: number })[], maxAccuracyM = 65): TrackPoint[] {
  return points
    .filter((p) => p.accuracy === undefined || p.accuracy <= maxAccuracyM)
    .map((p) => ({ lat: p.lat, lng: p.lng, t: p.t }));
}
