"use client";

import { Clock, RotateCw, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchGooglePlace, fmtRating, GooglePlaceLookupError, googlePlacesEnabled, hasGooglePlace } from "@/lib/google-place-client";
import type { GooglePlaceErrorCode, GooglePlaceInfo } from "@/lib/google-places";
import type { Restaurant } from "@/lib/types";

const RETRYABLE: (GooglePlaceErrorCode | undefined)[] = ["rate_limited", "unavailable", undefined];

type State =
  | { status: "loading" }
  | { status: "ready"; place: GooglePlaceInfo }
  | { status: "empty" }
  | { status: "error"; message: string; code?: GooglePlaceErrorCode };


function GooglePlaceResult({ restaurant, onRetry }: { restaurant: Restaurant; onRetry: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let active = true;
    fetchGooglePlace(restaurant)
      .then((place) => active && setState(place ? { status: "ready", place } : { status: "empty" }))
      .catch((e) => active && setState({
        status: "error",
        message: e instanceof Error ? e.message : "Google-Daten konnten gerade nicht geladen werden.",
        code: e instanceof GooglePlaceLookupError ? e.code : undefined,
      }));
    return () => {
      active = false;
    };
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
  const [attempt, setAttempt] = useState(() => (hasGooglePlace(restaurant) ? 1 : 0));
  if (!googlePlacesEnabled) return null;
  return (
    <section className="restaurant-rating" aria-label={restaurant.cuisines.every((c) => c === "cafe") ? "Google-Infos zum Café" : "Google-Infos zum Restaurant"}>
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
