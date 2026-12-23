import { UserFacingError } from "../errors";
import type { OsmElement } from "../osm";
import type { RouteResult, Services, TableResult } from "../planner";
import type { LatLon } from "../types";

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

/** Ask Overpass from the device first: every phone has its own rate limit, unlike a shared server IP. */
async function overpass(query: string): Promise<OsmElement[]> {
  const hit = memory.get(query);
  if (hit) return hit;
  let elements: OsmElement[] | undefined;
  for (let attempt = 0; attempt < 3 && !elements; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1200 * attempt));
    try {
      const res = await fetch(OVERPASS_DIRECT, {
        method: "POST",
        body: new URLSearchParams({ data: query }),
        // overpass-api.de rejects requests that carry a Referer header (HTTP 406).
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.elements) && !/runtime error|timed out/i.test(json.remark ?? "")) elements = json.elements;
      }
    } catch {}
  }
  elements ??= (await api<{ elements: OsmElement[] }>("/api/overpass", { query }, 60000)).elements;
  if (memory.size > 30) memory.delete(memory.keys().next().value!);
  memory.set(query, elements);
  return elements;
}

export const browserServices: Services = {
  route: (points: LatLon[]) => api<RouteResult>("/api/osrm", { kind: "route", points }),
  table: (points, profile, sources, destinations) =>
    api<TableResult>("/api/osrm", { kind: "table", points, profile, sources, destinations }),
  overpass,
};
