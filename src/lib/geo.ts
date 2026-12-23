import type { LatLon } from "./types";

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Distance in meters between two points. */
export function haversine(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Coordinates are [lon, lat] like GeoJSON/OSRM. */
export type Coord = [number, number];
const toLL = (c: Coord): LatLon => ({ lat: c[1], lon: c[0] });

/** Picks points along a line roughly every `stepM` meters (always includes first and last). */
export function samplePolyline(coords: Coord[], stepM: number): Coord[] {
  if (coords.length === 0) return [];
  const out: Coord[] = [coords[0]];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += haversine(toLL(coords[i - 1]), toLL(coords[i]));
    if (acc >= stepM) {
      out.push(coords[i]);
      acc = 0;
    }
  }
  const last = coords[coords.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** Index of the coordinate closest to `p` and its distance in meters. */
export function nearestIndex(coords: Coord[], p: LatLon): { index: number; distance: number } {
  let best = { index: 0, distance: Infinity };
  coords.forEach((c, i) => {
    const d = haversine(toLL(c), p);
    if (d < best.distance) best = { index: i, distance: d };
  });
  return best;
}

/** Reduces a long polyline to at most `max` points (keeps ends) to keep payloads small. */
export function thin(coords: Coord[], max: number): Coord[] {
  if (coords.length <= max) return coords;
  const step = (coords.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => coords[Math.round(i * step)]);
}

/** Google encoded polyline format (precision 5). */
export function encodePolyline(coords: Coord[]): string {
  let out = "";
  let prevLat = 0;
  let prevLon = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const [lon, lat] of coords) {
    const la = Math.round(lat * 1e5);
    const lo = Math.round(lon * 1e5);
    enc(la - prevLat);
    enc(lo - prevLon);
    prevLat = la;
    prevLon = lo;
  }
  return out;
}
