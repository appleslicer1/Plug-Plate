import { GOOGLE_PLACE_ERRORS, GooglePlaceError, MAX_NEARBY_CENTERS, MAX_NEARBY_RADIUS, searchGoogleRestaurants } from "@/lib/google-places";
import { createRateLimit } from "@/lib/rate-limit";
import { parseLatLon } from "@/lib/validate";

const rateLimited = createRateLimit(20);

const fail = (code: keyof typeof GOOGLE_PLACE_ERRORS) =>
  Response.json({ error: GOOGLE_PLACE_ERRORS[code].message, code }, { status: GOOGLE_PLACE_ERRORS[code].status });

/** Restaurants around the given chargers from Google Places. Results are not stored. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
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
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  if (!process.env.GOOGLE_PLACES_API_KEY) return fail("not_configured");
  if (rateLimited(request)) return fail("rate_limited");

  try {
    const restaurants = await searchGoogleRestaurants(centers, Math.round(radius));
    return Response.json({ restaurants }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const code = e instanceof GooglePlaceError ? e.code : "unavailable";
    console.error("google restaurant search failed", code, e instanceof Error ? e.message : e);
    return fail(code);
  }
}
