import { UserFacingError } from "@/lib/errors";
import { realServices } from "@/lib/services/real";
import type { LatLon } from "@/lib/types";
import { parseLatLon } from "@/lib/validate";

const MAX_POINTS = 100;

const indices = (v: unknown, n: number) =>
  Array.isArray(v) && v.length > 0 && v.every((i) => Number.isInteger(i) && i >= 0 && i < n) ? (v as number[]) : undefined;

/** Routing proxy (car route, car/foot tables) with Neon-backed caching. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const points = Array.isArray(body?.points) ? body.points.map(parseLatLon) : [];
  if (points.length < 2 || points.length > MAX_POINTS || points.some((p: LatLon | undefined) => !p)) {
    return Response.json({ error: "Ungültige Punkte" }, { status: 400 });
  }
  try {
    if (body.kind === "route") {
      if (points.length > 4) return Response.json({ error: "Zu viele Stopps" }, { status: 400 });
      return Response.json(await realServices.route(points));
    }
    if (body.kind === "table" && (body.profile === "car" || body.profile === "foot")) {
      const sources = indices(body.sources, points.length);
      const destinations = indices(body.destinations, points.length);
      if (!sources || !destinations) return Response.json({ error: "Ungültige Indizes" }, { status: 400 });
      return Response.json(await realServices.table(points, body.profile, sources, destinations));
    }
    return Response.json({ error: "Unbekannte Anfrage" }, { status: 400 });
  } catch (e) {
    console.error("osrm failed", e);
    const message = e instanceof UserFacingError ? e.message : "Die Routenberechnung ist gerade nicht erreichbar.";
    return Response.json({ error: message }, { status: 502 });
  }
}
