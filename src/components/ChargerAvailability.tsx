"use client";

import { RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchChargerAvailability, googlePlacesEnabled } from "@/lib/google-place-client";
import { CONNECTORS } from "@/lib/settings";
import type { ChargerAvailability as Availability, ChargerConnectorAvailability, ChargingStation } from "@/lib/types";

type State =
  | { status: "loading" }
  | { status: "ready"; data: Availability | null }
  | { status: "error"; message: string };

const connectorLabel = (t: ChargerConnectorAvailability["type"]) =>
  CONNECTORS.find((c) => c.id === t)?.label ?? (t === "tesla" ? "Tesla" : "Sonstige");

function updatedText(iso?: string) {
  if (!iso) return undefined;
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} min`;
  return `um ${new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`;
}

function Result({ station, fresh, onRefresh }: { station: ChargingStation; fresh: boolean; onRefresh: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let active = true;
    fetchChargerAvailability(station, fresh)
      .then((data) => active && setState({ status: "ready", data }))
      .catch((e) => active && setState({ status: "error", message: e instanceof Error ? e.message : "Belegung konnte gerade nicht geladen werden." }));
    return () => {
      active = false;
    };
  }, [station, fresh]);

  const refresh = (
    <button type="button" className="text-btn" onClick={onRefresh}>
      <RotateCw size={16} aria-hidden="true" /> Aktualisieren
    </button>
  );

  if (state.status === "loading") return <p className="muted charger-live" role="status">Belegung wird geladen …</p>;
  if (state.status === "error") {
    return (
      <div className="charger-live" role="alert">
        <p className="muted">{state.message}</p>
        {refresh}
      </div>
    );
  }
  const { data } = state;
  if (!data) return <p className="muted charger-live" role="status">Google kennt für diese Säule keine Belegung.</p>;

  const live = data.available !== undefined;
  const free = data.available ?? 0;
  return (
    <div className="charger-live" aria-live="polite">
      {live ? (
        <p className="charger-live-head">
          <span className={`badge ${free > 0 ? "green" : "red"}`}>
            {free} von {data.liveTotal} frei
          </span>
          {data.outOfService ? <span className="muted"> · {data.outOfService} außer Betrieb</span> : null}
        </p>
      ) : (
        <p className="muted">Keine Live-Belegung verfügbar · {data.total} Anschlüsse</p>
      )}
      <ul className="charger-connectors">
        {data.connectors.map((c, i) => (
          <li key={`${c.type}-${c.maxPowerKW}-${i}`}>
            <span>
              {connectorLabel(c.type)}
              {c.maxPowerKW ? ` · ${c.maxPowerKW} kW` : ""}
            </span>
            <strong>{c.available !== undefined ? `${c.available}/${c.count} frei` : `${c.count}×`}</strong>
          </li>
        ))}
      </ul>
      <p className="google-attribution">
        {live && data.updatedAt ? `Stand ${updatedText(data.updatedAt)} · ` : ""}
        Daten: {data.mapsUri ? <a href={data.mapsUri} target="_blank" rel="noreferrer">Google Maps</a> : "Google Maps"}
      </p>
      {refresh}
    </div>
  );
}

/** Live free connectors at the charger (Google Places), loaded when the detail opens. */
export default function ChargerAvailability({ station }: { station: ChargingStation }) {
  const [attempt, setAttempt] = useState(0);
  if (!googlePlacesEnabled) return null;
  return <Result key={attempt} station={station} fresh={attempt > 0} onRefresh={() => setAttempt((n) => n + 1)} />;
}
