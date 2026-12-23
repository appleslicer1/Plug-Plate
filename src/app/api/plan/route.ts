import { plan } from "@/lib/planner";
import { realServices, UserFacingError } from "@/lib/services/real";
import { sanitizeSettings } from "@/lib/settings";
import type { PlanEvent, PlanRequest, Place } from "@/lib/types";
import { parseIsoDate, parsePlace } from "@/lib/validate";

export const maxDuration = 60;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  const start = parsePlace(body.start);
  if (!start) return Response.json({ error: "Startpunkt fehlt" }, { status: 400 });
  const destination = body.destination ? parsePlace(body.destination) : undefined;
  const waypoints = Array.isArray(body.waypoints)
    ? body.waypoints.map(parsePlace).filter((p): p is Place => !!p).slice(0, 2)
    : [];

  const req: PlanRequest = {
    start,
    destination,
    waypoints: destination ? waypoints : [],
    departure: parseIsoDate(body.departure),
    mealTime: parseIsoDate(body.mealTime),
    settings: sanitizeSettings(body.settings),
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: PlanEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        for await (const event of plan(req, realServices)) {
          if (request.signal.aborted) break;
          send(event);
        }
      } catch (e) {
        console.error("plan failed", e);
        send({
          type: "error",
          message: e instanceof UserFacingError ? e.message : "Da ist etwas schiefgelaufen. Bitte nochmal versuchen.",
        });
        send({ type: "done" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
