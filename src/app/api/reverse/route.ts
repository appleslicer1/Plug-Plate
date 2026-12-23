import type { NextRequest } from "next/server";
import { reverse } from "@/lib/services/real";
import { parseLatLon } from "@/lib/validate";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const p = parseLatLon({ lat: Number(sp.get("lat")), lon: Number(sp.get("lon")) });
  if (!p) return Response.json({ error: "Koordinaten fehlen" }, { status: 400 });
  try {
    return Response.json({ place: (await reverse(p)) ?? null });
  } catch (e) {
    console.error("reverse failed", e);
    return Response.json({ place: null }, { status: 502 });
  }
}
