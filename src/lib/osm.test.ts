import { describe, expect, it } from "vitest";
import { parsePowerKW, parseRestaurant, parseStation } from "./osm";
import { sanitizeSettings, DEFAULT_SETTINGS } from "./settings";

describe("parsePowerKW", () => {
  it.each([
    ["150 kW", 150],
    ["22kW;11 kW", 22],
    ["50000 W", 50],
    ["350", 350],
    ["fast", undefined],
    [undefined, undefined],
  ])("%s -> %s", (v, kw) => expect(parsePowerKW(v)).toBe(kw));
});

describe("parseStation", () => {
  it("reads connectors and max power", () => {
    const s = parseStation({
      type: "node",
      id: 1,
      lat: 1,
      lon: 2,
      tags: { amenity: "charging_station", operator: "EnBW", "socket:type2_combo": "4", "socket:type2_combo:output": "300 kW", "socket:type2": "no" },
    })!;
    expect(s).toMatchObject({ id: "node/1", name: "EnBW", connectors: ["ccs2"], maxPowerKW: 300 });
  });
});

describe("parseRestaurant", () => {
  it("maps cuisines and diets", () => {
    const r = parseRestaurant({
      type: "way",
      id: 2,
      center: { lat: 1, lon: 2 },
      tags: { amenity: "restaurant", name: "Roma", cuisine: "italian;pizza", "diet:vegan": "yes", "diet:gluten_free": "no" },
    })!;
    expect(r.cuisines.sort()).toEqual(["italian", "pizza"]);
    expect(r.diets.sort()).toEqual(["vegan", "vegetarian"]);
    expect(r.dietsNo).toEqual(["gluten_free"]);
  });

  it("skips places without name", () => {
    expect(parseRestaurant({ type: "node", id: 3, lat: 1, lon: 1, tags: { amenity: "restaurant" } })).toBeUndefined();
  });

  it.each<Record<string, string>>([
    { disused: "yes" },
    { "disused:amenity": "restaurant" },
    { "abandoned:amenity": "restaurant" },
    { "was:amenity": "restaurant" },
    { opening_hours: "closed" },
    { opening_hours: "24/7 off" },
  ])("skips inactive restaurants tagged %j", (tags) => {
    expect(parseRestaurant({
      type: "node", id: 3, lat: 1, lon: 1, tags: { amenity: "restaurant", name: "Altes Lokal", ...tags },
    })).toBeUndefined();
  });

  it("includes the restaurant address when OpenStreetMap provides it", () => {
    const r = parseRestaurant({
      type: "node",
      id: 4,
      lat: 51,
      lon: 12,
      tags: { amenity: "restaurant", name: "Bistro", "addr:street": "Hauptstraße", "addr:housenumber": "5", "addr:postcode": "04109", "addr:city": "Leipzig" },
    });
    expect(r?.address).toBe("Hauptstraße 5, 04109 Leipzig");
  });

  it.each<[Record<string, string>, boolean]>([
    [{ amenity: "restaurant", name: "Landhaus", cuisine: "regional" }, true],
    [{ amenity: "restaurant", name: "Gasthof Krone" }, true],
    [{ amenity: "restaurant", name: "Zum Hirschen", cuisine: "steak_house" }, true],
    [{ amenity: "fast_food", name: "Currywurst-Bude", cuisine: "german" }, false],
    [{ amenity: "restaurant", name: "Wienerwald", cuisine: "german", brand: "Wienerwald" }, false],
    [{ amenity: "restaurant", name: "Pizzastube" }, false],
    [{ amenity: "restaurant", name: "Zur Akropolis", cuisine: "greek" }, false],
    [{ amenity: "restaurant", name: "Trattoria Roma" }, false],
    [{ amenity: "restaurant", name: "Trattoria da Mario", "addr:country": "IT" }, true],
    [{ amenity: "restaurant", name: "Auberge du Lac", "addr:country": "FR" }, true],
    [{ amenity: "restaurant", name: "Le Bon Coin", cuisine: "french", "addr:country": "FR" }, true],
    [{ amenity: "restaurant", name: "Le Bon Coin", cuisine: "french" }, false],
    [{ amenity: "restaurant", name: "Gasthof Krone", "addr:country": "FR" }, false],
  ])("counts only traditional sit-down places with local food as regional: %j", (tags, regional) => {
    const r = parseRestaurant({ type: "node", id: 5, lat: 1, lon: 1, tags })!;
    expect(r.cuisines.includes("regional")).toBe(regional);
  });

  it.each<[Record<string, string>, boolean]>([
    [{ amenity: "cafe", name: "Kaffee Lab" }, false],
    [{ amenity: "cafe", name: "Kaffee Lab", craft: "coffee_roaster" }, true],
    [{ amenity: "cafe", name: "Kaffee Lab", cuisine: "coffee_shop", microroasting: "yes" }, true],
    [{ amenity: "cafe", name: "Specialty Coffee Berlin" }, true],
    [{ amenity: "cafe", name: "Locals", official_name: "LOCALS Specialty Coffee" }, true],
  ])("flags specialty coffee among cafés: %j", (tags, specialty) => {
    expect(parseRestaurant({ type: "node", id: 6, lat: 1, lon: 1, tags })!.specialtyCoffee).toBe(specialty);
  });
});

describe("sanitizeSettings", () => {
  it("clamps values and drops unknown options", () => {
    const s = sanitizeSettings({ maxDetourMinutes: 99, maxWalkMeters: 40, minChargerPowerKW: 7, connectors: ["x"], cuisines: ["pizza", "bogus"], specialtyCoffee: "yes" });
    expect(s).toMatchObject({ maxDetourMinutes: 60, maxWalkMeters: 100, minChargerPowerKW: 50, connectors: ["ccs2"], cuisines: ["pizza"], specialtyCoffee: false });
  });

  it("renames the old German cuisine and keeps excluded cuisines out of the chosen ones", () => {
    const s = sanitizeSettings({ cuisines: ["german", "pizza", "cafe"], excludedCuisines: ["cafe", "bogus"] });
    expect(s).toMatchObject({ cuisines: ["regional", "pizza"], excludedCuisines: ["cafe"] });
  });

  it("falls back to defaults for garbage", () => {
    expect(sanitizeSettings("nope")).toEqual(DEFAULT_SETTINGS);
  });
});
