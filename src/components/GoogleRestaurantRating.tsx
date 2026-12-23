"use client";

import { Clock, RotateCw, Star } from "lucide-react";
import { useEffect, useState } from "react";
import type { GooglePlaceErrorCode, GooglePlaceInfo } from "@/lib/google-places";
import type { Restaurant } from "@/lib/types";

const enabled = process.env.NEXT_PUBLIC_GOOGLE_PLACES_ENABLED === "true";
const RETRYABLE: (GooglePlaceErrorCode | undefined)[] = ["rate_limited", "unavailable", undefined];

type State =
  | { status: "loading" }
  | { status: "ready"; place: GooglePlaceInfo }
  | { status: "empty" }
  | { status: "error"; message: string; code?: GooglePlaceErrorCode };

const fmtRating = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function GooglePlaceResult({ restaurant, onRetry }: { restaurant: Restaurant; onRetry: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const ctrl = new AbortController();
    const { name, address, lat, lon } = restaurant;
    fetch("/api/google-place", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, address, lat, lon }),
      signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15000)]),
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setState({ status: "error", code: body?.code, message: body?.error ?? "Google-Daten konnten gerade nicht geladen werden." });
        } else {
          setState(body?.place ? { status: "ready", place: body.place } : { status: "empty" });
        }
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setState({ status: "error", message: navigator.onLine ? "Google-Daten konnten gerade nicht geladen werden." : "Du bist offline." });
      });
    return () => ctrl.abort();
  }, [restaurant]);

  if (state.status === "loading") return <p className="muted" role="status">Google-Daten werden geladen …</p>;
  if (state.status === "empty") return <p className="muted" role="status">Kein passender Eintrag bei Google gefunden.</p>;
  if (state.status === "error") {
    return (
      <div className="google-place-error" role="alert">
        <p>{state.message}</p>
        {RETRYABLE.includes(state.code) && (
          <button type="button" className="text-btn" onClick={onRetry}>
            <RotateCw size={16} aria-hidden="true" /> Erneut versuchen
          </button>
        )}
      </div>
    );
  }

  const { place } = state;
  const closed =
    place.businessStatus === "CLOSED_PERMANENTLY" ? "Laut Google dauerhaft geschlossen" :
    place.businessStatus === "CLOSED_TEMPORARILY" ? "Laut Google vorübergehend geschlossen" : undefined;
  return (
    <>
      {place.rating !== undefined && (
        <p className="google-rating">
          <Star size={18} fill="currentColor" aria-hidden="true" />
          <strong>{fmtRating(place.rating)}</strong>
          {place.ratingCount !== undefined && <span className="muted">({place.ratingCount.toLocaleString("de-DE")} Bewertungen)</span>}
        </p>
      )}
      {closed ? (
        <p className="google-status closed">{closed}</p>
      ) : place.openNow !== undefined && (
        <p className={`google-status${place.openNow ? " open" : " closed"}`}>{place.openNow ? "Jetzt geöffnet" : "Jetzt geschlossen"}</p>
      )}
      {place.weekdayHours?.length ? (
        <details className="google-hours">
          <summary><Clock size={16} aria-hidden="true" /> Öffnungszeiten laut Google</summary>
          <ul>{place.weekdayHours.map((d) => <li key={d}>{d}</li>)}</ul>
        </details>
      ) : null}
      <p className="google-attribution">
        Daten: {place.mapsUri ? <a href={place.mapsUri} target="_blank" rel="noreferrer">Google Maps</a> : "Google Maps"}
      </p>
    </>
  );
}

export default function GoogleRestaurantRating({ restaurant }: { restaurant: Restaurant }) {
  const [attempt, setAttempt] = useState(0);
  if (!enabled) return null;
  return (
    <section className="restaurant-rating" aria-label="Google-Infos zum Restaurant">
      {attempt === 0 ? (
        <button type="button" className="secondary-btn" onClick={() => setAttempt(1)}>
          <Star size={18} aria-hidden="true" /> Bewertung &amp; aktuelle Öffnungszeiten laden
        </button>
      ) : (
        <GooglePlaceResult key={attempt} restaurant={restaurant} onRetry={() => setAttempt((n) => n + 1)} />
      )}
    </section>
  );
}
