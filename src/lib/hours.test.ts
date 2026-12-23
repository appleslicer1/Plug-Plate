import { describe, expect, it } from "vitest";
import { computeVisit, evaluateOpening, fmtTime, latestDeparture } from "./hours";

// Thursday 2026-12-17, 12:00 in Berlin (CET = UTC+1)
const thuNoon = new Date("2026-12-17T11:00:00Z");

describe("computeVisit", () => {
  it("adds drive, walk and charge times", () => {
    const v = computeVisit(thuNoon, 45, 30, 4);
    expect(fmtTime(v.arriveStation)).toBe("12:45");
    expect(fmtTime(v.visitStart)).toBe("12:49");
    expect(fmtTime(v.chargeEnd)).toBe("13:15");
  });

  it("computes latest departure backwards from a meal time", () => {
    const meal = new Date("2026-12-17T12:30:00Z"); // 13:30 Berlin
    expect(fmtTime(latestDeparture(meal, 60, 5))).toBe("12:25");
  });
});

describe("fmtTime", () => {
  it("uses Berlin time incl. daylight saving", () => {
    expect(fmtTime(new Date("2026-07-01T10:00:00Z"))).toBe("12:00");
    expect(fmtTime(new Date("2026-01-01T10:00:00Z"))).toBe("11:00");
  });
});

describe("evaluateOpening", () => {
  it("reports open with closing time", () => {
    expect(evaluateOpening("Mo-Su 11:00-23:00", thuNoon, 15)).toEqual({ kind: "open", closesAt: "23:00", minutesLeft: 660 });
  });

  it("flags closing soon inside the buffer", () => {
    expect(evaluateOpening("Mo-Su 08:00-12:10", thuNoon, 15)).toMatchObject({ kind: "closingSoon", closesAt: "12:10" });
  });

  it("reports closed with next opening, also on rest days", () => {
    expect(evaluateOpening("Mo-Su 17:00-22:00", thuNoon, 15)).toEqual({ kind: "closed", opensAt: "17:00" });
    expect(evaluateOpening("Fr-Su 11:00-22:00", thuNoon, 15)).toEqual({ kind: "closed", opensAt: "Fr 11:00" });
  });

  it("respects German public holidays", () => {
    const christmas = new Date("2026-12-25T11:00:00Z");
    expect(evaluateOpening("Mo-Su 11:00-22:00; PH off", christmas, 15).kind).toBe("closed");
  });

  it("handles 24/7, missing and invalid values", () => {
    expect(evaluateOpening("24/7", thuNoon, 15)).toEqual({ kind: "open" });
    expect(evaluateOpening(undefined, thuNoon, 15)).toEqual({ kind: "unknown" });
    expect(evaluateOpening("whenever we feel like", thuNoon, 15)).toEqual({ kind: "unknown" });
  });
});
