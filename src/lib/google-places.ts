import { SPECIALTY_COFFEE_WORDS } from "./coffee";
import { haversine } from "./geo";
import { isRegionalType, looksForeign, looksTraditional, NEUTRAL_TYPES, REGIONAL_TYPES } from "./regional";
import type { ChargerAvailability, ChargerConnectorAvailability, Cuisine, Diet, GooglePlaceInfo, LatLon, Restaurant } from "./types";

export type { GooglePlaceInfo } from "./types";

export const MATCH_RADIUS_METERS = 250;

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
const FIELDS = [
  "places.displayName",
  "places.location",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "places.currentOpeningHours",
  "places.regularOpeningHours",
  "places.googleMapsUri",
].join(",");

export type GooglePlaceErrorCode = "not_configured" | "quota" | "billing" | "key" | "rate_limited" | "unavailable";

export const GOOGLE_PLACE_ERRORS: Record<GooglePlaceErrorCode, { status: number; message: string }> = {
  not_configured: { status: 503, message: "Google-Daten sind noch nicht eingerichtet." },
  quota: {
    status: 429,
    message: "Das Google-Kontingent ist aufgebraucht. Google-Daten sind erst wieder verfügbar, wenn das Kontingent zurückgesetzt oder erhöht wurde.",
  },
  billing: { status: 503, message: "Google-Daten sind gerade nicht verfügbar: Für das Google-Cloud-Projekt ist keine aktive Abrechnung hinterlegt." },
  key: { status: 503, message: "Google-Daten sind gerade nicht verfügbar: Der Google-API-Key ist ungültig oder nicht für die Places API freigegeben." },
  rate_limited: { status: 429, message: "Zu viele Google-Abfragen in kurzer Zeit. Bitte kurz warten und erneut versuchen." },
  unavailable: { status: 502, message: "Google-Daten konnten gerade nicht geladen werden. Du kannst Google Maps direkt öffnen." },
};

export class GooglePlaceError extends Error {
  constructor(readonly code: GooglePlaceErrorCode, detail?: string) {
    super(detail ?? code);
  }
}

type GoogleError = { error?: { code?: number; status?: string; message?: string; details?: { reason?: string }[] } };

/** Maps Google API error responses to a small set of user-facing causes. */
export function classifyGoogleError(httpStatus: number, body: unknown): GooglePlaceErrorCode {
  const err = (body as GoogleError | null)?.error;
  const reasons = (err?.details ?? []).map((d) => d.reason ?? "");
  const text = `${err?.status ?? ""} ${reasons.join(" ")} ${err?.message ?? ""}`.toUpperCase();
  if (httpStatus === 429 || text.includes("RESOURCE_EXHAUSTED") || text.includes("RATE_LIMIT_EXCEEDED") || text.includes("QUOTA")) return "quota";
  if (text.includes("BILLING")) return "billing";
  if (text.includes("API_KEY") || text.includes("SERVICE_DISABLED") || text.includes("SERVICE_BLOCKED") || httpStatus === 401 || httpStatus === 403) return "key";
  return "unavailable";
}

async function callGoogle(endpoint: string, fields: string, body: unknown, apiKey?: string) {
  if (!apiKey) throw new GooglePlaceError("not_configured");
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": fields },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
  } catch (e) {
    throw new GooglePlaceError("unavailable", String(e));
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const code = classifyGoogleError(res.status, json);
    throw new GooglePlaceError(code, `HTTP ${res.status} ${JSON.stringify(json)?.slice(0, 300)}`);
  }
  return json;
}

type Time = { day?: number; hour?: number; minute?: number };
type Hours = { openNow?: boolean; weekdayDescriptions?: string[]; periods?: { open?: Time; close?: Time }[] };
type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  location?: { latitude?: number; longitude?: number };
  shortFormattedAddress?: string;
  addressComponents?: { shortText?: string; types?: string[] }[];
  types?: string[];
  primaryType?: string;
  rating?: number;
  userRatingCount?: number;
  businessStatus?: GooglePlaceInfo["businessStatus"];
  currentOpeningHours?: Hours;
  regularOpeningHours?: Hours;
  googleMapsUri?: string;
  websiteUri?: string;
  nationalPhoneNumber?: string;
  servesVegetarianFood?: boolean;
  editorialSummary?: { text?: string };
  generativeSummary?: { overview?: { text?: string } };
  reviews?: { text?: { text?: string }; originalText?: { text?: string } }[];
};

function toInfo(place: GooglePlace, fallbackName: string): GooglePlaceInfo {
  const hours = place.currentOpeningHours ?? place.regularOpeningHours;
  return {
    name: place.displayName?.text ?? fallbackName,
    rating: typeof place.rating === "number" ? place.rating : undefined,
    ratingCount: typeof place.userRatingCount === "number" ? place.userRatingCount : undefined,
    businessStatus: place.businessStatus,
    openNow: typeof hours?.openNow === "boolean" ? hours.openNow : undefined,
    weekdayHours: Array.isArray(hours?.weekdayDescriptions) ? hours.weekdayDescriptions : undefined,
    mapsUri: typeof place.googleMapsUri === "string" ? place.googleMapsUri : undefined,
  };
}

export async function lookupGooglePlace(
  query: { name: string; address?: string } & LatLon,
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<GooglePlaceInfo | null> {
  const body = await callGoogle(ENDPOINT, FIELDS, {
    textQuery: query.address ? `${query.name}, ${query.address}` : query.name,
    languageCode: "de",
    maxResultCount: 1,
    locationBias: { circle: { center: { latitude: query.lat, longitude: query.lon }, radius: MATCH_RADIUS_METERS } },
  }, apiKey);
  const place: GooglePlace | undefined = body?.places?.[0];
  const loc = place?.location;
  if (!place || typeof loc?.latitude !== "number" || typeof loc?.longitude !== "number") return null;
  if (haversine(query, { lat: loc.latitude, lon: loc.longitude }) > MATCH_RADIUS_METERS) return null;
  return toInfo(place, query.name);
}

const NEARBY_ENDPOINT = "https://places.googleapis.com/v1/places:searchNearby";
const NEARBY_FIELDS = [
  "places.id",
  "places.displayName",
  "places.location",
  "places.shortFormattedAddress",
  "places.types",
  "places.primaryType",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "places.currentOpeningHours",
  "places.regularOpeningHours",
  "places.googleMapsUri",
  "places.websiteUri",
  "places.nationalPhoneNumber",
  "places.addressComponents",
].join(",");
export const MAX_NEARBY_CENTERS = 8;
export const MAX_NEARBY_RADIUS = 1500;

const TYPE_CUISINE: Record<string, Cuisine> = {
  italian_restaurant: "italian",
  pizza_restaurant: "pizza",
  hamburger_restaurant: "burger",
  american_restaurant: "burger",
  fast_food_restaurant: "fast_food",
  sandwich_shop: "fast_food",
  chinese_restaurant: "asian",
  japanese_restaurant: "asian",
  sushi_restaurant: "asian",
  ramen_restaurant: "asian",
  thai_restaurant: "asian",
  vietnamese_restaurant: "asian",
  korean_restaurant: "asian",
  asian_restaurant: "asian",
  indonesian_restaurant: "asian",
  turkish_restaurant: "turkish",
  greek_restaurant: "greek",
  indian_restaurant: "indian",
  mexican_restaurant: "mexican",
  cafe: "cafe",
  coffee_shop: "cafe",
  cafeteria: "cafe",
  coffee_roastery: "cafe",
};

const OSM_DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DAY_MIN = 1440;
const WEEK_MIN = 7 * DAY_MIN;
const minuteOfWeek = (t: Time) => (t.day ?? 0) * DAY_MIN + (t.hour ?? 0) * 60 + (t.minute ?? 0);
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Converts Google opening periods to an OSM opening_hours string so the existing evaluation applies.
 * Periods spanning midnight or several days are split per weekday.
 */
export function googleHoursToOsm(hours?: Hours): string | undefined {
  const periods = hours?.periods;
  if (!periods?.length) return undefined;
  if (periods.some((p) => p.open && !p.close)) return "24/7";
  const byDay = new Map<number, [number, number][]>();
  for (const { open, close } of periods) {
    if (open?.day === undefined || close?.day === undefined) continue;
    const start = minuteOfWeek(open);
    let end = minuteOfWeek(close);
    // Google's 7-day windows end at 23:59; treat that as midnight.
    if (end % DAY_MIN === DAY_MIN - 1) end += 1;
    if (end <= start) end += WEEK_MIN;
    for (let from = start; from < end; from = (Math.floor(from / DAY_MIN) + 1) * DAY_MIN) {
      const dayStart = Math.floor(from / DAY_MIN) * DAY_MIN;
      const to = Math.min(end, dayStart + DAY_MIN);
      const day = (dayStart / DAY_MIN) % 7;
      byDay.set(day, [...(byDay.get(day) ?? []), [from - dayStart, to - dayStart]]);
    }
  }
  if (!byDay.size) return undefined;
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => byDay.has(d)).map((d) => {
    const ranges = byDay.get(d)!.sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    for (const r of ranges) {
      const last = merged.at(-1);
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([...r]);
    }
    return { d, text: merged.map(([f, t]) => `${clock(f)}-${clock(t)}`).join(",") };
  });
  if (days.length === 7 && days.every((x) => x.text === "00:00-24:00")) return "24/7";
  return days.map((x) => `${OSM_DAYS[x.d]} ${x.text}`).join("; ");
}

/** Extra fields (Enterprise + Atmosphere SKU) only requested for diet or specialty coffee detection. */
const DETAIL_FIELDS = [
  "places.servesVegetarianFood",
  "places.editorialSummary",
  "places.generativeSummary",
  "places.reviews",
].join(",");

const DIET_TYPES: Partial<Record<Diet, string[]>> = {
  vegan: ["vegan_restaurant"],
  vegetarian: ["vegan_restaurant", "vegetarian_restaurant"],
};
const DIET_WORDS: Record<Diet, RegExp> = {
  vegan: /\bvegan\w*|plant[- ]based|pflanzenbasiert\w*|rein pflanzlich\w*/i,
  vegetarian: /vegetari\w*|\bveggie\w*|fleischlos\w*/i,
  gluten_free: /glutenfrei\w*|gluten[- ]free|ohne gluten|z(?:ö|oe)liaki\w*|celiac/i,
  lactose_free: /laktosefrei\w*|lactose[- ]free|ohne laktose|dairy[- ]free/i,
  halal: /\bhalal\b/i,
  kosher: /\bkoscher\b|\bkosher\b/i,
};
// "keine veganen Gerichte", "nichts Veganes", "no vegan options" ...
const NEGATION = /\b(?:kein\w*|nichts|nicht|ohne|no|not|leider)\b[^.!?]{0,25}$/i;

function excerpt(text: string, index: number, length: number) {
  const from = Math.max(0, text.lastIndexOf(" ", Math.max(0, index - 50)) + 1);
  const toSpace = text.indexOf(" ", Math.min(text.length, index + length + 50));
  const to = toSpace === -1 ? text.length : toSpace;
  return `${from > 0 ? "…" : ""}${text.slice(from, to).replace(/\s+/g, " ").trim()}${to < text.length ? "…" : ""}`;
}

/** Diets backed by Google types, the description or review texts, with a short excerpt as evidence. */
export function detectDiets(place: GooglePlace): { diets: Diet[]; evidence: Partial<Record<Diet, string>> } {
  const evidence: Partial<Record<Diet, string>> = {};
  const types = [place.primaryType ?? "", ...(place.types ?? [])];
  for (const [d, list] of Object.entries(DIET_TYPES) as [Diet, string[]][]) {
    if (list.some((t) => types.includes(t))) evidence[d] = d === "vegan" ? "Bei Google als veganes Restaurant eingetragen" : "Bei Google als vegetarisches Restaurant eingetragen";
  }
  const texts: [string, string][] = [
    ["Name", place.displayName?.text ?? ""],
    ["Beschreibung", place.editorialSummary?.text ?? ""],
    ["Zusammenfassung", place.generativeSummary?.overview?.text ?? ""],
    ...(place.reviews ?? []).flatMap((r): [string, string][] => [
      ["Bewertung", r.originalText?.text ?? ""],
      ["Bewertung", r.text?.text ?? ""],
    ]),
  ];
  for (const d of Object.keys(DIET_WORDS) as Diet[]) {
    if (evidence[d]) continue;
    for (const [source, text] of texts) {
      const m = DIET_WORDS[d].exec(text);
      if (!m || NEGATION.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
      evidence[d] = source === "Name" ? `Im Namen: „${text}“` : `${source}: „${excerpt(text, m.index, m[0].length)}“`;
      break;
    }
  }
  if (!evidence.vegetarian && place.servesVegetarianFood) evidence.vegetarian = "Laut Google gibt es vegetarische Gerichte";
  // Vegan food is always vegetarian too.
  if (evidence.vegan && !evidence.vegetarian) evidence.vegetarian = evidence.vegan;
  return { diets: Object.keys(DIET_WORDS).filter((d) => evidence[d as Diet]) as Diet[], evidence };
}

/** A roastery (Google type) or a place that calls itself specialty coffee in its name or texts. */
function isSpecialtyCoffee(place: GooglePlace): boolean {
  if ([place.primaryType, ...(place.types ?? [])].includes("coffee_roastery")) return true;
  const texts = [
    place.displayName?.text,
    place.editorialSummary?.text,
    place.generativeSummary?.overview?.text,
    ...(place.reviews ?? []).flatMap((r) => [r.originalText?.text, r.text?.text]),
  ];
  return texts.some((text = "") => {
    const m = SPECIALTY_COFFEE_WORDS.exec(text);
    return !!m && !NEGATION.test(text.slice(Math.max(0, m.index - 40), m.index));
  });
}

const countryOf = (place: GooglePlace) =>
  place.addressComponents?.find((c) => c.types?.includes("country"))?.shortText?.toUpperCase();

const SNACK_PRIMARY = ["fast_food_restaurant", "hamburger_restaurant", "sandwich_shop", "meal_takeaway"];

/**
 * "Regional" means traditional sit-down places with the local cuisine of their country: no snack bars and
 * no places that also serve a foreign cuisine (e.g. a French restaurant in Germany).
 */
function isRegionalPlace(place: GooglePlace, types: string[], name: string, country?: string) {
  if (SNACK_PRIMARY.includes(place.primaryType ?? "") || looksForeign(name, country)) return false;
  const foreign = types.some(
    (t) => (t.endsWith("_restaurant") && !NEUTRAL_TYPES.has(t) && !isRegionalType(t, country)) || t === "sandwich_shop",
  );
  if (foreign) return false;
  return types.some((t) => isRegionalType(t, country)) || (types.includes("restaurant") && looksTraditional(name, country));
}

export function placeToRestaurant(place: GooglePlace): Restaurant | undefined {
  const name = place.displayName?.text?.trim();
  const lat = place.location?.latitude;
  const lon = place.location?.longitude;
  if (!place.id || !name || typeof lat !== "number" || typeof lon !== "number") return undefined;
  if (place.businessStatus === "CLOSED_PERMANENTLY" || place.businessStatus === "CLOSED_TEMPORARILY") return undefined;
  const types = place.types ?? [];
  const all = [place.primaryType ?? "", ...types];
  const country = countryOf(place);
  const cuisines = new Set<Cuisine>();
  for (const t of all) if (TYPE_CUISINE[t]) cuisines.add(TYPE_CUISINE[t]);
  if (isRegionalPlace(place, all, name, country)) cuisines.add("regional");
  if (cuisines.size === 0) cuisines.add("other");
  const { diets, evidence } = detectDiets(place);
  return {
    id: `google/${place.id}`,
    lat,
    lon,
    name,
    address: place.shortFormattedAddress,
    // The first cuisine is shown on the card, so a café that is also an inn shows up as the inn.
    cuisines: [...cuisines].sort((x, y) => Number(x === "cafe") - Number(y === "cafe")),
    diets,
    dietsNo: [],
    openingHours: googleHoursToOsm(place.currentOpeningHours ?? place.regularOpeningHours),
    website: place.websiteUri,
    phone: place.nationalPhoneNumber,
    ...(country ? { country } : {}),
    specialtyCoffee: cuisines.has("cafe") && isSpecialtyCoffee(place),
    google: { ...toInfo(place, name), ...(diets.length ? { dietEvidence: evidence } : {}) },
  };
}

const SNACK_TYPES = ["fast_food_restaurant", "hamburger_restaurant", "sandwich_shop", "meal_takeaway", "cafe", "coffee_shop", "coffee_roastery", "bakery"];
// Cuisines that are not local anywhere along a European trip.
const NON_LOCAL_TYPES = [
  "pizza_restaurant", "chinese_restaurant", "japanese_restaurant", "sushi_restaurant", "thai_restaurant", "vietnamese_restaurant",
  "indian_restaurant", "mexican_restaurant", "middle_eastern_restaurant", "asian_restaurant", "korean_restaurant", "american_restaurant",
];
const CUISINE_TYPES: Record<Cuisine, string[]> = {
  regional: ["restaurant", ...REGIONAL_TYPES],
  italian: ["italian_restaurant", "pizza_restaurant"],
  pizza: ["pizza_restaurant"],
  burger: ["hamburger_restaurant", "fast_food_restaurant"],
  fast_food: ["fast_food_restaurant", "hamburger_restaurant", "sandwich_shop"],
  asian: ["chinese_restaurant", "japanese_restaurant", "sushi_restaurant", "thai_restaurant", "vietnamese_restaurant", "ramen_restaurant", "indonesian_restaurant"],
  turkish: ["turkish_restaurant", "middle_eastern_restaurant"],
  greek: ["greek_restaurant"],
  indian: ["indian_restaurant"],
  mexican: ["mexican_restaurant"],
  cafe: ["cafe", "coffee_shop", "coffee_roastery"],
  other: ["restaurant"],
};
const DEFAULT_TYPES = ["restaurant", "fast_food_restaurant", "cafe", "coffee_shop"];
const CUISINE_QUERY: Record<Cuisine, string> = {
  regional: "traditionelles Restaurant regionale Küche",
  italian: "italienisches Restaurant",
  pizza: "Pizzeria",
  burger: "Burger",
  fast_food: "Fast Food",
  asian: "asiatisches Restaurant",
  turkish: "türkisches Restaurant",
  greek: "griechisches Restaurant",
  indian: "indisches Restaurant",
  mexican: "mexikanisches Restaurant",
  cafe: "Café",
  other: "Restaurant",
};
export const MAX_ROUTE_CUISINES = 3;

/**
 * Narrows the Google search to the chosen cuisines and leaves out excluded ones, so the 20 results
 * are not used up by unrelated places.
 */
export function nearbyTypes(cuisines: Cuisine[], excluded: Cuisine[] = []): { includedTypes: string[]; excludedPrimaryTypes?: string[] } {
  // Regional types depend on the country, so excluding "regional" is only applied after the search.
  const skip = new Set(excluded.filter((c) => c !== "regional").flatMap((c) => CUISINE_TYPES[c]).filter((t) => t !== "restaurant"));
  const wanted = cuisines.length ? [...new Set(cuisines.flatMap((c) => CUISINE_TYPES[c]))] : DEFAULT_TYPES;
  const includedTypes = wanted.filter((t) => !skip.has(t));
  if (!includedTypes.length) includedTypes.push("restaurant");
  // Only traditional sit-down places are wanted, so skip snack bars and cuisines that are foreign everywhere.
  if (cuisines.length === 1 && cuisines[0] === "regional") [...SNACK_TYPES, ...NON_LOCAL_TYPES].forEach((t) => skip.add(t));
  const excludedPrimaryTypes = [...skip].filter((t) => !includedTypes.includes(t));
  return excludedPrimaryTypes.length ? { includedTypes, excludedPrimaryTypes } : { includedTypes };
}

function collect(responses: unknown[]): Restaurant[] {
  const out = new Map<string, Restaurant>();
  for (const body of responses) {
    for (const place of ((body as { places?: GooglePlace[] } | null)?.places ?? [])) {
      const r = placeToRestaurant(place);
      if (r && !out.has(r.id)) out.set(r.id, r);
    }
  }
  return [...out.values()];
}

// "vegane Optionen" finds places that offer vegan dishes, not only vegan restaurants.
const DIET_QUERY: Partial<Record<Diet, string>> = { vegan: "vegane Optionen", vegetarian: "vegetarisch", gluten_free: "glutenfrei", halal: "halal" };

/**
 * With a diet or specialty coffee chosen, asks Google for reviews and descriptions too. If Google rejects these fields,
 * the search runs without them rather than failing.
 */
async function callWithDetails(endpoint: string, body: unknown, details: boolean, apiKey: string) {
  if (!details) return callGoogle(endpoint, NEARBY_FIELDS, body, apiKey);
  try {
    return await callGoogle(endpoint, `${NEARBY_FIELDS},${DETAIL_FIELDS}`, body, apiKey);
  } catch (e) {
    // Google may refuse the extra fields with a permission error (classified as "key"); the base search still works.
    if (e instanceof GooglePlaceError && (e.code === "unavailable" || e.code === "key")) return callGoogle(endpoint, NEARBY_FIELDS, body, apiKey);
    throw e;
  }
}

/** Text query for a cuisine; a chosen diet steers Google to places mentioning it (e.g. "vegan"). */
const dietWords = (diets: Diet[]) => diets.map((d) => DIET_QUERY[d]).filter(Boolean).join(" ");

/**
 * Specialty coffee is not a place type, so the text names it. A plain "Café" query would return 20 ordinary cafés
 * per route section, and the specialty filter would keep almost none of them.
 */
const SPECIALTY_QUERY = "Specialty Coffee Kaffeerösterei";

export function routeQuery(cuisine: Cuisine, diets: Diet[] = [], specialtyCoffee = false) {
  const base = specialtyCoffee ? SPECIALTY_QUERY : CUISINE_QUERY[cuisine];
  const words = dietWords(diets);
  return words ? `${base} ${words}` : base;
}

/** Text query for places near a charger that mention the diet, e.g. "Restaurant vegan"; undefined without such a diet. */
export function dietQuery(cuisines: Cuisine[], diets: Diet[]) {
  if (!dietWords(diets)) return undefined;
  return cuisines.length === 1 ? routeQuery(cuisines[0], diets) : `Restaurant ${dietWords(diets)}`;
}

const box = (c: LatLon, radiusM: number) => {
  const dLat = radiusM / 111320;
  const dLon = radiusM / (111320 * Math.cos((c.lat * Math.PI) / 180));
  return { low: { latitude: c.lat - dLat, longitude: c.lon - dLon }, high: { latitude: c.lat + dLat, longitude: c.lon + dLon } };
};

/** Restaurants of the chosen cuisines along a route (Text Search "search along route"). */
export async function searchGoogleAlongRoute(
  encodedPolyline: string,
  cuisines: Cuisine[],
  diets: Diet[] = [],
  specialtyCoffee = false,
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<Restaurant[]> {
  if (!apiKey) throw new GooglePlaceError("not_configured");
  const details = diets.length > 0 || specialtyCoffee;
  const responses = await Promise.all(
    cuisines.slice(0, MAX_ROUTE_CUISINES).map((c) =>
      callWithDetails(ENDPOINT, {
        textQuery: routeQuery(c, diets, specialtyCoffee && c === "cafe"),
        languageCode: "de",
        regionCode: "de",
        pageSize: 20,
        searchAlongRouteParameters: { polyline: { encodedPolyline } },
      }, details, apiKey),
    ),
  );
  return collect(responses);
}

/** Restaurants around each center via Places Nearby Search; closed places are dropped. */
export async function searchGoogleRestaurants(
  centers: LatLon[],
  radiusM: number,
  cuisines: Cuisine[] = [],
  diets: Diet[] = [],
  excluded: Cuisine[] = [],
  specialtyCoffee = false,
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<Restaurant[]> {
  if (!apiKey) throw new GooglePlaceError("not_configured");
  const types = nearbyTypes(cuisines, excluded);
  const details = diets.length > 0 || specialtyCoffee;
  const responses = await Promise.all(
    centers.map((c) =>
      callWithDetails(NEARBY_ENDPOINT, {
        ...types,
        maxResultCount: 20,
        rankPreference: "DISTANCE",
        languageCode: "de",
        regionCode: "de",
        locationRestriction: { circle: { center: { latitude: c.lat, longitude: c.lon }, radius: radiusM } },
      }, details, apiKey),
    ),
  );
  // Nearby Search returns only the 20 closest places, so a vegan place or a specialty café a bit further away would
  // be cut off. A text search ranks by relevance (incl. reviews) and finds those too.
  const textQueries = [dietQuery(cuisines, diets), specialtyCoffee ? SPECIALTY_QUERY : undefined].filter((q): q is string => !!q);
  const textResponses = await Promise.all(
    textQueries.flatMap((textQuery) =>
      centers.map((c) =>
        callWithDetails(ENDPOINT, {
          textQuery,
          languageCode: "de",
          regionCode: "de",
          pageSize: 20,
          locationRestriction: { rectangle: box(c, radiusM) },
        }, details, apiKey).catch((e) => {
          console.warn("google text search failed", e instanceof Error ? e.message : e);
          return null;
        }),
      ),
    ),
  );
  return collect([...textResponses, ...responses]);
}

const EV_FIELDS = ["places.id", "places.displayName", "places.location", "places.evChargeOptions", "places.googleMapsUri"].join(",");
export const CHARGER_MATCH_METERS = 150;

type EvPlace = {
  displayName?: { text?: string };
  location?: { latitude?: number; longitude?: number };
  googleMapsUri?: string;
  evChargeOptions?: {
    connectorCount?: number;
    connectorAggregation?: {
      type?: string;
      maxChargeRateKw?: number;
      count?: number;
      availableCount?: number;
      outOfServiceCount?: number;
      availabilityLastUpdateTime?: string;
    }[];
  };
};

const EV_CONNECTORS: Record<string, ChargerConnectorAvailability["type"]> = {
  EV_CONNECTOR_TYPE_CCS_COMBO_2: "ccs2",
  EV_CONNECTOR_TYPE_TYPE_2: "type2",
  EV_CONNECTOR_TYPE_CHADEMO: "chademo",
  EV_CONNECTOR_TYPE_TESLA: "tesla",
};
const CONNECTOR_ORDER: ChargerConnectorAvailability["type"][] = ["ccs2", "type2", "chademo", "tesla", "other"];
const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined);

/** Sums Google's connector aggregations; availability is only set where Google has live data. */
export function parseEvChargeOptions(place: EvPlace): ChargerAvailability | null {
  const aggs = place.evChargeOptions?.connectorAggregation ?? [];
  const connectors: ChargerConnectorAvailability[] = [];
  let updatedAt: string | undefined;
  for (const a of aggs) {
    const n = count(a.count);
    if (!n) continue;
    const available = count(a.availableCount);
    const outOfService = count(a.outOfServiceCount);
    connectors.push({
      type: EV_CONNECTORS[a.type ?? ""] ?? "other",
      maxPowerKW: typeof a.maxChargeRateKw === "number" && a.maxChargeRateKw > 0 ? Math.round(a.maxChargeRateKw) : undefined,
      count: n,
      ...(available !== undefined ? { available: Math.min(n, available) } : {}),
      ...(outOfService !== undefined ? { outOfService: Math.min(n, outOfService) } : {}),
    });
    const t = a.availabilityLastUpdateTime;
    if (available !== undefined && t && !Number.isNaN(Date.parse(t)) && (!updatedAt || t > updatedAt)) updatedAt = t;
  }
  if (!connectors.length) return null;
  connectors.sort((x, y) => CONNECTOR_ORDER.indexOf(x.type) - CONNECTOR_ORDER.indexOf(y.type) || (y.maxPowerKW ?? 0) - (x.maxPowerKW ?? 0));
  const live = connectors.filter((c) => c.available !== undefined);
  const sum = (list: ChargerConnectorAvailability[], f: (c: ChargerConnectorAvailability) => number | undefined) =>
    list.reduce((a, c) => a + (f(c) ?? 0), 0);
  return {
    name: place.displayName?.text ?? "Ladestation",
    connectors,
    total: sum(connectors, (c) => c.count),
    ...(live.length
      ? { available: sum(live, (c) => c.available), liveTotal: sum(live, (c) => c.count), outOfService: sum(live, (c) => c.outOfService) }
      : {}),
    ...(updatedAt ? { updatedAt: new Date(updatedAt).toISOString() } : {}),
    ...(place.googleMapsUri ? { mapsUri: place.googleMapsUri } : {}),
  };
}

const GENERIC_WORDS = new Set(["ladestation", "ladesäule", "ladepunkt", "ladepark", "charging", "station", "chargers", "supercharger", "parkplatz"]);
const words = (s: string) =>
  new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w)));

/**
 * Live connector availability of the charger at this spot (Google Places "evChargeOptions").
 * Several operators can share a site, so a place whose name matches the charger's name or operator wins.
 */
export async function lookupChargerAvailability(
  query: LatLon & { name?: string },
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<ChargerAvailability | null> {
  const body = await callGoogle(NEARBY_ENDPOINT, EV_FIELDS, {
    includedTypes: ["electric_vehicle_charging_station"],
    maxResultCount: 5,
    rankPreference: "DISTANCE",
    languageCode: "de",
    locationRestriction: { circle: { center: { latitude: query.lat, longitude: query.lon }, radius: CHARGER_MATCH_METERS } },
  }, apiKey);
  const wanted = words(query.name ?? "");
  const places = ((body as { places?: EvPlace[] } | null)?.places ?? [])
    .map((p) => ({ p, d: haversine(query, { lat: p.location?.latitude ?? NaN, lon: p.location?.longitude ?? NaN }), info: parseEvChargeOptions(p) }))
    .filter((x) => x.info && x.d <= CHARGER_MATCH_METERS)
    .map((x) => ({ ...x, named: [...words(x.p.displayName?.text ?? "")].some((w) => wanted.has(w)) }))
    .sort((a, b) => Number(b.named) - Number(a.named) || a.d - b.d);
  return places[0]?.info ?? null;
}
