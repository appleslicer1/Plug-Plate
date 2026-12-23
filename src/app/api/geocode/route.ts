import type { NextRequest } from "next/server";
import { geocode } from "@/lib/services/real";
import { parseLatLon } from "@/lib/validate";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const q = (sp.get("q") ?? "").trim().slice(0, 120);
  if (q.length < 2) return Response.json({ places: [] });
  const near = parseLatLon({ lat: Number(sp.get("lat")), lon: Number(sp.get("lon")) });
  try {
    return Response.json({ places: await geocode(q, sp.has("lat") ? near : undefined) });
  } catch (e) {
    console.error("geocode failed", e);
    return Response.json({ places: [], error: "Suche gerade nicht erreichbar" }, { status: 502 });
  }
}
