import { haversine } from "./geo";
import { looksForeign, looksTraditionalGerman } from "./osm";
import type { Cuisine, Diet, GooglePlaceInfo, LatLon, Restaurant } from "./types";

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
].join(",");
export const MAX_NEARBY_CENTERS = 8;
export const MAX_NEARBY_RADIUS = 1500;

const TYPE_CUISINE: Record<string, Cuisine> = {
  german_restaurant: "german",
  bavarian_restaurant: "german",
  austrian_restaurant: "german",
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

/** Extra fields (Enterprise + Atmosphere SKU) only requested when a diet is chosen. */
const DIET_FIELDS = [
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

export function placeToRestaurant(place: GooglePlace): Restaurant | undefined {
  const name = place.displayName?.text?.trim();
  const lat = place.location?.latitude;
  const lon = place.location?.longitude;
  if (!place.id || !name || typeof lat !== "number" || typeof lon !== "number") return undefined;
  if (place.businessStatus === "CLOSED_PERMANENTLY" || place.businessStatus === "CLOSED_TEMPORARILY") return undefined;
  const types = place.types ?? [];
  const cuisines = new Set<Cuisine>();
  for (const t of [place.primaryType ?? "", ...types]) if (TYPE_CUISINE[t]) cuisines.add(TYPE_CUISINE[t]);
  // "Deutsch" means traditional sit-down inns: no snack bars and no places that also serve a foreign cuisine.
  const foreign = [...cuisines].some((c) => c !== "german" && c !== "cafe") || looksForeign(name);
  if (cuisines.has("german") && (place.primaryType === "fast_food_restaurant" || foreign)) cuisines.delete("german");
  if (cuisines.size === 0 && types.includes("restaurant") && looksTraditionalGerman(name)) cuisines.add("german");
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
    google: { ...toInfo(place, name), ...(diets.length ? { dietEvidence: evidence } : {}) },
  };
}

const SNACK_TYPES = ["fast_food_restaurant", "hamburger_restaurant", "sandwich_shop", "meal_takeaway", "cafe", "coffee_shop", "bakery"];
const FOREIGN_TYPES = [
  "italian_restaurant", "pizza_restaurant", "chinese_restaurant", "japanese_restaurant", "sushi_restaurant", "thai_restaurant",
  "vietnamese_restaurant", "indian_restaurant", "greek_restaurant", "turkish_restaurant", "mexican_restaurant", "middle_eastern_restaurant",
];
const CUISINE_TYPES: Record<Cuisine, string[]> = {
  german: ["restaurant"],
  italian: ["italian_restaurant", "pizza_restaurant"],
  pizza: ["pizza_restaurant"],
  burger: ["hamburger_restaurant", "fast_food_restaurant"],
  fast_food: ["fast_food_restaurant", "hamburger_restaurant", "sandwich_shop"],
  asian: ["chinese_restaurant", "japanese_restaurant", "sushi_restaurant", "thai_restaurant", "vietnamese_restaurant", "ramen_restaurant", "indonesian_restaurant"],
  turkish: ["turkish_restaurant", "middle_eastern_restaurant"],
  greek: ["greek_restaurant"],
  indian: ["indian_restaurant"],
  mexican: ["mexican_restaurant"],
  cafe: ["cafe", "coffee_shop"],
  other: ["restaurant"],
};
const CUISINE_QUERY: Record<Cuisine, string> = {
  german: "Gasthaus Wirtshaus deutsche Küche",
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

/** Narrows the Google search to the chosen cuisines so the 20 results are not used up by unrelated places. */
export function nearbyTypes(cuisines: Cuisine[]): { includedTypes: string[]; excludedPrimaryTypes?: string[] } {
  if (!cuisines.length) return { includedTypes: ["restaurant", "fast_food_restaurant", "cafe", "coffee_shop"] };
  const includedTypes = [...new Set(cuisines.flatMap((c) => CUISINE_TYPES[c]))];
  // Only traditional sit-down German places are wanted, so skip snack bars and foreign cuisines.
  if (cuisines.length === 1 && cuisines[0] === "german") return { includedTypes, excludedPrimaryTypes: [...SNACK_TYPES, ...FOREIGN_TYPES] };
  return { includedTypes };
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

const DIET_QUERY: Partial<Record<Diet, string>> = { vegan: "vegan", vegetarian: "vegetarisch", gluten_free: "glutenfrei", halal: "halal" };

/**
 * With a diet chosen, asks Google for reviews and descriptions too. If Google rejects these fields,
 * the search runs without them rather than failing.
 */
async function callWithDiets(endpoint: string, body: unknown, diets: Diet[], apiKey: string) {
  if (!diets.length) return callGoogle(endpoint, NEARBY_FIELDS, body, apiKey);
  try {
    return await callGoogle(endpoint, `${NEARBY_FIELDS},${DIET_FIELDS}`, body, apiKey);
  } catch (e) {
    if (e instanceof GooglePlaceError && e.code === "unavailable") return callGoogle(endpoint, NEARBY_FIELDS, body, apiKey);
    throw e;
  }
}

/** Text query for a cuisine; a chosen diet steers Google to places mentioning it (e.g. "vegan"). */
const dietWords = (diets: Diet[]) => diets.map((d) => DIET_QUERY[d]).filter(Boolean).join(" ");

export function routeQuery(cuisine: Cuisine, diets: Diet[] = []) {
  const words = dietWords(diets);
  return words ? `${CUISINE_QUERY[cuisine]} ${words}` : CUISINE_QUERY[cuisine];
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
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<Restaurant[]> {
  if (!apiKey) throw new GooglePlaceError("not_configured");
  const responses = await Promise.all(
    cuisines.slice(0, MAX_ROUTE_CUISINES).map((c) =>
      callWithDiets(ENDPOINT, {
        textQuery: routeQuery(c, diets),
        languageCode: "de",
        regionCode: "de",
        pageSize: 20,
        searchAlongRouteParameters: { polyline: { encodedPolyline } },
      }, diets, apiKey),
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
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<Restaurant[]> {
  if (!apiKey) throw new GooglePlaceError("not_configured");
  const types = nearbyTypes(cuisines);
  const responses = await Promise.all(
    centers.map((c) =>
      callWithDiets(NEARBY_ENDPOINT, {
        ...types,
        maxResultCount: 20,
        rankPreference: "DISTANCE",
        languageCode: "de",
        regionCode: "de",
        locationRestriction: { circle: { center: { latitude: c.lat, longitude: c.lon }, radius: radiusM } },
      }, diets, apiKey),
    ),
  );
  // Nearby Search returns only the 20 closest places, so a vegan place a bit further away would be cut off.
  // A text search ranks by relevance (incl. reviews) and finds those too.
  const textQuery = dietQuery(cuisines, diets);
  const dietResponses = textQuery
    ? await Promise.all(
        centers.map((c) =>
          callWithDiets(ENDPOINT, {
            textQuery,
            languageCode: "de",
            regionCode: "de",
            pageSize: 20,
            locationRestriction: { rectangle: box(c, radiusM) },
          }, diets, apiKey).catch((e) => {
            console.warn("google diet text search failed", e instanceof Error ? e.message : e);
            return null;
          }),
        ),
      )
    : [];
  return collect([...dietResponses, ...responses]);
}
