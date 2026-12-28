import { haversine, nearestIndex, samplePolyline, thin, type Coord } from "./geo";
import { computeVisit, evaluateOpening, fmtTime, latestDeparture } from "./hours";
import { parseRestaurant, parseStation, type OsmElement } from "./osm";
import { effort } from "./rank";
import { AC_POWER_OPTIONS, POWER_OPTIONS, powerSummary, onlyCafesChosen } from "./settings";

export { effort, sortCandidates } from "./rank";
import type {
  Candidate,
  ChargingStation,
  Cuisine,
  Diet,
  EmptyReason,
  FilterSettings,
  LatLon,
  OpenState,
  PlanEvent,
  PlanRequest,
  Restaurant,
} from "./types";

export type RouteResult = {
  coords: Coord[];
  durationSec: number;
  distanceM: number;
  legDurationsSec: number[];
  legDistancesM?: number[];
  /** Snapped locations of all route points (start, waypoints, destination). */
  waypoints: LatLon[];
};

export type TableResult = { durations: (number | null)[][]; distances?: (number | null)[][] };

/** External data sources behind an interface so they can be mocked. */
export interface Services {
  route(points: LatLon[]): Promise<RouteResult>;
  table(points: LatLon[], profile: "car" | "foot", sources: number[], destinations: number[]): Promise<TableResult>;
  overpass(query: string): Promise<OsmElement[]>;
  /** Restaurants from Google Places; when missing or failing, OpenStreetMap is used. */
  googleRestaurants?(centers: LatLon[], radiusM: number, cuisines: Cuisine[], diets?: Diet[], excluded?: Cuisine[], specialtyCoffee?: boolean): Promise<Restaurant[]>;
  /** Restaurants of the chosen cuisines anywhere along the route (Google "search along route"). */
  googleRestaurantsAlongRoute?(route: Coord[], cuisines: Cuisine[], diets?: Diet[], specialtyCoffee?: boolean): Promise<Restaurant[]>;
}

export const MAX_STATIONS = 60;
const MAX_TABLE_COORDS = 100;
const MAX_RESTAURANTS_PER_STATION = 25;
const WALK_DETOUR_FACTOR = 1.3;
const WALK_SPEED_MPS = 1.3;
export const GOOGLE_MAX_CENTERS = 8;
const GOOGLE_CLUSTER_M = 200;
const ROUTE_POLYLINE_POINTS = 120;
const ROUTE_MAX_CUISINES = 2;
// Google returns at most 20 places per call, so sections must be short enough to cover all good inns.
// The "precise" search (user asked for more) uses shorter sections and more calls.
const ROUTE_SECTION_M = { normal: 30000, precise: 12000 };
const ROUTE_MAX_CALLS = { normal: 8, precise: 20 };
const NEARBY_PER_CALL = 8;

/** Splits a route into short, slightly overlapping sections, skipping the very start and end of long trips. */
export function routeSections(coords: Coord[], distanceM: number, max = ROUTE_MAX_CALLS.normal, sectionM = ROUTE_SECTION_M.normal): Coord[][] {
  const n = Math.min(max, Math.max(1, Math.round(distanceM / sectionM)));
  if (n === 1) return [thin(coords, ROUTE_POLYLINE_POINTS)];
  const size = 0.9 / n;
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((0.05 + (i - 0.15) * size) * coords.length);
    const b = Math.ceil((0.05 + (i + 1.15) * size) * coords.length);
    return thin(coords.slice(Math.max(0, a), Math.min(coords.length, b)), ROUTE_POLYLINE_POINTS);
  });
}

const SOCKET_TAG: Record<string, string> = {
  ccs2: "socket:type2_combo",
  type2: "socket:type2",
  chademo: "socket:chademo",
};

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

export function stationQuery(settings: FilterSettings, area: string): string {
  const parts = settings.connectors.map((c) => `nwr["amenity"="charging_station"]["${SOCKET_TAG[c]}"](${area});`);
  return `[out:json][timeout:25];(${parts.join("")});out center tags;`;
}

export function restaurantQuery(stations: LatLon[], radiusM: number): string {
  const parts = stations.map(
    (s) => `nwr["amenity"~"^(restaurant|fast_food|cafe)$"]["name"](around:${radiusM},${r5(s.lat)},${r5(s.lon)});`,
  );
  return `[out:json][timeout:25];(${parts.join("")});out center tags;`;
}

/**
 * Groups nearby chargers so one Google search covers them (search radius grows by the cluster size).
 * Chargers are expected sorted by detour. To cap costs only `max` clusters are searched: the best one
 * per section of the trip first (so long routes are covered end to end), then the remaining best ones.
 */
export function googleCenters(stations: (LatLon & { driveMin?: number })[], max = GOOGLE_MAX_CENTERS): LatLon[] {
  const clusters: (LatLon & { driveMin?: number })[] = [];
  for (const s of stations) if (!clusters.some((c) => haversine(c, s) <= GOOGLE_CLUSTER_M)) clusters.push(s);
  const span = Math.max(0, ...clusters.map((c) => c.driveMin ?? 0));
  const picked = new Set<number>();
  if (span > 0) {
    const sections = new Map<number, number>();
    clusters.forEach((c, i) => {
      const section = Math.min(max - 1, Math.floor(((c.driveMin ?? 0) / span) * max));
      if (!sections.has(section)) sections.set(section, i);
    });
    sections.forEach((i) => picked.add(i));
  }
  for (let i = 0; i < clusters.length && picked.size < max; i++) picked.add(i);
  return [...picked].sort((a, b) => a - b).map((i) => ({ lat: clusters[i].lat, lon: clusters[i].lon }));
}

const googleMessage = (e: unknown) => (e instanceof Error && e.message ? e.message : "Google Maps ist gerade nicht erreichbar.");

/**
 * Accepts a charger if one selected plug reaches its minimum (AC for Typ 2, DC otherwise).
 * Unknown DC power counts as fast; unknown AC power only passes the lowest AC minimum.
 */
export function stationMatches(s: ChargingStation, settings: FilterSettings): boolean {
  const hasDC = s.connectors.some((c) => c !== "type2");
  return s.connectors.some((c) => {
    if (!settings.connectors.includes(c)) return false;
    const ac = c === "type2";
    const min = ac ? settings.minAcPowerKW : settings.minChargerPowerKW;
    // A station-wide max belongs to the DC plug when there is one, so it says nothing about Typ 2 there.
    const power = s.powerKW?.[c] ?? (ac && hasDC ? undefined : s.maxPowerKW);
    if (power !== undefined) return power >= min;
    return !ac || min <= AC_POWER_OPTIONS[0];
  });
}

/** A chosen cuisine matches; with "Café" and specialty coffee only, a café must be a specialty coffee place. */
const cuisineChosen = (c: Cuisine, r: Restaurant, s: FilterSettings) =>
  s.cuisines.includes(c) && (c !== "cafe" || !s.specialtyCoffee || !!r.specialtyCoffee);

/** Cuisine must match if chosen and none may be excluded. Diets only exclude places that explicitly say "no" (spec 8.2). */
export function restaurantMatches(r: Restaurant, settings: FilterSettings): boolean {
  if (settings.excludedCuisines.some((c) => r.cuisines.includes(c))) return false;
  if (settings.cuisines.length && !r.cuisines.some((c) => cuisineChosen(c, r, settings))) return false;
  if (settings.diets.some((d) => r.dietsNo.includes(d))) return false;
  if (settings.minRating > 0 && r.google && (r.google.rating ?? 0) < settings.minRating) return false;
  return true;
}

export function emptyReason(code: EmptyReason["code"], s: FilterSettings, nearby: boolean): EmptyReason {
  switch (code) {
    case "noStations":
      return {
        code,
        message: `Keine Ladesäule mit ${powerSummary(s)} ${nearby ? "in deiner Nähe" : "an deiner Strecke"} gefunden.`,
        suggestion:
          s.minChargerPowerKW > POWER_OPTIONS[0] || s.minAcPowerKW > AC_POWER_OPTIONS[0]
            ? { label: "Auch langsamere Säulen zeigen", patch: { minChargerPowerKW: POWER_OPTIONS[0], minAcPowerKW: AC_POWER_OPTIONS[0] } }
            : !s.connectors.includes("type2")
              ? { label: "Auch Typ 2 (AC) zeigen", patch: { connectors: [...s.connectors, "type2"] } }
              : s.maxDetourMinutes < 60
              ? { label: `Umweg gesamt auf ${Math.min(60, s.maxDetourMinutes + 10)} min erhöhen`, patch: { maxDetourMinutes: Math.min(60, s.maxDetourMinutes + 10) } }
              : undefined,
      };
    case "noStationsInDetour": {
      const next = Math.min(60, s.maxDetourMinutes + 10);
      return {
        code,
        message: `Alle passenden Ladesäulen sind mehr als ${s.maxDetourMinutes} min ${nearby ? "entfernt" : "Umweg gesamt"}.`,
        suggestion: s.maxDetourMinutes < 60 ? { label: `${next} min erlauben`, patch: { maxDetourMinutes: next } } : undefined,
      };
    }
    case "noRestaurants": {
      const cafes = onlyCafesChosen(s.cuisines);
      return {
        code,
        message: `Kein ${cafes ? "Café" : "Restaurant"} in ${s.maxWalkMeters} m Fußweg rund um die Ladesäulen.`,
      };
    }
    case "filtered": {
      const cafes = onlyCafesChosen(s.cuisines);
      const place = cafes ? "Café" : "Restaurant";
      return {
        code,
        message: s.minRating > 0
          ? `Kein ${place} passt zu deiner Küche, Ernährung oder Mindestbewertung.`
          : `Kein ${place} passt zu deiner Küche oder Ernährung.`,
        suggestion: { label: cafes ? "Alle Cafés zeigen" : "Alle Restaurants zeigen", patch: { cuisines: [], excludedCuisines: [], diets: [], minRating: 0, specialtyCoffee: false } },
      };
    }
    case "closed": {
      const cafes = onlyCafesChosen(s.cuisines);
      return {
        code,
        message: cafes ? "Zu deiner Besuchszeit sind alle Cafés in der Nähe geschlossen." : "Zu deiner Essenszeit ist alles in der Nähe geschlossen.",
        suggestion: { label: "Geschlossene trotzdem zeigen", patch: { requireOpenAtVisit: false } },
      };
    }
    case "tooLate":
      return {
        code,
        message: onlyCafesChosen(s.cuisines)
          ? "Für diese Besuchszeit müsstest du schon losgefahren sein. Wähle eine spätere Zeit."
          : "Für diese Essenszeit müsstest du schon losgefahren sein. Wähle eine spätere Zeit.",
      };
  }
}

type StationWithDrive = ChargingStation & { detourMin: number; driveMin: number; driveM?: number; routeLegIndex?: number };

/**
 * Core algorithm (spec section 4). Yields events so the UI can show the route
 * and first hits while the rest is still being computed.
 */
export async function* plan(req: PlanRequest, svc: Services, now = new Date()): AsyncGenerator<PlanEvent> {
  const s = req.settings;
  // Specialty coffee only applies when cafés are chosen; it also asks Google for the review texts.
  const specialtyCoffee = s.specialtyCoffee && s.cuisines.includes("cafe");
  const nearby = !req.destination;
  const points: LatLon[] = [req.start, ...(req.waypoints ?? []).slice(0, 2), ...(req.destination ? [req.destination] : [])];

  // 1. Base route
  let route: RouteResult | undefined;
  if (!nearby) {
    route = await svc.route(points);
    yield { type: "route", route: { coords: thin(route.coords, 1500), durationSec: route.durationSec, distanceM: route.distanceM } };
  }

  // 2. Charging stations along the route (or around the start)
  yield { type: "progress", step: "Ladesäulen suchen" };
  let area: string;
  let radius: number;
  if (route) {
    radius = Math.min(10000, Math.max(1000, s.maxDetourMinutes * 400));
    const step = Math.max(5000, route.distanceM / 150);
    const line = samplePolyline(route.coords, route.distanceM < 20000 ? 1000 : step);
    area = `around:${radius},${line.map((c) => `${r5(c[1])},${r5(c[0])}`).join(",")}`;
  } else {
    radius = Math.min(25000, Math.max(2000, Math.max(5, s.maxDetourMinutes) * 800));
    area = `around:${radius},${r5(req.start.lat)},${r5(req.start.lon)}`;
  }
  // With a cuisine chosen, search the restaurants along the route first (in parallel to the chargers)
  // and only keep chargers within walking distance of them. This needs no Google calls around chargers.
  const mode = req.precise ? "precise" : "normal";
  let googleFailed: string | undefined;
  let alongSearch: Promise<Restaurant[]> = Promise.resolve([]);
  if (route && s.cuisines.length && svc.googleRestaurantsAlongRoute) {
    const search = svc.googleRestaurantsAlongRoute.bind(svc);
    const cuisines = s.cuisines.slice(0, ROUTE_MAX_CUISINES);
    const sectionsFor = (calls: number) => routeSections(route.coords, route.distanceM, Math.floor(calls / cuisines.length), ROUTE_SECTION_M[mode]);
    // Google favours the big cities at both ends, so long routes are searched in sections.
    const plain = sectionsFor(ROUTE_MAX_CALLS[mode]).map((part) => search(part, cuisines, [], specialtyCoffee));
    // A diet search only adds places: its keyword must not replace the cuisine query, because Google's 20 results
    // per section would then be ranked by the diet and cuisine places near chargers would drop out.
    const diet = s.diets.length
      ? sectionsFor(ROUTE_MAX_CALLS[mode] / 2).map((part) => search(part, cuisines, s.diets, specialtyCoffee).catch(() => []))
      : [];
    // Diet results come first, so a place found twice keeps its diet details.
    alongSearch = Promise.all([...diet, ...plain]).then(
      (parts) => parts.flat().filter((r) => restaurantMatches(r, s)),
      (e) => {
        googleFailed = googleMessage(e);
        return [];
      },
    );
  }

  const seen = new Set<string>();
  let stations = (await svc.overpass(stationQuery(s, area)))
    .map(parseStation)
    .filter((x): x is ChargingStation => !!x && !seen.has(x.id) && !!seen.add(x.id))
    .filter((x) => stationMatches(x, s));

  if (stations.length === 0) {
    yield { type: "empty", reason: emptyReason("noStations", s, nearby) };
    yield { type: "done" };
    return;
  }

  const along = await alongSearch;

  // Coarse prefilter: straight-line distance to the route.
  const routeThin = route ? thin(route.coords, 2000) : [];
  const withDist = stations
    .map((st) => ({ st, dist: route ? nearestIndex(routeThin, st).distance : haversine(req.start, st) }))
    .filter((x) => x.dist <= radius * 1.2);
  const nearAlong = withDist.filter((x) => along.some((r) => haversine(r, x.st) <= s.maxWalkMeters));
  // Restaurant-first only works if the chosen places have a charger nearby; otherwise search around chargers.
  const restaurantFirst = nearAlong.length > 0;
  stations = (restaurantFirst ? nearAlong : withDist)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, MAX_STATIONS)
    .map((x) => x.st);

  // 3. Exact detour via one routing table call (spec 4.5).
  yield { type: "progress", step: "Umwege berechnen" };
  let withDrive: StationWithDrive[] = [];
  if (route) {
    const legPts = route.waypoints;
    const idx = legPts.map((p) => nearestIndex(route.coords, p).index);
    const all = [...legPts, ...stations];
    const ids = all.map((_, i) => i);
    const t = await svc.table(all, "car", ids, ids);
    const n = legPts.length;
    stations.forEach((st, j) => {
      const si = n + j;
      const ci = nearestIndex(route.coords, st).index;
      let leg = 0;
      while (leg < n - 2 && ci > idx[leg + 1]) leg++;
      const toS = t.durations[leg]?.[si];
      const fromS = t.durations[si]?.[leg + 1];
      if (toS == null || fromS == null) return;
      const legDur = route.legDurationsSec[leg] ?? 0;
      const before = route.legDurationsSec.slice(0, leg).reduce((a, b) => a + b, 0);
      const toM = t.distances?.[leg]?.[si];
      const beforeM = route.legDistancesM
        ? route.legDistancesM.slice(0, leg).reduce((a, b) => a + b, 0)
        : route.durationSec > 0
          ? (route.distanceM * before) / route.durationSec
          : 0;
      withDrive.push({
        ...st,
        detourMin: Math.max(0, Math.round((toS + fromS - legDur) / 60)),
        driveMin: Math.round((before + toS) / 60),
        driveM: toM == null ? undefined : beforeM + toM,
        routeLegIndex: leg,
      });
    });
    withDrive = withDrive.filter((x) => x.detourMin <= s.maxDetourMinutes);
  } else {
    const t = await svc.table([req.start, ...stations], "car", [0], stations.map((_, i) => i + 1));
    stations.forEach((st, j) => {
      const d = t.durations[0]?.[j];
      if (d == null) return;
      const m = Math.round(d / 60);
      withDrive.push({ ...st, detourMin: m, driveMin: m, driveM: t.distances?.[0]?.[j] ?? undefined });
    });
    withDrive = withDrive.filter((x) => x.detourMin <= Math.max(5, s.maxDetourMinutes));
  }

  if (withDrive.length === 0) {
    yield { type: "empty", reason: emptyReason("noStationsInDetour", s, nearby) };
    yield { type: "done" };
    return;
  }
  withDrive.sort((a, b) => a.detourMin - b.detourMin);
  yield { type: "stations", stations: withDrive };

  // 4. Restaurants within walking radius of the remaining chargers.
  yield { type: "progress", step: onlyCafesChosen(s.cuisines) ? "Cafés suchen" : "Restaurants suchen" };
  let restaurants: Restaurant[] | undefined = restaurantFirst ? [] : undefined;
  if (svc.googleRestaurants && !googleFailed && !restaurantFirst) {
    try {
      const nearbySearch = svc.googleRestaurants.bind(svc);
      const centers = googleCenters(withDrive, req.precise ? GOOGLE_MAX_CENTERS * 2 : GOOGLE_MAX_CENTERS);
      const chunks = Array.from({ length: Math.ceil(centers.length / NEARBY_PER_CALL) }, (_, i) =>
        centers.slice(i * NEARBY_PER_CALL, (i + 1) * NEARBY_PER_CALL),
      );
      restaurants = (
        await Promise.all(chunks.map((c) => nearbySearch(c, s.maxWalkMeters + GOOGLE_CLUSTER_M, s.cuisines, s.diets, s.excludedCuisines, specialtyCoffee)))
      ).flat();
    } catch (e) {
      googleFailed = googleMessage(e);
    }
  }
  if (googleFailed) {
    yield { type: "notice", message: `${googleFailed} ${onlyCafesChosen(s.cuisines) ? "Cafés" : "Restaurants"} kommen deshalb aus OpenStreetMap.` };
  }
  if (!restaurants) {
    restaurants = (await svc.overpass(restaurantQuery(withDrive, s.maxWalkMeters))).flatMap((el) => parseRestaurant(el) ?? []);
  }
  const rSeen = new Set<string>();
  restaurants = [...along, ...restaurants].filter((x) => !rSeen.has(x.id) && !!rSeen.add(x.id));
  if (restaurants.length === 0) {
    yield { type: "empty", reason: emptyReason("noRestaurants", s, nearby) };
    yield { type: "done" };
    return;
  }
  const matching = restaurants.filter((r) => restaurantMatches(r, s));
  if (matching.length === 0) {
    yield { type: "empty", reason: emptyReason("filtered", s, nearby) };
    yield { type: "done" };
    return;
  }

  // 5. Verify walking distance and stream results per charger.
  yield { type: "progress", step: "Fußwege prüfen" };
  const departure = req.departure ? new Date(req.departure) : now;
  const mealTime = req.mealTime ? new Date(req.mealTime) : undefined;
  const best = new Map<string, Candidate>();
  const counts = { total: 0, closed: 0, tooLate: 0 };

  const buildCandidate = (st: StationWithDrive, r: Restaurant, walkM: number, walkSec: number, estimated: boolean) => {
    const walkMinutes = Math.max(1, Math.ceil(walkSec / 60));
    let visit = computeVisit(departure, st.driveMin, walkMinutes);
    let departureLatest: string | undefined;
    if (mealTime) {
      const dep = latestDeparture(mealTime, st.driveMin, walkMinutes);
      if (dep.getTime() < now.getTime() - 2 * 60000) {
        counts.tooLate++;
        return undefined;
      }
      departureLatest = fmtTime(dep);
      visit = computeVisit(dep, st.driveMin, walkMinutes);
    }
    // Opening hours are only looked at when closed places are hidden; otherwise they are not evaluated at all.
    const openState: OpenState = s.requireOpenAtVisit
      ? evaluateOpening(r.openingHours, visit.visitStart, s.openingBufferMinutes)
      : { kind: "notChecked" };
    if (openState.kind === "closed" || openState.kind === "closingSoon") {
      counts.closed++;
      return undefined;
    }
    const { detourMin, driveMin, driveM, routeLegIndex, ...station } = st;
    const c: Candidate = {
      id: `${r.id}@${st.id}`,
      station,
      restaurant: r,
      detourMinutes: detourMin,
      driveToStationMinutes: driveMin,
      driveToStationMeters: driveM === undefined ? undefined : Math.round(driveM),
      routeLegIndex,
      walkMeters: Math.round(walkM / 10) * 10,
      walkMinutes,
      walkEstimated: estimated,
      arriveStation: fmtTime(visit.arriveStation),
      visitStart: fmtTime(visit.visitStart),
      departureLatest,
      openState,
    };
    return c;
  };

  // Pair each charger with nearby matching restaurants (straight line first).
  const pairs = withDrive
    .map((st) => ({
      st,
      near: matching
        .map((r) => ({ r, d: haversine(st, r) }))
        .filter((x) => x.d <= s.maxWalkMeters)
        .sort((a, b) => a.d - b.d)
        .slice(0, MAX_RESTAURANTS_PER_STATION),
    }))
    .filter((p) => p.near.length > 0);

  // One batched walking table for the best chargers; public routers throttle parallel calls.
  const coords: LatLon[] = [];
  const index = new Map<string, number>();
  const add = (key: string, p: LatLon) => {
    if (!index.has(key)) {
      index.set(key, coords.length);
      coords.push(p);
    }
  };
  for (const p of pairs) {
    const extra = 1 + p.near.filter((x) => !index.has(`r:${x.r.id}`)).length;
    if (coords.length + extra > MAX_TABLE_COORDS) break;
    add(`s:${p.st.id}`, p.st);
    p.near.forEach((x) => add(`r:${x.r.id}`, x.r));
  }
  const srcKeys = [...index.keys()].filter((k) => k.startsWith("s:"));
  const dstKeys = [...index.keys()].filter((k) => k.startsWith("r:"));
  let walkTable: TableResult | undefined;
  if (srcKeys.length) {
    try {
      walkTable = await svc.table(
        coords,
        "foot",
        srcKeys.map((k) => index.get(k)!),
        dstKeys.map((k) => index.get(k)!),
      );
    } catch {
      walkTable = undefined;
    }
  }
  const walkOf = (st: ChargingStation, r: Restaurant, straight: number) => {
    const row = srcKeys.indexOf(`s:${st.id}`);
    const col = dstKeys.indexOf(`r:${r.id}`);
    const sec = walkTable && row >= 0 && col >= 0 ? walkTable.durations[row]?.[col] : null;
    if (sec == null) {
      const m = straight * WALK_DETOUR_FACTOR;
      return { m, sec: m / WALK_SPEED_MPS, est: true };
    }
    const m = walkTable?.distances?.[row]?.[col];
    return { m: m ?? sec * WALK_SPEED_MPS, sec, est: false };
  };

  let sent = 0;
  for (const { st, near } of pairs) {
    const batch: Candidate[] = [];
    for (const x of near) {
      const w = walkOf(st, x.r, x.d);
      if (w.m > s.maxWalkMeters) continue;
      counts.total++;
      const c = buildCandidate(st, x.r, w.m, w.sec, w.est);
      if (!c) continue;
      const prev = best.get(x.r.id);
      if (prev && effort(prev) <= effort(c)) continue;
      best.set(x.r.id, c);
      batch.push(c);
    }
    if (batch.length) {
      sent += batch.length;
      yield { type: "candidates", candidates: batch };
    }
  }

  if (sent === 0) {
    const code = counts.total === 0 ? "noRestaurants" : counts.tooLate >= counts.closed ? "tooLate" : "closed";
    yield { type: "empty", reason: emptyReason(code, s, nearby) };
  }
  yield { type: "done" };
}
