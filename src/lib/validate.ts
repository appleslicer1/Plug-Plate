import type { LatLon, Place } from "./types";

const num = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : undefined;

export function parseLatLon(v: unknown): LatLon | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const lat = num(o.lat, -90, 90);
  const lon = num(o.lon, -180, 180);
  return lat === undefined || lon === undefined ? undefined : { lat, lon };
}

export function parsePlace(v: unknown): Place | undefined {
  const ll = parseLatLon(v);
  if (!ll) return undefined;
  const o = v as Record<string, unknown>;
  const label = typeof o.label === "string" ? o.label.slice(0, 200) : "Ort";
  const sub = typeof o.sub === "string" ? o.sub.slice(0, 200) : undefined;
  return { ...ll, label, sub };
}

export function parseIsoDate(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
