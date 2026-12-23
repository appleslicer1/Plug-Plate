import { describe, expect, it } from "vitest";
import { googleMapsDriveUrl, googleMapsRestaurantUrl, googleMapsWalkUrl } from "./maps";
import { encodePolyline } from "./geo";
import type { ChargingStation, Restaurant } from "./types";

const start = { lat: 51, lon: 12, label: "Start" };
const destination = { lat: 51, lon: 12.5, label: "Ziel" };
const station: ChargingStation = { lat: 51, lon: 12.25, id: "station", name: "CCS", connectors: ["ccs2"] };
const restaurant: Restaurant = { lat: 51.001, lon: 12.25, id: "restaurant", name: "Café & Bistro", cuisines: ["cafe"], diets: [], dietsNo: [] };

describe("Google Maps links", () => {
  it("adds the charger between the existing waypoints and keeps the selected start and destination", () => {
    const url = new URL(googleMapsDriveUrl({ station, routeLegIndex: 1 }, destination, [
      { lat: 51, lon: 12.1, label: "A" },
      { lat: 51, lon: 12.4, label: "B" },
    ], start));
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/dir/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api: "1",
      origin: "51.000000,12.000000",
      destination: "51.000000,12.500000",
      travelmode: "driving",
      waypoints: "51.000000,12.100000|51.000000,12.250000|51.000000,12.400000",
    });
  });

  it("drives directly to the charger when no final destination is selected", () => {
    const { searchParams } = new URL(googleMapsDriveUrl({ station }));
    expect(searchParams.get("destination")).toBe("51.000000,12.250000");
    expect(searchParams.has("origin")).toBe(false);
    expect(searchParams.has("waypoints")).toBe(false);
  });

  it("walks from the charger to the restaurant, not from the car route start", () => {
    const { searchParams } = new URL(googleMapsWalkUrl({ station, restaurant }));
    expect(Object.fromEntries(searchParams)).toEqual({
      api: "1",
      origin: "51.000000,12.250000",
      destination: "51.001000,12.250000",
      travelmode: "walking",
    });
  });

  it("searches for the restaurant by name and location, preferring its address", () => {
    const url = new URL(googleMapsRestaurantUrl({ ...restaurant, address: "Hauptstraße 5, Leipzig" }));
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/search/");
    expect(url.searchParams.get("query")).toBe("Café & Bistro, Hauptstraße 5, Leipzig");
    expect(new URL(googleMapsRestaurantUrl(restaurant)).searchParams.get("query")).toBe("Café & Bistro, 51.001000,12.250000");
  });
});

describe("encodePolyline", () => {
  it("matches Google's reference example", () => {
    expect(encodePolyline([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]])).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  });
});
