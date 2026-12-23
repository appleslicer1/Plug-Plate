import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyGoogleError, GooglePlaceError, lookupGooglePlace } from "./google-places";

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
