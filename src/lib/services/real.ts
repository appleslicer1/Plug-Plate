import { createHash } from "node:crypto";
import { cached } from "../db";
import type { Coord } from "../geo";
import type { OsmElement } from "../osm";
import type { RouteResult, Services, TableResult } from "../planner";
import type { LatLon, Place } from "../types";

const UA = "PlugPlate/1.0 (+https://github.com/appleslicer1/Plug-Plate)";

export class UserFacingError extends Error {}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const fmt = (p: LatLon) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;

async function getJson(url: string, init?: RequestInit, timeoutMs = 20000) {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, Accept: "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} ${url.slice(0, 60)}`), { status: res.status });
  return res.json();
}

const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function overpass(query: string): Promise<OsmElement[]> {
  return cached(`op:${hash(query)}`, 7 * 24 * 3600, async () => {
    for (const [i, url] of OVERPASS.entries()) {
      try {
        const json = await getJson(
          url,
          { method: "POST", body: new URLSearchParams({ data: query }), headers: { "Content-Type": "application/x-www-form-urlencoded" } },
          30000,
        );
        if (!Array.isArray(json.elements)) throw new Error(`overpass: ${json.remark ?? "no elements"}`);
        if (json.remark && /runtime error|timed out/i.test(json.remark)) throw new Error(`overpass: ${json.remark}`);
        return json.elements as OsmElement[];
      } catch (e) {
        console.warn(`overpass ${url} failed`, (e as Error).message);
        // Rate limited: give the slot a moment before retrying.
        if ((e as { status?: number }).status === 429 && i === 0) await sleep(1500);
      }
    }
    throw new UserFacingError("Der Kartendienst ist gerade überlastet. Bitte gleich nochmal versuchen.");
  });
}

const CAR = ["https://router.project-osrm.org/route/v1/driving", "https://routing.openstreetmap.de/routed-car/route/v1/driving"];

async function route(points: LatLon[]): Promise<RouteResult> {
  const path = points.map(fmt).join(";");
  return cached(`rt:${hash(path)}`, 24 * 3600, async () => {
    let json: { code: string; routes?: { geometry: { coordinates: Coord[] }; duration: number; distance: number; legs: { duration: number }[] }[]; waypoints?: { location: Coord }[] } | undefined;
    for (const base of CAR) {
      try {
        json = await getJson(`${base}/${path}?overview=full&geometries=geojson`);
        if (json?.code === "Ok") break;
      } catch (e) {
        console.warn("route failed", (e as Error).message);
      }
    }
    const r = json?.routes?.[0];
    if (!r) throw new UserFacingError("Für diese Strecke wurde keine Autoroute gefunden.");
    return {
      coords: r.geometry.coordinates,
      durationSec: r.duration,
      distanceM: r.distance,
      legDurationsSec: r.legs.map((l) => l.duration),
      waypoints: (json!.waypoints ?? []).map((w) => ({ lon: w.location[0], lat: w.location[1] })),
    };
  });
}

async function table(points: LatLon[], profile: "car" | "foot", sources: number[], destinations: number[]): Promise<TableResult> {
  const path = points.map(fmt).join(";");
  const qs = `sources=${sources.join(";")}&destinations=${destinations.join(";")}&annotations=duration,distance`;
  const urls =
    profile === "car"
      ? [`https://router.project-osrm.org/table/v1/driving/${path}?${qs}`, `https://routing.openstreetmap.de/routed-car/table/v1/driving/${path}?${qs}`]
      : [`https://routing.openstreetmap.de/routed-foot/table/v1/foot/${path}?${qs}`];
  return cached(`tb:${profile}:${hash(path + qs)}`, 24 * 3600, async () => {
    for (const url of urls) {
      try {
        const json = await getJson(url, undefined, profile === "foot" ? 10000 : 20000);
        if (json.code === "Ok") return { durations: json.durations, distances: json.distances };
      } catch (e) {
        console.warn("table failed", (e as Error).message);
      }
    }
    throw new UserFacingError("Die Routenberechnung ist gerade nicht erreichbar.");
  });
}

export const realServices: Services = { route, table, overpass };

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: Record<string, string | undefined>;
};

function photonToPlace(f: PhotonFeature): Place {
  const p = f.properties;
  const street = p.street ? `${p.street}${p.housenumber ? " " + p.housenumber : ""}` : undefined;
  const label = p.name || street || p.city || "Ort";
  const sub = [p.name ? street : undefined, p.postcode && p.city ? `${p.postcode} ${p.city}` : p.city, p.country !== "Deutschland" ? p.country : undefined]
    .filter((x) => x && x !== label)
    .join(", ");
  return { label, sub: sub || undefined, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
}

export async function geocode(q: string, near?: LatLon): Promise<Place[]> {
  const params = new URLSearchParams({ q, limit: "6", lang: "de" });
  if (near) {
    params.set("lat", near.lat.toFixed(3));
    params.set("lon", near.lon.toFixed(3));
  }
  return cached(`gc:${hash(params.toString())}`, 7 * 24 * 3600, async () => {
    const json = await getJson(`https://photon.komoot.io/api/?${params}`, undefined, 8000);
    return (json.features as PhotonFeature[]).map(photonToPlace);
  });
}

export async function reverse(p: LatLon): Promise<Place | undefined> {
  const params = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), lang: "de", limit: "1" });
  const json = await getJson(`https://photon.komoot.io/reverse?${params}`, undefined, 8000);
  const f = (json.features as PhotonFeature[])[0];
  return f ? { ...photonToPlace(f), lat: p.lat, lon: p.lon } : undefined;
}
