import type { ChargingStation, ConnectorType, Cuisine, Diet, Restaurant } from "./types";

export type OsmElement = {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

const SOCKET_KEYS: Record<ConnectorType, string> = {
  ccs2: "socket:type2_combo",
  type2: "socket:type2",
  chademo: "socket:chademo",
};

/** Parses values like "150 kW", "22kW;11 kW", "50000 W" into the max kW. */
export function parsePowerKW(value?: string): number | undefined {
  if (!value) return undefined;
  let best: number | undefined;
  for (const part of value.split(/[;,]/)) {
    const m = part.trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*(kw|w|kva)?$/);
    if (!m) continue;
    let n = parseFloat(m[1].replace(",", "."));
    if (m[2] === "w" || (!m[2] && n > 1000)) n = n / 1000;
    if (n > 0 && n < 2000) best = Math.max(best ?? 0, Math.round(n));
  }
  return best;
}

const present = (v?: string) => v !== undefined && v !== "no" && v !== "0";

function coordOf(el: OsmElement) {
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  return lat === undefined || lon === undefined ? undefined : { lat, lon };
}

export function parseStation(el: OsmElement): ChargingStation | undefined {
  const t = el.tags ?? {};
  const c = coordOf(el);
  if (!c || t.amenity !== "charging_station") return undefined;
  const connectors = (Object.keys(SOCKET_KEYS) as ConnectorType[]).filter((k) => present(t[SOCKET_KEYS[k]]));
  const powerKW: Partial<Record<ConnectorType, number>> = {};
  for (const k of connectors) {
    const p = parsePowerKW(t[`${SOCKET_KEYS[k]}:output`]);
    if (p !== undefined) powerKW[k] = p;
  }
  const powers = [
    ...Object.values(powerKW),
    parsePowerKW(t["charging_station:output"]),
    parsePowerKW(t["maxpower"]),
  ].filter((x): x is number => x !== undefined);
  const capacity = parseInt(t.capacity ?? "", 10);
  return {
    id: `${el.type}/${el.id}`,
    ...c,
    name: t.name || t.brand || t.operator || "Ladestation",
    operatorName: t.operator || t.brand || t.network,
    maxPowerKW: powers.length ? Math.max(...powers) : undefined,
    connectors,
    ...(Object.keys(powerKW).length ? { powerKW } : {}),
    pointCount: Number.isFinite(capacity) ? capacity : undefined,
  };
}

// "Deutsch" means traditional inns, so these tags count only for sit-down restaurants (see isTraditionalGerman).
const GERMAN_CUISINES = new Set([
  "german", "regional", "bavarian", "franconian", "swabian", "baden", "hessian", "palatine", "saxon",
  "thuringian", "westphalian", "rhenish", "frisian", "north_german", "austrian", "tyrolean", "alpine", "schnitzel",
]);
const TRADITIONAL_NAME =
  /gasthaus|gasthof|gaststätte|gaststube|wirtshaus|wirtschaft|brauhaus|brauerei|bräu|stüberl|stube|ratskeller|keller|schänke|schenke|biergarten|hütte|krug|(^|[\s-])alm($|[\s-])|^(zum|zur|zu den)\s/i;
const FOREIGN_NAME = /pizz|sushi|döner|doner|kebab|asia|china|thai|wok|burger|taco|curry|indian|griech|hellas|olymp|akropolis|italia|trattoria|osteria|ristorante|taverne|mediterran|nostrum|balkan|dalmatien/i;

const CUISINE_MAP: Record<string, Cuisine> = {
  italian: "italian",
  pasta: "italian",
  pizza: "pizza",
  burger: "burger",
  american: "burger",
  fast_food: "fast_food",
  chinese: "asian",
  japanese: "asian",
  sushi: "asian",
  thai: "asian",
  vietnamese: "asian",
  korean: "asian",
  asian: "asian",
  ramen: "asian",
  noodle: "asian",
  turkish: "turkish",
  kebab: "turkish",
  doner: "turkish",
  döner: "turkish",
  greek: "greek",
  indian: "indian",
  mexican: "mexican",
  "tex-mex": "mexican",
  burrito: "mexican",
  coffee_shop: "cafe",
  cake: "cafe",
};

/** Classic inn names ("Gasthof …", "Zum …") that are not foreign cuisine. */
export const looksForeign = (name: string) => FOREIGN_NAME.test(name);
export const looksTraditionalGerman = (name: string) => TRADITIONAL_NAME.test(name) && !looksForeign(name);

const DIET_KEYS: Diet[] = ["vegan", "vegetarian", "gluten_free", "lactose_free", "halal", "kosher"];
const FORMER_AMENITY_KEYS = ["disused:amenity", "abandoned:amenity", "was:amenity"];

/** Sit-down, non-chain restaurants with German/regional cuisine or a classic inn name. */
function isTraditionalGerman(t: Record<string, string>, raw: string[], hasOtherCuisine: boolean) {
  if (t.amenity !== "restaurant" || t.brand || t["brand:wikidata"]) return false;
  if (raw.some((r) => GERMAN_CUISINES.has(r))) return true;
  return !hasOtherCuisine && looksTraditionalGerman(t.name);
}

export function parseRestaurant(el: OsmElement): Restaurant | undefined {
  const t = el.tags ?? {};
  const c = coordOf(el);
  if (!c || !t.name || !["restaurant", "fast_food", "cafe"].includes(t.amenity)) return undefined;
  if (
    t.disused === "yes" ||
    t.abandoned === "yes" ||
    FORMER_AMENITY_KEYS.some((key) => t[key] === t.amenity) ||
    /^(?:24\/7\s+)?(?:closed|off)$/i.test(t.opening_hours?.trim() ?? "")
  ) return undefined;
  const raw = (t.cuisine ?? "").toLowerCase().split(";").map((s) => s.trim()).filter(Boolean);
  const cuisines = new Set<Cuisine>();
  for (const r of raw) if (CUISINE_MAP[r]) cuisines.add(CUISINE_MAP[r]);
  if (isTraditionalGerman(t, raw, cuisines.size > 0)) cuisines.add("german");
  if (t.amenity === "cafe") cuisines.add("cafe");
  if (t.amenity === "fast_food") cuisines.add("fast_food");
  if (cuisines.size === 0) cuisines.add("other");
  const diets: Diet[] = [];
  const dietsNo: Diet[] = [];
  for (const d of DIET_KEYS) {
    const v = t[`diet:${d}`];
    // "cuisine=vegan" or a name like "Vegan Kitchen" count as well.
    const named = (d === "vegan" || d === "vegetarian") && (raw.includes(d) || new RegExp(`\\b${d}`, "i").test(t.name ?? ""));
    if (v === "yes" || v === "only" || (named && v !== "no")) diets.push(d);
    else if (v === "no") dietsNo.push(d);
  }
  // Vegan food is always vegetarian too.
  if (diets.includes("vegan") && !diets.includes("vegetarian")) diets.push("vegetarian");
  const street = t["addr:street"] && [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ");
  const locality = [t["addr:postcode"], t["addr:city"] || t["addr:place"]].filter(Boolean).join(" ");
  return {
    id: `${el.type}/${el.id}`,
    ...c,
    name: t.name,
    address: [street, locality].filter(Boolean).join(", ") || undefined,
    cuisines: [...cuisines],
    cuisineRaw: raw[0],
    diets,
    dietsNo,
    openingHours: t.opening_hours,
    website: t.website || t["contact:website"],
    phone: t.phone || t["contact:phone"],
  };
}
