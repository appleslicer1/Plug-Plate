import OpeningHours from "opening_hours";
import type { OpenState } from "./types";

export const TZ = "Europe/Berlin";

const partsFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * opening_hours evaluates in the JS runtime's local zone (UTC on Vercel).
 * We build a "wall clock" Date whose local fields equal the Berlin time.
 */
export function toBerlinWall(d: Date): Date {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return new Date(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
}

const pad = (n: number) => String(n).padStart(2, "0");
const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

/** Formats a real instant as Berlin "HH:MM". */
export function fmtTime(d: Date): string {
  const w = toBerlinWall(d);
  return `${pad(w.getHours())}:${pad(w.getMinutes())}`;
}

const wallHHMM = (w: Date) => `${pad(w.getHours())}:${pad(w.getMinutes())}`;
const sameWallDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Opening state at `visit` (real instant), requiring `bufferMin` minutes before closing. */
export function evaluateOpening(value: string | undefined, visit: Date, bufferMin: number): OpenState {
  if (!value) return { kind: "unknown" };
  let oh: OpeningHours;
  try {
    oh = new OpeningHours(value, { address: { country_code: "de" } }, { tag_key: "opening_hours" } as never);
  } catch {
    return { kind: "unknown" };
  }
  const wall = toBerlinWall(visit);
  let state: string;
  try {
    state = oh.getStateString(wall);
  } catch {
    return { kind: "unknown" };
  }
  if (state === "unknown") return { kind: "unknown" };
  if (state === "open") {
    const next = oh.getNextChange(wall, new Date(wall.getTime() + 36 * 3600_000));
    if (!next) return { kind: "open" };
    const minutesLeft = Math.round((next.getTime() - wall.getTime()) / 60000);
    const closesAt = wallHHMM(next);
    return minutesLeft < bufferMin ? { kind: "closingSoon", closesAt, minutesLeft } : { kind: "open", closesAt, minutesLeft };
  }
  const next = oh.getNextChange(wall, new Date(wall.getTime() + 8 * 24 * 3600_000));
  if (!next) return { kind: "closed" };
  const opensAt = sameWallDay(next, wall) ? wallHHMM(next) : `${WEEKDAYS[next.getDay()]} ${wallHHMM(next)}`;
  return { kind: "closed", opensAt };
}

export type VisitTimes = { arriveStation: Date; chargeEnd: Date; visitStart: Date };

/** Spec 3.3: arrival at charger, end of charging and arrival at the restaurant. */
export function computeVisit(departure: Date, driveToStationMin: number, chargingMin: number, walkMin: number): VisitTimes {
  const arriveStation = new Date(departure.getTime() + driveToStationMin * 60000);
  // The visit starts right after plugging in; charging runs while eating.
  const visitStart = new Date(arriveStation.getTime() + walkMin * 60000);
  const chargeEnd = new Date(arriveStation.getTime() + chargingMin * 60000);
  return { arriveStation, chargeEnd, visitStart };
}

/** Latest departure so that the meal starts at `mealTime`. */
export function latestDeparture(mealTime: Date, driveToStationMin: number, walkMin: number): Date {
  return new Date(mealTime.getTime() - (driveToStationMin + walkMin) * 60000);
}
