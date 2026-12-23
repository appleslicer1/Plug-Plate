import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyGoogleError, googleHoursToOsm, GooglePlaceError, lookupGooglePlace, placeToRestaurant, dietQuery, routeQuery } from "./google-places";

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
      id: "google/abc", cuisines: ["german"], google: { rating: 4.6, ratingCount: 80 },
    });
    expect(placeToRestaurant(place({ displayName: { text: "Pizzeria Roma" }, types: ["pizza_restaurant", "restaurant"] }))?.cuisines).toEqual(["pizza"]);
    expect(placeToRestaurant(place({ types: ["german_restaurant", "fast_food_restaurant"] }))?.cuisines).toEqual(["fast_food"]);
    expect(placeToRestaurant(place({ types: ["asian_restaurant", "german_restaurant"] }))?.cuisines).toEqual(["asian"]);
    expect(placeToRestaurant(place({ types: ["cafe", "german_restaurant"] }))?.cuisines).toEqual(["german", "cafe"]);
    expect(placeToRestaurant(place({ displayName: { text: "Mare Nostrum im Gasthaus zum Lamm" }, types: ["german_restaurant"] }))?.cuisines).toEqual(["other"]);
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
});

describe("routeQuery", () => {
  it("adds the chosen diet to the text search", () => {
    expect(routeQuery("italian", ["vegan"])).toBe("italienisches Restaurant vegan");
    expect(routeQuery("italian")).toBe("italienisches Restaurant");
    expect(dietQuery([], ["vegan", "kosher"])).toBe("Restaurant vegan");
    expect(dietQuery([], ["kosher"])).toBeUndefined();
  });
});
