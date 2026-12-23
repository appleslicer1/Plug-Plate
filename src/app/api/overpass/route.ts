import { UserFacingError } from "@/lib/errors";
import { realServices } from "@/lib/services/real";

export const maxDuration = 60;

// Only accept the query shapes the planner generates, so this is not an open proxy.
const ALLOWED = /^\[out:json\]\[timeout:25\];\((nwr\["amenity"(="charging_station"\]\["socket:[a-z0-9_]+"\]|~"\^\(restaurant\|fast_food\|cafe\)\$"\]\["name"\])\(around:[0-9.,-]+\);)+\);out center tags;$/;

/** Fallback when the device cannot reach Overpass directly; results are cached in Neon. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const query = body?.query;
  if (typeof query !== "string" || query.length > 60000 || !ALLOWED.test(query)) {
    return Response.json({ error: "Ungültige Abfrage" }, { status: 400 });
  }
  try {
    return Response.json({ elements: await realServices.overpass(query) });
  } catch (e) {
    const message = e instanceof UserFacingError ? e.message : "Der Kartendienst ist gerade nicht erreichbar.";
    return Response.json({ error: message }, { status: 502 });
  }
}
