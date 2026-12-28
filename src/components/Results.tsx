"use client";

import {
  ArrowLeft,
  ArrowUpRight,
  CarFront,
  Footprints,
  Globe,
  Heart,
  MapPin,
  Navigation,
  Phone,
  Star,
  Utensils,
  Zap,
} from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { fmtRating } from "@/lib/google-place-client";
import { googleMapsDriveUrl, googleMapsRestaurantUrl, googleMapsWalkUrl } from "@/lib/maps";
import { CONNECTORS, cuisineInfo, DIETS } from "@/lib/settings";
import { detourText, openLabel, spokenCandidate } from "@/lib/text";
import type { Candidate, Place, Restaurant } from "@/lib/types";
import ChargerAvailability from "./ChargerAvailability";
import GoogleRestaurantRating from "./GoogleRestaurantRating";

const connectorText = (c: Candidate) =>
  c.station.connectors.map((x) => CONNECTORS.find((k) => k.id === x)?.label ?? x).join(", ");

export function OpenBadge({ c }: { c: Candidate }) {
  if (c.openState.kind === "notChecked") return null;
  const o = openLabel(c.openState);
  return <span className={`badge ${o.tone}`}>{o.text}</span>;
}

function RestaurantLinks({ restaurant }: { restaurant: Restaurant }) {
  const { name, website } = restaurant;
  return (
    <div className="restaurant-links">
      {website && /^https?:\/\//i.test(website) && (
        <a className="restaurant-link" href={website} aria-label={`Website: ${name}`} target="_blank" rel="noopener noreferrer">
          <Globe size={18} aria-hidden="true" /> Website <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      )}
      <a
        className="restaurant-link maps"
        href={restaurant.google?.mapsUri ?? googleMapsRestaurantUrl(restaurant)}
        aria-label={`Google Maps: ${name}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <MapPin size={18} aria-hidden="true" /> Google Maps <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>
  );
}

export function ResultCard({
  c,
  nearby,
  favorite,
  onOpen,
}: {
  c: Candidate;
  nearby: boolean;
  favorite: boolean;
  onOpen: () => void;
}) {
  const info = cuisineInfo(c.restaurant.cuisines[0]);
  const rating = c.restaurant.google?.rating;
  return (
    <div className="result-card">
      <button type="button" className="card" onClick={onOpen} aria-label={spokenCandidate(c, nearby)}>
        <span className="card-emoji" aria-hidden="true">
          {info.emoji}
        </span>
        <span className="card-main">
          <span className="card-title">
            {c.restaurant.name}
            {favorite && <Heart size={16} className="fav-icon" fill="currentColor" aria-hidden="true" />}
          </span>
          <span className="card-sub">
            {info.label} · {rating !== undefined && (
              <span className="card-rating">
                <Star size={14} fill="currentColor" aria-hidden="true" /> {fmtRating(rating)} ·{" "}
              </span>
            )}
            <OpenBadge c={c} />
          </span>
          <span className="metrics" aria-hidden="true">
            <span className="metric">
              <CarFront size={18} /> {detourText(c, nearby)}
            </span>
            <span className="metric">
              <Footprints size={18} /> {c.walkMinutes} min
            </span>
            <span className="metric">
              <Zap size={18} /> {c.station.maxPowerKW ? `${c.station.maxPowerKW} kW` : connectorText(c)}
            </span>
          </span>
          {c.restaurant.diets.length > 0 && (
            <span className="diet-row" aria-hidden="true">
              {c.restaurant.diets.map((d) => {
                const x = DIETS.find((y) => y.id === d)!;
                return (
                  <span key={d} className="diet">
                    {x.emoji} {x.label}
                  </span>
                );
              })}
            </span>
          )}
        </span>
      </button>
      <RestaurantLinks restaurant={c.restaurant} />
    </div>
  );
}

/** Which diets the restaurant offers and why we think so (OSM tag, Google type or review excerpt). */
function DietInfo({ restaurant: r }: { restaurant: Candidate["restaurant"] }) {
  if (!r.diets.length) return null;
  return (
    <div className="group pad diet-info">
      <div className="field-label">Ernährung</div>
      <ul>
        {r.diets.map((d) => {
          const x = DIETS.find((y) => y.id === d)!;
          return (
            <li key={d}>
              <strong>
                {x.emoji} {x.label}
              </strong>
              <span className="muted">{r.google?.dietEvidence?.[d] ?? (r.google ? "Laut Google" : "Laut OpenStreetMap")}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DetailView({
  c,
  nearby,
  start,
  destination,
  waypoints,
  favorite,
  onBack,
  onToggleFavorite,
}: {
  c: Candidate;
  nearby: boolean;
  start?: Place;
  destination?: Place;
  waypoints: Place[];
  favorite: boolean;
  onBack: () => void;
  onToggleFavorite: () => void;
}) {
  const info = cuisineInfo(c.restaurant.cuisines[0]);
  const ref = useRef<HTMLDivElement>(null);
  // The sheet keeps the list's scroll position, so a detail would otherwise open scrolled down.
  useLayoutEffect(() => {
    ref.current?.closest(".sheet-body")?.scrollTo(0, 0);
  }, [c.id]);
  return (
    <div className="detail" ref={ref}>
      <div className="detail-head">
        <button type="button" className="text-btn" onClick={onBack}>
          <ArrowLeft size={22} /> Liste
        </button>
        <div className="detail-actions">
          <button
            type="button"
            className={`icon-btn${favorite ? " fav" : ""}`}
            aria-label={favorite ? "Aus Favoriten entfernen" : "Merken"}
            aria-pressed={favorite}
            onClick={onToggleFavorite}
          >
            <Heart size={24} fill={favorite ? "currentColor" : "none"} />
          </button>
        </div>
      </div>

      <div className="detail-title">
        <span className="detail-emoji" aria-hidden="true">
          {info.emoji}
        </span>
        <div>
          <h2>{c.restaurant.name}</h2>
          <p className="muted">
            {info.label}
            {c.restaurant.cuisineRaw && info.id === "other" ? ` · ${c.restaurant.cuisineRaw}` : ""}
          </p>
        </div>
      </div>
      <OpenBadge c={c} />
      <RestaurantLinks restaurant={c.restaurant} />
      <GoogleRestaurantRating key={c.restaurant.id} restaurant={c.restaurant} />
      <DietInfo restaurant={c.restaurant} />

      <div className="tiles">
        <div className="tile">
          <CarFront size={26} aria-hidden="true" />
          <strong>{nearby ? `${c.detourMinutes} min` : c.detourMinutes === 0 ? "0 min" : `+${c.detourMinutes} min`}</strong>
          <span>{nearby ? "Fahrt" : "Umweg gesamt"}</span>
        </div>
        <a
          className="tile tile-link"
          href={googleMapsWalkUrl(c)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Fußweg in Google Maps: ${c.walkMinutes} Minuten, ${c.walkMeters} Meter`}
        >
          <Footprints size={26} aria-hidden="true" />
          <strong>{c.walkMinutes} min</strong>
          <span>
            {c.walkEstimated ? "ca. " : ""}
            {c.walkMeters} m
          </span>
          <small>
            Google Maps <ArrowUpRight size={12} aria-hidden="true" />
          </small>
        </a>
        <div className="tile">
          <Zap size={26} aria-hidden="true" />
          <strong>{c.station.maxPowerKW ? `${c.station.maxPowerKW} kW` : "? kW"}</strong>
          <span>{connectorText(c)}</span>
        </div>
      </div>

      <div className="group pad station-info">
        <div className="field-label">Ladesäule</div>
        <p>
          <strong>{c.station.name}</strong>
          {c.station.operatorName && c.station.operatorName !== c.station.name ? ` · ${c.station.operatorName}` : ""}
        </p>
        <p className="muted">
          {connectorText(c)}
          {c.station.pointCount ? ` · ${c.station.pointCount} Ladepunkte` : ""}
        </p>
        <ChargerAvailability key={c.station.id} station={c.station} />
      </div>

      <ol className="timeline" aria-label="Zeitplan">
        {c.departureLatest && (
          <li>
            <Navigation size={20} aria-hidden="true" />
            <span>Losfahren spätestens</span>
            <strong>{c.departureLatest}</strong>
          </li>
        )}
        <li>
          <Zap size={20} aria-hidden="true" />
          <span>An der Ladesäule</span>
          <strong>{c.arriveStation}</strong>
        </li>
        <li>
          <Utensils size={20} aria-hidden="true" />
          <span>{c.restaurant.cuisines.every((x) => x === "cafe") ? "Cafébesuch ab" : "Essen ab"}</span>
          <strong>{c.visitStart}</strong>
        </li>
      </ol>

      <a className="primary-btn" href={googleMapsDriveUrl(c, destination, waypoints, start)} target="_blank" rel="noopener noreferrer">
        <Navigation size={24} /> Fahrt in Google Maps
      </a>
      {c.restaurant.phone && (
        <a className="secondary-btn" href={`tel:${c.restaurant.phone.replace(/[^+\d]/g, "")}`}>
          <Phone size={22} /> Anrufen
        </a>
      )}

      {c.restaurant.openingHours && !c.restaurant.google && <p className="footnote">Öffnungszeiten laut OpenStreetMap: {c.restaurant.openingHours}</p>}
    </div>
  );
}
