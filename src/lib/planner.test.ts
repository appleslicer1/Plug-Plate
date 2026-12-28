import { describe, expect, it, vi } from "vitest";
import { haversine } from "./geo";
import type { OsmElement } from "./osm";
import { emptyReason, googleCenters, MAX_STATIONS, plan, restaurantMatches, routeSections, sortCandidates, stationMatches, type Services } from "./planner";
import { DEFAULT_SETTINGS } from "./settings";
import type { Candidate, ConnectorType, FilterSettings, LatLon, PlanEvent, Restaurant } from "./types";

const A = { lat: 51.0, lon: 12.0, label: "A" };
const B = { lat: 51.0, lon: 12.5, label: "B" };
const NOW = new Date("2026-12-17T11:00:00Z"); // Thu 12:00 Berlin

const CAR_MPS = 25;
const FOOT_MPS = 1.3;

function mock(stations: OsmElement[], restaurants: OsmElement[]): Services {
  return {
    async route(points: LatLon[]) {
      const coords = Array.from({ length: 51 }, (_, i) => [12 + i * 0.01, 51] as [number, number]);
      const distances = points.slice(1).map((p, i) => haversine(points[i], p));
      const dist = distances.reduce((a, b) => a + b, 0);
      return { coords, distanceM: dist, durationSec: dist / CAR_MPS, legDurationsSec: distances.map((d) => d / CAR_MPS), waypoints: points };
    },
    async table(points, profile, sources, destinations) {
      const v = profile === "car" ? CAR_MPS : FOOT_MPS;
      const m = sources.map((s) => destinations.map((d) => haversine(points[s], points[d]) * (profile === "foot" ? 1.1 : 1)));
      return { distances: m, durations: m.map((row) => row.map((x) => x / v)) };
    },
    async overpass(q) {
      return q.includes("charging_station") ? stations : restaurants;
    },
  };
}

const station = (id: number, lat: number, lon: number, extra: Record<string, string> = {}): OsmElement => ({
  type: "node",
  id,
  lat,
  lon,
  tags: { amenity: "charging_station", "socket:type2_combo": "2", "socket:type2_combo:output": "150 kW", ...extra },
});
const resto = (id: number, lat: number, lon: number, tags: Record<string, string> = {}): OsmElement => ({
  type: "node",
  id,
  lat,
  lon,
  tags: { amenity: "restaurant", name: `R${id}`, cuisine: "italian", opening_hours: "Mo-Su 11:00-23:00", ...tags },
});

async function run(stations: OsmElement[], restaurants: OsmElement[], patch: Partial<FilterSettings> = {}, extra = {}) {
  const events: PlanEvent[] = [];
  for await (const e of plan({ start: A, destination: B, settings: { ...DEFAULT_SETTINGS, ...patch }, ...extra }, mock(stations, restaurants), NOW))
    events.push(e);
  const candidates = events.flatMap((e) => (e.type === "candidates" ? e.candidates : []));
  const empty = events.find((e) => e.type === "empty");
  return { events, candidates, empty: empty?.type === "empty" ? empty.reason : undefined };
}

// Station right on the route at km ~17, restaurant ~110 m north of it.
const S1 = station(1, 51.0, 12.25);
const R_NEAR = resto(10, 51.001, 12.25);

describe("plan", () => {
  it("streams route first and finds a candidate with times", async () => {
    const { events, candidates } = await run([S1], [R_NEAR]);
    expect(events[0].type).toBe("route");
    expect(events.at(-1)?.type).toBe("done");
    expect(candidates).toHaveLength(1);
    const c = candidates[0];
    expect(c.restaurant.name).toBe("R10");
    expect(c.detourMinutes).toBe(0);
    expect(c.driveToStationMeters).toBe(Math.round(haversine(A, { lat: 51.0, lon: 12.25 })));
    expect(c.walkMeters).toBeGreaterThan(100);
    expect(c.walkMeters).toBeLessThanOrEqual(300);
    expect(c.walkMinutes).toBe(2);
    expect(c.arriveStation).toBe("12:12");
    expect(c.visitStart).toBe("12:14");
    expect(c).not.toHaveProperty("chargeEnd");
    expect(c.openState).toMatchObject({ kind: "open", closesAt: "23:00" });
  });

  it("reports the leg where the charger belongs for external navigation", async () => {
    const waypoints = [{ lat: 51, lon: 12.1, label: "Davor" }, { lat: 51, lon: 12.4, label: "Danach" }];
    const { candidates } = await run([S1], [R_NEAR], {}, { waypoints });
    expect(candidates[0]?.routeLegIndex).toBe(1);
  });

  it("excludes restaurants beyond the walking limit", async () => {
    const { candidates, empty } = await run([S1], [resto(11, 51.004, 12.25)]); // ~450 m
    expect(candidates).toHaveLength(0);
    expect(empty?.code).toBe("noRestaurants");
  });

  it("hides closed restaurants or only marks them, depending on the setting", async () => {
    const closed = resto(12, 51.001, 12.2501, { opening_hours: "Mo-Su 18:00-22:00" });
    const hidden = await run([S1], [closed]);
    expect(hidden.candidates).toHaveLength(0);
    expect(hidden.empty?.code).toBe("closed");
    const marked = await run([S1], [closed], { requireOpenAtVisit: false });
    expect(marked.candidates[0].openState).toEqual({ kind: "notChecked" });
  });

  it("keeps restaurants with unknown opening hours", async () => {
    const { candidates } = await run([S1], [resto(13, 51.001, 12.25, { opening_hours: "" })]);
    expect(candidates[0].openState.kind).toBe("unknown");
  });

  it("only includes temporarily closed restaurants when the opening filter is off", async () => {
    const closedDown = resto(14, 51.001, 12.25, { "disused:amenity": "restaurant" });
    const closedToday = resto(15, 51.001, 12.25, { opening_hours: "Th off; Fr-We 11:00-23:00" });
    const { candidates } = await run([S1], [closedDown, closedToday], { requireOpenAtVisit: false });
    expect(candidates.map((c) => c.restaurant.name)).toEqual(["R15"]);
    expect(candidates[0].openState.kind).toBe("notChecked");
  });

  it("explains when no charger matches the plug type", async () => {
    const { empty } = await run([station(2, 51, 12.25, { "socket:type2_combo": "no", "socket:type2": "2" })], [R_NEAR]);
    expect(empty?.code).toBe("noStations");
    expect(empty?.suggestion?.patch).toEqual({ connectors: ["ccs2", "type2"] });
  });

  it("drops chargers whose detour is too long", async () => {
    // ~8 km off the route -> about 11 min extra driving.
    const { empty } = await run([station(3, 51.07, 12.25)], [resto(14, 51.071, 12.25)], { maxDetourMinutes: 10 });
    expect(empty?.code).toBe("noStationsInDetour");
  });

  it("applies cuisine filter and diet 'no' tags but keeps unknown diets", async () => {
    const list = [
      resto(20, 51.001, 12.25, { cuisine: "burger" }),
      resto(21, 51.0005, 12.2502, { "diet:vegan": "no" }),
      resto(22, 51.0008, 12.2498),
    ];
    const { candidates } = await run([S1], list, { cuisines: ["italian"], diets: ["vegan"] });
    expect(candidates.map((c) => c.restaurant.name)).toEqual(["R22"]);
    const none = await run([S1], [list[0]], { cuisines: ["asian"] });
    expect(none.empty?.code).toBe("filtered");
  });

  it("hides excluded cuisines", async () => {
    const list = [resto(25, 51.001, 12.25, { cuisine: "burger" }), resto(26, 51.0008, 12.2498, { cuisine: "pizza" })];
    const { candidates } = await run([S1], list, { excludedCuisines: ["pizza"] });
    expect(candidates.map((c) => c.restaurant.name)).toEqual(["R25"]);
  });

  it("finds tagged fast food even when its specific cuisine is not listed", async () => {
    const burgerRestaurant = resto(23, 51.001, 12.25, { cuisine: "burger" });
    const takeaway = resto(24, 51.001, 12.25, { amenity: "fast_food", cuisine: "fish_and_chips" });
    const { candidates } = await run([S1], [burgerRestaurant, takeaway], { cuisines: ["fast_food"] });
    expect(candidates.map((c) => c.restaurant.name)).toEqual(["R24"]);
  });

  it("computes latest departure for a meal time and rejects past ones", async () => {
    const meal = new Date("2026-12-17T12:00:00Z").toISOString(); // 13:00 Berlin
    const ok = await run([S1], [R_NEAR], {}, { mealTime: meal });
    expect(ok.candidates[0].departureLatest).toBe("12:46");
    expect(ok.candidates[0].visitStart).toBe("13:00");
    const late = await run([S1], [R_NEAR], {}, { mealTime: new Date("2026-12-17T11:05:00Z").toISOString() });
    expect(late.empty?.code).toBe("tooLate");
  });
});

describe("plan with Google restaurants", () => {
  const google: Restaurant = {
    id: "google/x", name: "Gasthof Krone", lat: 51.001, lon: 12.25, cuisines: ["regional"], diets: [], dietsNo: [],
    openingHours: "Mo-Su 11:00-23:00", google: { name: "Gasthof Krone", rating: 4.2 },
  };
  const collect = async (svc: Services, patch: Partial<FilterSettings> = {}) => {
    const events: PlanEvent[] = [];
    for await (const e of plan({ start: A, destination: B, settings: { ...DEFAULT_SETTINGS, ...patch } }, svc, NOW)) events.push(e);
    return events;
  };
  const names = (events: PlanEvent[]) => events.flatMap((e) => (e.type === "candidates" ? e.candidates.map((c) => c.restaurant.name) : []));

  it("uses Google instead of OpenStreetMap and applies the minimum rating", async () => {
    const svc = { ...mock([S1], [R_NEAR]), googleRestaurants: async () => [google] };
    expect(names(await collect(svc))).toEqual(["Gasthof Krone"]);
    const events = await collect(svc, { minRating: 4.5 });
    expect(names(events)).toEqual([]);
    expect(events.find((e) => e.type === "empty")).toMatchObject({ reason: { code: "filtered" } });
  });

  it("searches the cuisine along the route first and only checks chargers next to those hits", async () => {
    const onRoute = Array.from({ length: MAX_STATIONS }, (_, i) => station(100 + i, 51.0, 12.05 + i * 0.006));
    const offRoute = station(1, 51.03, 12.25);
    const inn = { ...google, id: "google/inn", name: "Wirtshaus Schwarzer Bock", lat: 51.031, lon: 12.25 };
    const nearbySearch = vi.fn(async () => []);
    const svc = { ...mock([...onRoute, offRoute], []), googleRestaurants: nearbySearch, googleRestaurantsAlongRoute: async () => [inn] };
    const events = await collect(svc, { cuisines: ["regional"] });
    expect(names(events)).toEqual(["Wirtshaus Schwarzer Bock"]);
    const checked = events.find((e) => e.type === "stations");
    expect(checked?.type === "stations" && checked.stations.map((x) => x.lat)).toEqual([51.03]);
    expect(nearbySearch).not.toHaveBeenCalled();
  });

  it("adds diet hits to the cuisine search along the route instead of replacing it", async () => {
    const offRoute = station(1, 51.03, 12.25);
    const inn = { ...google, id: "google/inn", name: "Wirtshaus Schwarzer Bock", lat: 51.031, lon: 12.25 };
    const vegan = { ...google, id: "google/vegan", name: "Veggie Krone", lat: 51.0315, lon: 12.25, diets: ["vegan" as const] };
    const along = vi.fn(async (_route: unknown, _cuisines: unknown, diets: string[] = []) => (diets.length ? [vegan] : [inn]));
    const svc = { ...mock([offRoute], []), googleRestaurantsAlongRoute: along };
    const events = await collect(svc, { cuisines: ["regional"], diets: ["vegan"] });
    expect(along.mock.calls.map((c) => c[2])).toEqual(expect.arrayContaining([[], ["vegan"]]));
    expect(names(events).sort()).toEqual(["Veggie Krone", "Wirtshaus Schwarzer Bock"]);
  });

  it("keeps the cuisine results when the diet search fails", async () => {
    const offRoute = station(1, 51.03, 12.25);
    const inn = { ...google, id: "google/inn", name: "Wirtshaus Schwarzer Bock", lat: 51.031, lon: 12.25 };
    const svc = {
      ...mock([offRoute], []),
      googleRestaurantsAlongRoute: async (_route: unknown, _cuisines: unknown, diets: string[] = []) => {
        if (diets.length) throw new Error("Google antwortet gerade nicht.");
        return [inn];
      },
    };
    const events = await collect(svc, { cuisines: ["regional"], diets: ["vegan"] });
    expect(names(events)).toEqual(["Wirtshaus Schwarzer Bock"]);
    expect(events.find((e) => e.type === "notice")).toBeUndefined();
  });

  it("searches around chargers when no hit along the route has a charger nearby", async () => {
    const far = { ...google, id: "google/far", lat: 51.5, lon: 13 };
    const nearbySearch = vi.fn(async () => [google]);
    const svc = { ...mock([S1], []), googleRestaurants: nearbySearch, googleRestaurantsAlongRoute: async () => [far] };
    expect(names(await collect(svc, { cuisines: ["regional"] }))).toEqual(["Gasthof Krone"]);
    expect(nearbySearch).toHaveBeenCalledOnce();
  });

  it("searches the route in shorter sections when asked for a precise search", async () => {
    const calls = async (precise: boolean) => {
      const along = vi.fn(async () => [google]);
      const svc = { ...mock([S1], []), googleRestaurantsAlongRoute: along };
      const events: PlanEvent[] = [];
      const settings = { ...DEFAULT_SETTINGS, cuisines: ["regional" as const] };
      for await (const e of plan({ start: A, destination: B, settings, precise }, svc, NOW)) events.push(e);
      expect(names(events)).toEqual(["Gasthof Krone"]);
      return along.mock.calls.length;
    };
    expect(await calls(true)).toBeGreaterThan(await calls(false));
  });

  it("falls back with a notice when the search along the route fails", async () => {
    const svc = {
      ...mock([S1], [R_NEAR]),
      googleRestaurantsAlongRoute: async () => { throw new Error("Das Google-Kontingent ist aufgebraucht."); },
    };
    const failing = await collect(svc, { cuisines: ["other"] });
    expect(failing.find((e) => e.type === "notice")).toMatchObject({ message: expect.stringContaining("Kontingent") });
  });

  it("spreads Google searches over the whole trip", () => {
    const st = (lon: number, driveMin: number) => ({ lat: 51, lon, driveMin });
    // Sorted by detour: many good chargers at the start, one at the end of the trip.
    const stations = [st(12.0, 1), st(12.01, 2), st(12.02, 3), st(12.03, 4), st(12.9, 120)];
    expect(googleCenters(stations, 2)).toEqual([{ lat: 51, lon: 12.0 }, { lat: 51, lon: 12.9 }]);
  });

  it("searches long routes in sections so the middle of the trip is covered", () => {
    const coords = Array.from({ length: 1000 }, (_, i) => [8 + i * 0.003, 49] as [number, number]);
    expect(routeSections(coords, 30000)).toHaveLength(1);
    expect(routeSections(coords, 240000, 4)).toHaveLength(4);
    const parts = routeSections(coords, 240000);
    expect(parts).toHaveLength(8);
    expect(parts[0][0][0]).toBeGreaterThan(8.05);
    expect(parts[2].at(-1)![0]).toBeLessThan(10.95);
  });

  it("falls back to OpenStreetMap with a notice when Google fails", async () => {
    const svc = { ...mock([S1], [R_NEAR]), googleRestaurants: async () => { throw new Error("Das Google-Kontingent ist aufgebraucht."); } };
    const events = await collect(svc);
    expect(names(events)).toEqual(["R10"]);
    expect(events.find((e) => e.type === "notice")).toMatchObject({ message: expect.stringContaining("Kontingent") });
  });
});

describe("stationMatches", () => {
  const base = { id: "x", name: "x", lat: 0, lon: 0 };
  it("accepts unknown power for DC plugs only", () => {
    expect(stationMatches({ ...base, connectors: ["ccs2"] }, DEFAULT_SETTINGS)).toBe(true);
    expect(stationMatches({ ...base, connectors: ["type2"] }, { ...DEFAULT_SETTINGS, connectors: ["type2"], minAcPowerKW: 22 })).toBe(false);
    expect(stationMatches({ ...base, connectors: ["ccs2"], maxPowerKW: 22 }, DEFAULT_SETTINGS)).toBe(false);
  });

  it("checks AC and DC plugs against their own minimum", () => {
    const both = { ...DEFAULT_SETTINGS, connectors: ["ccs2", "type2"] as ConnectorType[], minChargerPowerKW: 150, minAcPowerKW: 22 };
    // Station max is the DC plug's; Typ 2 power stays unknown and fails the 22 kW minimum.
    expect(stationMatches({ ...base, connectors: ["ccs2", "type2"], maxPowerKW: 50 }, both)).toBe(false);
    expect(stationMatches({ ...base, connectors: ["ccs2", "type2"], maxPowerKW: 50, powerKW: { type2: 22 } }, both)).toBe(true);
    expect(stationMatches({ ...base, connectors: ["type2"], maxPowerKW: 22 }, both)).toBe(true);
    expect(stationMatches({ ...base, connectors: ["type2"] }, { ...both, minAcPowerKW: 11 })).toBe(true);
  });
});

describe("sortCandidates", () => {
  const c = (name: string, detour: number, walkM: number, walkMin: number, open = "open"): Candidate =>
    ({
      id: name,
      restaurant: { name, diets: [] },
      detourMinutes: detour,
      walkMeters: walkM,
      walkMinutes: walkMin,
      openState: { kind: open },
    }) as unknown as Candidate;
  const list = [c("a", 8, 100, 1), c("b", 2, 400, 5), c("c", 4, 200, 2), c("d", 0, 50, 1, "closed")];

  it("sorts by effort, detour and walk, open places first", () => {
    expect(sortCandidates(list, "effort").map((x) => x.id)).toEqual(["c", "a", "b", "d"]);
    expect(sortCandidates(list, "detour").map((x) => x.id)).toEqual(["b", "c", "a", "d"]);
    expect(sortCandidates(list, "walk").map((x) => x.id)).toEqual(["a", "c", "b", "d"]);
  });

  it("puts places with the chosen diet first", () => {
    const vegan = { ...c("v", 9, 600, 8), restaurant: { name: "v", diets: ["vegan"] } } as unknown as Candidate;
    expect(sortCandidates([...list, vegan], "effort", ["vegan"]).map((x) => x.id)).toEqual(["v", "c", "a", "b", "d"]);
  });

  it("does not rank by opening hours that were not checked", () => {
    // Same effort; the unchecked place must not fall behind a closed one.
    expect(sortCandidates([c("d", 0, 50, 1, "closed"), c("u", 0, 50, 1, "notChecked")], "effort").map((x) => x.id)).toEqual(["u", "d"]);
  });
});

describe("empty messages name the places that are searched", () => {
  it("says Café when only cafés are chosen", () => {
    expect(emptyReason("noRestaurants", { ...DEFAULT_SETTINGS, cuisines: ["cafe"] }, true).message).toMatch(/^Kein Café in/);
    expect(emptyReason("filtered", { ...DEFAULT_SETTINGS, cuisines: ["cafe"] }, true).suggestion?.label).toBe("Alle Cafés zeigen");
    expect(emptyReason("noRestaurants", { ...DEFAULT_SETTINGS, cuisines: ["cafe", "regional"] }, true).message).toMatch(/^Kein Restaurant in/);
    expect(emptyReason("closed", { ...DEFAULT_SETTINGS, cuisines: ["cafe"] }, true).message).toMatch(/^Zu deiner Besuchszeit sind alle Cafés/);
  });
});

describe("restaurantMatches with specialty coffee", () => {
  const cafe: Restaurant = { id: "a", name: "Café Mitte", lat: 51, lon: 12, cuisines: ["cafe"], diets: [], dietsNo: [], specialtyCoffee: false };
  const roastery: Restaurant = { ...cafe, id: "b", name: "Rösterei", specialtyCoffee: true };
  const inn: Restaurant = { ...cafe, id: "c", name: "Gasthof", cuisines: ["regional", "cafe"] };
  const onlySpecialty: FilterSettings = { ...DEFAULT_SETTINGS, cuisines: ["cafe"], specialtyCoffee: true };

  it("lets only specialty coffee places through when café is chosen", () => {
    expect(restaurantMatches(cafe, onlySpecialty)).toBe(false);
    expect(restaurantMatches(roastery, onlySpecialty)).toBe(true);
    expect(restaurantMatches(cafe, { ...onlySpecialty, specialtyCoffee: false })).toBe(true);
    // A place that is also a regional inn matches through the other cuisine.
    expect(restaurantMatches(inn, { ...onlySpecialty, cuisines: ["regional", "cafe"] })).toBe(true);
    // Without café chosen the option has no effect.
    expect(restaurantMatches(cafe, { ...DEFAULT_SETTINGS, specialtyCoffee: true })).toBe(true);
  });
});
