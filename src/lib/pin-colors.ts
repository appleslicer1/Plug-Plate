import { haversine } from "./geo";
import type { Candidate } from "./types";

export const PIN_PALETTE = ["#0a84ff", "#ff375f", "#30d158", "#ff9f0a", "#bf5af2", "#64d2ff", "#ffd60a", "#a2845e"];

/** Stations closer than this get different colors whenever the palette allows. */
const NEIGHBOR_METERS = 2500;

/**
 * Gives every matched station a color and each restaurant the colors of its stations,
 * so pins that belong together look alike on the map. Up to `PIN_PALETTE.length` stations
 * every color is unique; with more stations colors repeat, so every station also gets a
 * number (in order of the best hit) that its restaurants show as well.
 */
export function pinColors(candidates: Candidate[]) {
  const stations = [...new Map(candidates.map((c) => [c.station.id, c.station])).values()];
  const station = new Map<string, string>();
  for (const s of stations) {
    const nearby = new Set<string>();
    for (const o of stations) {
      const color = station.get(o.id);
      if (color && haversine(s, o) < NEIGHBOR_METERS) nearby.add(color);
    }
    const usage = (c: string) => [...station.values()].filter((x) => x === c).length;
    const free = PIN_PALETTE.filter((c) => !nearby.has(c));
    const pool = free.length ? free : PIN_PALETTE;
    station.set(s.id, pool.reduce((best, c) => (usage(c) < usage(best) ? c : best)));
  }
  const stationLabel = new Map<string, string>();
  if (stations.length > PIN_PALETTE.length) stations.forEach((s, i) => stationLabel.set(s.id, String(i + 1)));
  const restaurant = new Map<string, string[]>();
  const numbers = new Map<string, string[]>();
  for (const c of candidates) {
    const list = restaurant.get(c.restaurant.id) ?? [];
    const color = station.get(c.station.id)!;
    if (!list.includes(color)) list.push(color);
    restaurant.set(c.restaurant.id, list);
    const label = stationLabel.get(c.station.id);
    const nums = numbers.get(c.restaurant.id) ?? [];
    if (label && !nums.includes(label)) numbers.set(c.restaurant.id, [...nums, label]);
  }
  const restaurantLabel = new Map([...numbers].map(([id, nums]) => [id, nums.join("·")]));
  return { station, restaurant, stationLabel, restaurantLabel };
}

/** CSS background for a restaurant ring with one or more station colors. */
export function ringBackground(colors: string[]) {
  if (colors.length <= 1) return colors[0] ?? PIN_PALETTE[0];
  const step = 360 / colors.length;
  return `conic-gradient(${colors.map((c, i) => `${c} ${i * step}deg ${(i + 1) * step}deg`).join(", ")})`;
}
