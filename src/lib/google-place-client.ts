import type { GooglePlaceErrorCode, GooglePlaceInfo } from "./google-places";
import type { Restaurant } from "./types";

export const googlePlacesEnabled = process.env.NEXT_PUBLIC_GOOGLE_PLACES_ENABLED === "true";

export class GooglePlaceLookupError extends Error {
  constructor(message: string, readonly code?: GooglePlaceErrorCode) {
    super(message);
  }
}

/** Errors that will not go away by retrying another restaurant. */
export const isBlockingError = (e: unknown) =>
  e instanceof GooglePlaceLookupError && ["quota", "billing", "key", "not_configured"].includes(e.code ?? "");

const MAX_PARALLEL = 4;
let running = 0;
const waiting: (() => void)[] = [];
const cache = new Map<string, Promise<GooglePlaceInfo | null>>();
const resolved = new Set<string>();

export const hasGooglePlace = (r: Restaurant) => !!r.google || resolved.has(r.id);
export const fmtRating = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function request(r: Restaurant): Promise<GooglePlaceInfo | null> {
  let res: Response;
  try {
    res = await fetch("/api/google-place", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: r.name, address: r.address, lat: r.lat, lon: r.lon }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new GooglePlaceLookupError(navigator.onLine ? "Google-Daten konnten gerade nicht geladen werden." : "Du bist offline.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new GooglePlaceLookupError(body?.error ?? "Google-Daten konnten gerade nicht geladen werden.", body?.code);
  return body?.place ?? null;
}

/** Looks up a restaurant at Google once per page session; failed lookups are not remembered. */
export function fetchGooglePlace(r: Restaurant): Promise<GooglePlaceInfo | null> {
  if (r.google) return Promise.resolve(r.google);
  let p = cache.get(r.id);
  if (!p) {
    p = slot(() => request(r));
    cache.set(r.id, p);
    p.then(() => resolved.add(r.id), () => cache.delete(r.id));
  }
  return p;
}
