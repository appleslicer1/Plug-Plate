import { describe, expect, it } from "vitest";
import { pinColors, ringBackground } from "./pin-colors";
import type { Candidate } from "./types";

const cand = (station: string, lat: number, restaurant: string) =>
  ({
    id: `${station}-${restaurant}`,
    station: { id: station, name: station, lat, lon: 8, connectors: ["ccs2"] },
    restaurant: { id: restaurant, name: restaurant, lat, lon: 8.001, cuisines: [] },
  }) as unknown as Candidate;

describe("pinColors", () => {
  it("colors nearby stations differently and gives restaurants their stations' colors", () => {
    const { station, restaurant } = pinColors([cand("a", 49, "r1"), cand("b", 49.001, "r1"), cand("b", 49.001, "r2")]);
    expect(station.get("a")).not.toBe(station.get("b"));
    expect(restaurant.get("r1")).toEqual([station.get("a"), station.get("b")]);
    expect(restaurant.get("r2")).toEqual([station.get("b")]);
    expect(ringBackground(restaurant.get("r1")!)).toMatch(/^conic-gradient/);
  });
});
