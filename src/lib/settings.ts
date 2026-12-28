import type { ConnectorType, Cuisine, Diet, FilterSettings, SortKey } from "./types";

export const MAX_WALK_METERS = 1000;

export const DEFAULT_SETTINGS: FilterSettings = {
  maxDetourMinutes: 10,
  maxWalkMeters: 300,
  minChargerPowerKW: 50,
  minAcPowerKW: 11,
  connectors: ["ccs2"],
  cuisines: [],
  excludedCuisines: [],
  diets: [],
  requireOpenAtVisit: true,
  openingBufferMinutes: 15,
  minRating: 0,
  specialtyCoffee: false,
};

export const RATING_OPTIONS = [0, 3.5, 4, 4.5] as const;

/** DC fast charging (CCS). */
export const POWER_OPTIONS = [50, 150, 300] as const;
/** AC charging (Typ 2). */
export const AC_POWER_OPTIONS = [11, 22] as const;

export const CONNECTORS: { id: ConnectorType; label: string }[] = [
  { id: "ccs2", label: "CCS" },
  { id: "type2", label: "Typ 2" },
  { id: "chademo", label: "CHAdeMO" },
];

/** Connectors offered as filter; CHAdeMO is rare in Europe and only shown as station info. */
export const FILTER_CONNECTORS = CONNECTORS.filter((c) => c.id !== "chademo");

/** Short text like "CCS ≥ 50 kW · Typ 2 ≥ 11 kW" for the selected plugs. */
export function powerSummary(s: FilterSettings): string {
  return FILTER_CONNECTORS.filter((c) => s.connectors.includes(c.id))
    .map((c) => `${c.label} ≥\u00a0${c.id === "type2" ? s.minAcPowerKW : s.minChargerPowerKW}\u00a0kW`)
    .join(" · ");
}

export const CUISINES: { id: Cuisine; label: string; emoji: string }[] = [
  { id: "regional", label: "Regional", emoji: "🍲" },
  { id: "italian", label: "Italienisch", emoji: "🍝" },
  { id: "pizza", label: "Pizza", emoji: "🍕" },
  { id: "burger", label: "Burger", emoji: "🍔" },
  { id: "fast_food", label: "Fastfood", emoji: "🍟" },
  { id: "asian", label: "Asiatisch", emoji: "🍜" },
  { id: "turkish", label: "Türkisch", emoji: "🥙" },
  { id: "greek", label: "Griechisch", emoji: "🫒" },
  { id: "indian", label: "Indisch", emoji: "🍛" },
  { id: "mexican", label: "Mexikanisch", emoji: "🌮" },
  { id: "cafe", label: "Café", emoji: "☕️" },
];

export const QUICK_CUISINES: Cuisine[] = ["regional", "asian", "fast_food", "cafe"];

export const DIETS: { id: Diet; label: string; emoji: string }[] = [
  { id: "vegan", label: "Vegan", emoji: "🌱" },
  { id: "vegetarian", label: "Vegetarisch", emoji: "🥗" },
  { id: "gluten_free", label: "Glutenfrei", emoji: "🌾" },
  { id: "lactose_free", label: "Laktosefrei", emoji: "🥛" },
  { id: "halal", label: "Halal", emoji: "☪️" },
  { id: "kosher", label: "Koscher", emoji: "✡️" },
];

export const SORTS: { id: SortKey; label: string }[] = [
  { id: "effort", label: "Am schnellsten" },
  { id: "detour", label: "Wenig Umweg" },
  { id: "walk", label: "Kurzer Fußweg" },
];

/** "german" was renamed to "regional"; old favorites and settings may still contain it. */
const LEGACY_CUISINES: Record<string, Cuisine> = { german: "regional" };
const migrateCuisine = (c: unknown) => (typeof c === "string" && LEGACY_CUISINES[c]) || c;

export function cuisineInfo(c: Cuisine) {
  const id = migrateCuisine(c);
  return CUISINES.find((x) => x.id === id) ?? { id: "other" as const, label: "Restaurant", emoji: "🍽️" };
}

/** Only cafés are chosen, so the texts should talk about cafés instead of restaurants. */
export const onlyCafesChosen = (cuisines: Cuisine[]) => cuisines.length > 0 && cuisines.every((c) => c === "cafe");

const clamp = (v: unknown, min: number, max: number, step: number, fallback: number) => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, Math.round(n / step) * step));
};

function pickList<T extends string>(v: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is T => allowed.includes(x as T)))];
}

/** Validates untrusted settings (from storage or request body) and fills defaults. */
export function sanitizeSettings(raw: unknown): FilterSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const connectors = pickList(s.connectors, FILTER_CONNECTORS.map((c) => c.id));
  const cuisineIds = CUISINES.map((c) => c.id);
  const cuisineList = (v: unknown) => pickList(Array.isArray(v) ? v.map(migrateCuisine) : v, cuisineIds);
  const cuisines = cuisineList(s.cuisines);
  const excludedCuisines = cuisineList(s.excludedCuisines);
  return {
    maxDetourMinutes: clamp(s.maxDetourMinutes, 0, 60, 5, d.maxDetourMinutes),
    maxWalkMeters: clamp(s.maxWalkMeters, 100, MAX_WALK_METERS, 100, d.maxWalkMeters),
    minChargerPowerKW: POWER_OPTIONS.includes(s.minChargerPowerKW as 50)
      ? (s.minChargerPowerKW as number)
      : d.minChargerPowerKW,
    minAcPowerKW: AC_POWER_OPTIONS.includes(s.minAcPowerKW as 11) ? (s.minAcPowerKW as number) : d.minAcPowerKW,
    connectors: connectors.length ? connectors : d.connectors,
    cuisines: cuisines.filter((c) => !excludedCuisines.includes(c)),
    excludedCuisines,
    diets: pickList(s.diets, DIETS.map((c) => c.id)),
    requireOpenAtVisit: typeof s.requireOpenAtVisit === "boolean" ? s.requireOpenAtVisit : d.requireOpenAtVisit,
    openingBufferMinutes: clamp(s.openingBufferMinutes, 0, 60, 5, d.openingBufferMinutes),
    minRating: RATING_OPTIONS.includes(s.minRating as 0) ? (s.minRating as number) : d.minRating,
    specialtyCoffee: typeof s.specialtyCoffee === "boolean" ? s.specialtyCoffee : d.specialtyCoffee,
  };
}
