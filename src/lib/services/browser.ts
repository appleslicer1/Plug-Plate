import { UserFacingError } from "../errors";
import { googlePlacesEnabled, GooglePlaceLookupError } from "../google-place-client";
import type { OsmElement } from "../osm";
import type { RouteResult, Services, TableResult } from "../planner";
import { encodePolyline, type Coord } from "../geo";
import type { Cuisine, Diet, LatLon, Restaurant } from "../types";

const OVERPASS_DIRECT = "https://overpass-api.de/api/interpreter";
const memory = new Map<string, OsmElement[]>();

async function api<T>(path: string, body: unknown, timeoutMs = 30000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new UserFacingError(navigator.onLine ? "Der Server antwortet gerade nicht." : "Keine Internetverbindung.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new UserFacingError(json.error ?? "Da ist etwas schiefgelaufen.");
  return json as T;
}

/**
 * Ask Overpass through our server first: it caches results and answers in about a second, while
 * overpass-api.de often rejects or stalls requests from phones. Direct access is only the fallback.
 */
async function overpass(query: string): Promise<OsmElement[]> {
  const hit = memory.get(query);
  if (hit) return hit;
  let elements: OsmElement[];
  try {
    elements = (await api<{ elements: OsmElement[] }>("/api/overpass", { query }, 30000)).elements;
  } catch (e) {
    elements = await overpassDirect(query).catch(() => {
      throw e;
    });
  }
  if (memory.size > 30) memory.delete(memory.keys().next().value!);
  memory.set(query, elements);
  return elements;
}

async function overpassDirect(query: string): Promise<OsmElement[]> {
  const res = await fetch(OVERPASS_DIRECT, {
    method: "POST",
    body: new URLSearchParams({ data: query }),
    // overpass-api.de rejects requests that carry a Referer header (HTTP 406).
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(20000),
  });
  const json = res.ok ? await res.json() : undefined;
  if (!Array.isArray(json?.elements) || /runtime error|timed out/i.test(json.remark ?? "")) throw new Error("overpass");
  return json.elements;
}

// In-memory only: Google content must not be stored permanently.
const googleMemory = new Map<string, Restaurant[]>();

async function googleSearch(payload: Record<string, unknown>): Promise<Restaurant[]> {
  const key = JSON.stringify(payload);
  const hit = googleMemory.get(key);
  if (hit) return hit;
  let res: Response;
  try {
    res = await fetch("/api/google-restaurants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: key,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new GooglePlaceLookupError(navigator.onLine ? "Google Maps antwortet gerade nicht." : "Du bist offline.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body?.restaurants)) {
    throw new GooglePlaceLookupError(body?.error ?? "Google Maps antwortet gerade nicht.", body?.code);
  }
  if (googleMemory.size > 20) googleMemory.delete(googleMemory.keys().next().value!);
  googleMemory.set(key, body.restaurants);
  return body.restaurants;
}

export const browserServices: Services = {
  route: (points: LatLon[]) => api<RouteResult>("/api/osrm", { kind: "route", points }),
  table: (points, profile, sources, destinations) =>
    api<TableResult>("/api/osrm", { kind: "table", points, profile, sources, destinations }),
  overpass,
  ...(googlePlacesEnabled
    ? {
        googleRestaurants: (centers: LatLon[], radius: number, cuisines: Cuisine[], diets: Diet[] = [], excluded: Cuisine[] = [], specialtyCoffee = false) =>
          googleSearch({ centers, radius, cuisines, diets, ...(excluded.length ? { excluded } : {}), ...(specialtyCoffee ? { specialtyCoffee } : {}) }),
        googleRestaurantsAlongRoute: (route: Coord[], cuisines: Cuisine[], diets: Diet[] = [], specialtyCoffee = false) =>
          googleSearch({ polyline: encodePolyline(route), cuisines, diets, ...(specialtyCoffee ? { specialtyCoffee } : {}) }),
      }
    : {}),
};
