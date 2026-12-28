import type { Candidate, SortKey } from "./types";

export const effort = (c: Pick<Candidate, "detourMinutes" | "walkMinutes">) => c.detourMinutes + 2 * c.walkMinutes;

export function sortCandidates(list: Candidate[], key: SortKey, diets: string[] = []): Candidate[] {
  const dietHits = (c: Candidate) => c.restaurant.diets.filter((d) => diets.includes(d)).length;
  const openRank = (c: Candidate) => (c.openState.kind === "open" ? 0 : c.openState.kind === "unknown" || c.openState.kind === "notChecked" ? 1 : 2);
  const primary = (c: Candidate) =>
    key === "detour" ? c.detourMinutes : key === "walk" ? c.walkMeters : effort(c);
  return [...list].sort(
    (a, b) =>
      openRank(a) - openRank(b) ||
      dietHits(b) - dietHits(a) ||
      primary(a) - primary(b) ||
      effort(a) - effort(b) ||
      a.restaurant.name.localeCompare(b.restaurant.name),
  );
}
