import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyGoogleError,
  dietQuery,
  googleHoursToOsm,
  GooglePlaceError,
  lookupChargerAvailability,
  lookupGooglePlace,
  nearbyTypes,
  parseEvChargeOptions,
  placeToRestaurant,
  routeQuery,
  searchGoogleAlongRoute,
  searchGoogleRestaurants,
} from "./google-places";

const restaurant = { name: "Zur Post", lat: 48.1, lon: 11.5 };
const respond = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));

afterEach(() => vi.unstubAllGlobals());

describe("classifyGoogleError", () => {
  it("recognizes exhausted quota", () => {
    expect(classifyGoogleError(429, { error: { status: "RESOURCE_EXHAUSTED" } })).toBe("quota");
    expect(classifyGoogleError(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "RATE_LIMIT_EXCEEDED" }] } })).toBe("quota");
  });

  it("separates billing from key problems", () => {
    expect(classifyGoogleError(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "BILLING_DISABLED" }] } })).toBe("billing");
    expect(classifyGoogleError(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } })).toBe("key");
    expect(classifyGoogleError(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } })).toBe("key");
    expect(classifyGoogleError(500, null)).toBe("unavailable");
  });
});

describe("lookupGooglePlace", () => {
  it("fails without a key", async () => {
    await expect(lookupGooglePlace(restaurant, "")).rejects.toMatchObject({ code: "not_configured" });
  });

  it("returns rating, status and current hours for a nearby match", async () => {
    respond(200, {
      places: [{
        displayName: { text: "Zur Post" },
        location: { latitude: 48.1005, longitude: 11.5 },
        rating: 4.4,
        userRatingCount: 120,
        businessStatus: "CLOSED_TEMPORARILY",
        currentOpeningHours: { openNow: false, weekdayDescriptions: ["Montag: Geschlossen"] },
      }],
    });
    await expect(lookupGooglePlace(restaurant, "key")).resolves.toMatchObject({
      rating: 4.4,
      ratingCount: 120,
      businessStatus: "CLOSED_TEMPORARILY",
      openNow: false,
      weekdayHours: ["Montag: Geschlossen"],
    });
  });

  it("ignores results that are too far away", async () => {
    respond(200, { places: [{ displayName: { text: "Zur Post" }, location: { latitude: 48.2, longitude: 11.5 }, rating: 5 }] });
    await expect(lookupGooglePlace(restaurant, "key")).resolves.toBeNull();
  });

  it("reports an exhausted quota", async () => {
    respond(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } });
    const err = await lookupGooglePlace(restaurant, "key").catch((e) => e);
    expect(err).toBeInstanceOf(GooglePlaceError);
    expect(err.code).toBe("quota");
  });
});

describe("googleHoursToOsm", () => {
  const t = (day: number, hour: number, minute = 0) => ({ day, hour, minute });
  it("converts split and overnight periods", () => {
    expect(googleHoursToOsm({ periods: [
      { open: t(1, 11, 30), close: t(1, 14) },
      { open: t(1, 17), close: t(1, 22) },
      { open: t(5, 18), close: t(6, 2) },
      { open: t(0, 10), close: t(1, 0) },
    ] })).toBe("Mo 11:30-14:00,17:00-22:00; Fr 18:00-24:00; Sa 00:00-02:00; Su 10:00-24:00");
  });
  it("handles always open and missing hours", () => {
    expect(googleHoursToOsm({ periods: [{ open: t(0, 0) }] })).toBe("24/7");
    // Google's current hours for 24h places: one period over the whole 7-day window.
    expect(googleHoursToOsm({ periods: [{ open: t(3, 0), close: t(2, 23, 59) }] })).toBe("24/7");
    expect(googleHoursToOsm(undefined)).toBeUndefined();
  });
});

describe("placeToRestaurant", () => {
  const place = (extra: Record<string, unknown>) => ({
    id: "abc", displayName: { text: "Gasthof Krone" }, location: { latitude: 48, longitude: 11 }, types: ["restaurant"], ...extra,
  });
  it("keeps Google data and detects traditional German inns", () => {
    expect(placeToRestaurant(place({ rating: 4.6, userRatingCount: 80 }))).toMatchObject({
      id: "google/abc", cuisines: ["regional"], google: { rating: 4.6, ratingCount: 80 },
    });
    expect(placeToRestaurant(place({ displayName: { text: "Pizzeria Roma" }, types: ["pizza_restaurant", "restaurant"] }))?.cuisines).toEqual(["pizza"]);
    expect(placeToRestaurant(place({ types: ["german_restaurant", "fast_food_restaurant"] }))?.cuisines).toEqual(["fast_food"]);
    expect(placeToRestaurant(place({ types: ["asian_restaurant", "german_restaurant"] }))?.cuisines).toEqual(["asian"]);
    expect(placeToRestaurant(place({ types: ["cafe", "german_restaurant"] }))?.cuisines).toEqual(["regional", "cafe"]);
    expect(placeToRestaurant(place({ displayName: { text: "Mare Nostrum im Gasthaus zum Lamm" }, types: ["german_restaurant"] }))?.cuisines).toEqual(["other"]);
  });
  it("treats the local cuisine of the place's country as regional", () => {
    const inFrance = { addressComponents: [{ shortText: "FR", types: ["country", "political"] }] };
    const bistro = { displayName: { text: "Le Petit Bistro" }, types: ["french_restaurant", "restaurant"] };
    expect(placeToRestaurant(place({ ...bistro, ...inFrance }))).toMatchObject({ cuisines: ["regional"], country: "FR" });
    expect(placeToRestaurant(place(bistro))?.cuisines).toEqual(["other"]);
    expect(placeToRestaurant(place({ displayName: { text: "Auberge du Lac" }, ...inFrance }))?.cuisines).toEqual(["regional"]);
    expect(placeToRestaurant(place({ types: ["german_restaurant", "restaurant"], ...inFrance }))?.cuisines).toEqual(["other"]);
  });

  it("drops places Google marks as closed", () => {
    expect(placeToRestaurant(place({ businessStatus: "CLOSED_PERMANENTLY" }))).toBeUndefined();
    expect(placeToRestaurant(place({ businessStatus: "CLOSED_TEMPORARILY" }))).toBeUndefined();
  });

  it("finds diets in reviews and descriptions, ignoring negations", () => {
    const r = placeToRestaurant(place({
      reviews: [
        { text: { text: "Leider keine veganen Gerichte, aber super Schnitzel." } },
        { text: { text: "Toller Biergarten. Es gibt sogar eine vegane Maultasche und glutenfreies Brot!" } },
      ],
    }))!;
    expect(r.diets).toEqual(["vegan", "vegetarian", "gluten_free"]);
    expect(r.google?.dietEvidence?.vegan).toMatch(/^Bewertung: „.*vegane Maultasche/);
    expect(placeToRestaurant(place({ reviews: [{ text: { text: "Nichts Veganes auf der Karte." } }] }))!.diets).toEqual([]);
  });

  it("uses Google types and the vegetarian flag", () => {
    expect(placeToRestaurant(place({ types: ["vegan_restaurant", "restaurant"] }))!.diets).toEqual(["vegan", "vegetarian"]);
    expect(placeToRestaurant(place({ servesVegetarianFood: true }))!.diets).toEqual(["vegetarian"]);
  });

  it("flags specialty coffee by roastery type or by what the place says about itself", () => {
    expect(placeToRestaurant(place({ types: ["coffee_roastery", "cafe"] }))).toMatchObject({ cuisines: ["cafe"], specialtyCoffee: true });
    expect(placeToRestaurant(place({ types: ["cafe"], reviews: [{ text: { text: "Best specialty coffee in town" } }] }))).toMatchObject({ specialtyCoffee: true });
    expect(placeToRestaurant(place({ types: ["cafe"], reviews: [{ text: { text: "Kein Specialty Coffee, nur Pulver." } }] }))?.specialtyCoffee).toBe(false);
    expect(placeToRestaurant(place({ types: ["cafe"] }))?.specialtyCoffee).toBe(false);
  });
});

describe("routeQuery", () => {
  it("adds the chosen diet to the text search", () => {
    expect(routeQuery("italian", ["vegan"])).toBe("italienisches Restaurant vegane Optionen");
    expect(routeQuery("italian")).toBe("italienisches Restaurant");
    expect(dietQuery([], ["vegan", "kosher"])).toBe("Restaurant vegane Optionen");
    expect(dietQuery([], ["kosher"])).toBeUndefined();
  });
});

describe("nearbyTypes", () => {
  it("leaves out excluded cuisines", () => {
    expect(nearbyTypes([], ["cafe", "fast_food"])).toEqual({
      includedTypes: ["restaurant"],
      excludedPrimaryTypes: ["cafe", "coffee_shop", "coffee_roastery", "fast_food_restaurant", "hamburger_restaurant", "sandwich_shop"],
    });
    expect(nearbyTypes(["italian"], ["pizza"])).toEqual({ includedTypes: ["italian_restaurant"], excludedPrimaryTypes: ["pizza_restaurant"] });
  });

  it("searches local cuisines of all countries for regional food", () => {
    const { includedTypes, excludedPrimaryTypes } = nearbyTypes(["regional"]);
    expect(includedTypes).toEqual(expect.arrayContaining(["restaurant", "german_restaurant", "french_restaurant", "italian_restaurant"]));
    expect(excludedPrimaryTypes).toEqual(expect.arrayContaining(["fast_food_restaurant", "sushi_restaurant"]));
    expect(excludedPrimaryTypes).not.toContain("italian_restaurant");
  });
});

describe("searchGoogleRestaurants", () => {
  it("retries without the extra fields when Google refuses them", async () => {
    const place = { id: "abc", displayName: { text: "Gasthof Krone" }, location: { latitude: 48, longitude: 11 }, types: ["restaurant"] };
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const fields = (init?.headers as Record<string, string>)["X-Goog-FieldMask"];
      return fields.includes("reviews")
        ? Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 })
        : Response.json({ places: [place] });
    }));
    const found = await searchGoogleRestaurants([{ lat: 48, lon: 11 }], 300, ["regional"], ["vegan"], [], false, "key");
    expect(found.map((r) => r.name)).toEqual(["Gasthof Krone"]);
  });

  it("looks for specialty coffee by name around each charger", async () => {
    const queries: (string | undefined)[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      queries.push(JSON.parse(String(init?.body)).textQuery);
      return Response.json({ places: [] });
    }));
    await searchGoogleRestaurants([{ lat: 48, lon: 11 }], 300, ["cafe"], [], [], true, "key");
    expect(queries).toContain("Specialty Coffee Kaffeerösterei");
  });
});

describe("specialty coffee along the route", () => {
  it("asks for specialty coffee by name instead of plain cafés", async () => {
    const queries: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      queries.push(JSON.parse(String(init?.body)).textQuery);
      return Response.json({ places: [] });
    }));
    await searchGoogleAlongRoute("poly", ["cafe"], [], true, "key");
    await searchGoogleAlongRoute("poly", ["cafe"], [], false, "key");
    expect(queries).toEqual(["Specialty Coffee Kaffeerösterei", "Café"]);
  });
});

describe("charger availability", () => {
  const agg = (type: string, kw: number, count: number, extra: Record<string, unknown> = {}) => ({ type, maxChargeRateKw: kw, count, ...extra });

  it("sums live data per connector and overall", () => {
    const info = parseEvChargeOptions({
      displayName: { text: "IONITY Rasthof" },
      evChargeOptions: {
        connectorAggregation: [
          agg("EV_CONNECTOR_TYPE_TYPE_2", 22, 2),
          agg("EV_CONNECTOR_TYPE_CCS_COMBO_2", 350, 6, { availableCount: 2, outOfServiceCount: 1, availabilityLastUpdateTime: "2026-12-27T11:50:00Z" }),
        ],
      },
    });
    expect(info).toEqual({
      name: "IONITY Rasthof",
      connectors: [
        { type: "ccs2", maxPowerKW: 350, count: 6, available: 2, outOfService: 1 },
        { type: "type2", maxPowerKW: 22, count: 2 },
      ],
      total: 8,
      available: 2,
      liveTotal: 6,
      outOfService: 1,
      updatedAt: "2026-12-27T11:50:00.000Z",
    });
  });

  it("has no availability without live data", () => {
    const info = parseEvChargeOptions({ evChargeOptions: { connectorAggregation: [agg("EV_CONNECTOR_TYPE_TESLA", 250, 8)] } });
    expect(info).toMatchObject({ total: 8, connectors: [{ type: "tesla", count: 8 }] });
    expect(info?.available).toBeUndefined();
    expect(parseEvChargeOptions({})).toBeNull();
  });

  it("prefers the charger whose name matches at a shared site", async () => {
    const ev = (name: string, lat: number, free: number) => ({
      displayName: { text: name },
      location: { latitude: lat, longitude: 11 },
      evChargeOptions: { connectorAggregation: [agg("EV_CONNECTOR_TYPE_CCS_COMBO_2", 150, 4, { availableCount: free })] },
    });
    respond(200, { places: [ev("Tesla Supercharger", 48.0001, 4), ev("EnBW Schnellladepark", 48.0005, 1), ev("Far away", 48.01, 3)] });
    await expect(lookupChargerAvailability({ lat: 48, lon: 11, name: "Ladestation EnBW" }, "key")).resolves.toMatchObject({ name: "EnBW Schnellladepark", available: 1 });
    await expect(lookupChargerAvailability({ lat: 48, lon: 11 }, "key")).resolves.toMatchObject({ name: "Tesla Supercharger" });
  });
});
