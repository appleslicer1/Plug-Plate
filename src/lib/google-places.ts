import { haversine } from "./geo";
import type { LatLon } from "./types";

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

export type GooglePlaceInfo = {
  name: string;
  rating?: number;
  ratingCount?: number;
  businessStatus?: "OPERATIONAL" | "CLOSED_TEMPORARILY" | "CLOSED_PERMANENTLY";
  openNow?: boolean;
  weekdayHours?: string[];
  mapsUri?: string;
};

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

export async function lookupGooglePlace(
  query: { name: string; address?: string } & LatLon,
  apiKey = process.env.GOOGLE_PLACES_API_KEY,
): Promise<GooglePlaceInfo | null> {
  if (!apiKey) throw new GooglePlaceError("not_configured");
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELDS },
      body: JSON.stringify({
        textQuery: query.address ? `${query.name}, ${query.address}` : query.name,
        languageCode: "de",
        maxResultCount: 1,
        locationBias: { circle: { center: { latitude: query.lat, longitude: query.lon }, radius: MATCH_RADIUS_METERS } },
      }),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
  } catch (e) {
    throw new GooglePlaceError("unavailable", String(e));
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const code = classifyGoogleError(res.status, body);
    throw new GooglePlaceError(code, `HTTP ${res.status} ${JSON.stringify(body)?.slice(0, 300)}`);
  }
  const place = body?.places?.[0];
  const loc = place?.location;
  if (!place || typeof loc?.latitude !== "number" || typeof loc?.longitude !== "number") return null;
  if (haversine(query, { lat: loc.latitude, lon: loc.longitude }) > MATCH_RADIUS_METERS) return null;
  const hours = place.currentOpeningHours ?? place.regularOpeningHours;
  return {
    name: place.displayName?.text ?? query.name,
    rating: typeof place.rating === "number" ? place.rating : undefined,
    ratingCount: typeof place.userRatingCount === "number" ? place.userRatingCount : undefined,
    businessStatus: place.businessStatus,
    openNow: typeof hours?.openNow === "boolean" ? hours.openNow : undefined,
    weekdayHours: Array.isArray(hours?.weekdayDescriptions) ? hours.weekdayDescriptions : undefined,
    mapsUri: typeof place.googleMapsUri === "string" ? place.googleMapsUri : undefined,
  };
}
