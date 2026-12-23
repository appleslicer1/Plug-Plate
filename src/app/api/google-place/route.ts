import { GOOGLE_PLACE_ERRORS, GooglePlaceError, lookupGooglePlace } from "@/lib/google-places";
import { parseLatLon } from "@/lib/validate";

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 15;
const hits = new Map<string, number[]>();

// Best effort per instance; Google Cloud quotas remain the hard limit.
function rateLimited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) return true;
  recent.push(now);
  if (hits.size > 1000) hits.delete(hits.keys().next().value!);
  hits.set(ip, recent);
  return false;
}

const fail = (code: keyof typeof GOOGLE_PLACE_ERRORS) =>
  Response.json({ error: GOOGLE_PLACE_ERRORS[code].message, code }, { status: GOOGLE_PLACE_ERRORS[code].status });

/** On-demand Google Places lookup (rating, current hours, business status). Results are not stored. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const pos = parseLatLon(body);
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
  const address = typeof body?.address === "string" ? body.address.trim().slice(0, 200) : undefined;
  if (!pos || name.length < 2) return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  if (!process.env.GOOGLE_PLACES_API_KEY) return fail("not_configured");

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (rateLimited(ip)) return fail("rate_limited");

  try {
    const place = await lookupGooglePlace({ name, address, ...pos });
    return Response.json({ place }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const code = e instanceof GooglePlaceError ? e.code : "unavailable";
    console.error("google place lookup failed", code, e instanceof Error ? e.message : e);
    return fail(code);
  }
}
