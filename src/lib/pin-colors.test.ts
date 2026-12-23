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

  it("keeps every station distinguishable when there are more stations than colors", () => {
    const many = Array.from({ length: 10 }, (_, i) => cand(`s${i}`, 49 + i * 0.1, `r${i}`));
    const { station, stationLabel, restaurantLabel } = pinColors([...many, cand("s9", 49.9, "r0")]);
    const keys = many.map((c) => `${station.get(c.station.id)}#${stationLabel.get(c.station.id)}`);
    expect(new Set(keys).size).toBe(10);
    expect(restaurantLabel.get("r0")).toBe("1·10");
    expect(restaurantLabel.get("r3")).toBe("4");
  });

  it("needs no numbers while colors are unique", () => {
    const few = Array.from({ length: 8 }, (_, i) => cand(`s${i}`, 49 + i * 0.1, `r${i}`));
    const { station, stationLabel } = pinColors(few);
    expect(new Set(station.values()).size).toBe(8);
    expect(stationLabel.size).toBe(0);
  });
});
