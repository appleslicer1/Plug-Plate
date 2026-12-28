import {
  GOOGLE_PLACE_ERRORS,
  GooglePlaceError,
  MAX_NEARBY_CENTERS,
  MAX_NEARBY_RADIUS,
  MAX_ROUTE_CUISINES,
  searchGoogleAlongRoute,
  searchGoogleRestaurants,
} from "@/lib/google-places";
import { createRateLimit } from "@/lib/rate-limit";
import { CUISINES, DIETS } from "@/lib/settings";
import type { Cuisine, Diet } from "@/lib/types";
import { parseLatLon } from "@/lib/validate";

const rateLimited = createRateLimit(60);
const CUISINE_IDS = new Set<string>(CUISINES.map((c) => c.id));
const DIET_IDS = new Set<string>(DIETS.map((d) => d.id));

const fail = (code: keyof typeof GOOGLE_PLACE_ERRORS) =>
  Response.json({ error: GOOGLE_PLACE_ERRORS[code].message, code }, { status: GOOGLE_PLACE_ERRORS[code].status });
const invalid = () => Response.json({ error: "Ungültige Anfrage" }, { status: 400 });

/**
 * Restaurants from Google Places, either around chargers ({centers, radius}) or along a route
 * ({polyline}). Results are not stored.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const cuisineList = (v: unknown): Cuisine[] => (Array.isArray(v) ? [...new Set<Cuisine>(v.filter((c) => CUISINE_IDS.has(c as string)))] : []);
  const cuisines = cuisineList(body?.cuisines);
  const excluded = cuisineList(body?.excluded);
  const diets: Diet[] = Array.isArray(body?.diets) ? [...new Set<Diet>(body.diets.filter((d: unknown) => DIET_IDS.has(d as string)))] : [];
  const polyline = typeof body?.polyline === "string" ? body.polyline : undefined;
  const specialtyCoffee = body?.specialtyCoffee === true;
  let search: () => Promise<unknown>;
  if (polyline !== undefined) {
    if (!polyline || polyline.length > 20000 || !cuisines.length || cuisines.length > MAX_ROUTE_CUISINES) return invalid();
    search = () => searchGoogleAlongRoute(polyline, cuisines, diets, specialtyCoffee);
  } else {
    const centers = Array.isArray(body?.centers) ? body.centers.map(parseLatLon) : [];
    const radius = Number(body?.radius);
    if (
      !centers.length ||
      centers.length > MAX_NEARBY_CENTERS ||
      centers.some((c: unknown) => !c) ||
      !Number.isFinite(radius) ||
      radius < 50 ||
      radius > MAX_NEARBY_RADIUS
    ) {
      return invalid();
    }
    search = () => searchGoogleRestaurants(centers, Math.round(radius), cuisines, diets, excluded, specialtyCoffee);
  }
  if (!process.env.GOOGLE_PLACES_API_KEY) return fail("not_configured");
  if (rateLimited(request)) return fail("rate_limited");

  try {
    const restaurants = await search();
    return Response.json({ restaurants }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const code = e instanceof GooglePlaceError ? e.code : "unavailable";
    console.error("google restaurant search failed", code, e instanceof Error ? e.message : e);
    return fail(code);
  }
}
