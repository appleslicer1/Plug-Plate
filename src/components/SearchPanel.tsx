"use client";

import { useEffect, useRef, useState } from "react";
import { Clock, LocateFixed, MapPin, Plus, Search, Utensils, X } from "lucide-react";
import { cuisineInfo, DIETS, QUICK_CUISINES } from "@/lib/settings";
import type { Cuisine, Diet, LatLon, Place } from "@/lib/types";

/** `time` is "HH:MM"; `date` is "YYYY-MM-DD" (local). Without date the next occurrence of `time` is used. */
export type When = { mode: "now" | "depart" | "meal"; time: string; date?: string };

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Turns "HH:MM" into the next future occurrence (today or tomorrow). */
function nextTime(hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() < Date.now() - 5 * 60000) d.setDate(d.getDate() + 1);
  return d;
}

/** Resolves a chosen date and time; dates in the past fall back to the next occurrence of the time. */
export function whenDate(when: Pick<When, "time" | "date">): Date {
  if (when.date) {
    const d = new Date(`${when.date}T${when.time}`);
    if (Number.isFinite(d.getTime()) && d.getTime() >= Date.now() - 5 * 60000) return d;
  }
  return nextTime(when.time);
}
export type SearchValue = { start?: Place; destination?: Place; waypoints: Place[]; when: When };

type Props = {
  initial: SearchValue;
  user?: LatLon;
  recents: Place[];
  diets: Diet[];
  /** Only cafés are chosen; the search button then names cafés. */
  cafesOnly?: boolean;
  onClose: () => void;
  onSubmit: (v: SearchValue, cuisine: Cuisine | undefined, diets: Diet[]) => void;
};

export const MY_LOCATION = "Mein Standort";

function PlaceInput({
  label,
  value,
  placeholder,
  near,
  autoFocus,
  recents,
  allowMyLocation,
  onChange,
  onRemove,
}: {
  label: string;
  value?: Place;
  placeholder: string;
  near?: LatLon;
  autoFocus?: boolean;
  recents: Place[];
  allowMyLocation?: boolean;
  onChange: (p?: Place) => void;
  onRemove?: () => void;
}) {
  const [text, setText] = useState(value?.label ?? "");
  const [focused, setFocused] = useState(false);
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reflect externally picked places
    if (value) setText(value.label);
  }, [value]);

  useEffect(() => {
    const q = text.trim();
    if (!focused || q.length < 2 || q === value?.label) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      setLoading(true);
      setError(undefined);
      try {
        const p = new URLSearchParams({ q });
        if (near) {
          p.set("lat", String(near.lat));
          p.set("lon", String(near.lon));
        }
        const res = await fetch(`/api/geocode?${p}`, { signal: c.signal });
        const j = await res.json();
        setResults(j.places ?? []);
        if (j.error) setError(j.error);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError("Keine Verbindung");
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [text, focused, near, value?.label]);

  const pick = (p?: Place) => {
    onChange(p);
    setResults([]);
    setFocused(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const showRecents = focused && text.trim().length < 2 && (recents.length > 0 || allowMyLocation);

  return (
    <div className="place">
      <label className="place-row">
        <span className="place-label">{label}</span>
        <input
          className="place-input"
          value={text}
          placeholder={placeholder}
          autoFocus={autoFocus}
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onChange={(e) => {
            setText(e.target.value);
            if (value) onChange(undefined);
          }}
        />
        {onRemove ? (
          <button type="button" className="icon-btn small" aria-label={`${label} entfernen`} onClick={onRemove}>
            <X size={20} />
          </button>
        ) : text ? (
          <button type="button" className="icon-btn small" aria-label="Eingabe löschen" onClick={() => { setText(""); onChange(undefined); }}>
            <X size={20} />
          </button>
        ) : null}
      </label>
      {(results.length > 0 || showRecents || loading || error) && (
        <ul className="suggest" role="listbox">
          {loading && results.length === 0 && <li className="suggest-hint">Suche …</li>}
          {error && <li className="suggest-hint">{error}</li>}
          {showRecents && allowMyLocation && (
            <li>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick({ label: MY_LOCATION, lat: NaN, lon: NaN })}>
                <LocateFixed size={22} className="tint" />
                <span>{MY_LOCATION}</span>
              </button>
            </li>
          )}
          {(showRecents ? recents : results).map((p, i) => (
            <li key={`${p.lat},${p.lon},${i}`}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                {showRecents ? <Clock size={22} className="muted" /> : <MapPin size={22} className="muted" />}
                <span>
                  {p.label}
                  {p.sub && <small>{p.sub}</small>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function defaultTime() {
  const d = new Date(Date.now() + 60 * 60000);
  return `${pad(d.getHours())}:${pad(Math.floor(d.getMinutes() / 5) * 5)}`;
}

export default function SearchPanel({ initial, user, recents, diets: initialDiets, cafesOnly = false, onClose, onSubmit }: Props) {
  const [diets, setDiets] = useState(initialDiets);
  const [today] = useState(() => isoDate(new Date()));
  const [v, setV] = useState<SearchValue>(() => {
    const time = initial.when.time || defaultTime();
    return {
      ...initial,
      start: initial.start ?? { label: MY_LOCATION, lat: NaN, lon: NaN },
      when: { ...initial.when, time, date: isoDate(whenDate({ ...initial.when, time })) },
    };
  });

  // Without destination we search around the chosen start (needs a real place, not GPS).
  const canGo = !!v.start && (!!v.destination || Number.isFinite(v.start.lat));
  const submit = (cuisine?: Cuisine) =>
    onSubmit({ ...v, waypoints: v.waypoints.filter((w) => Number.isFinite(w.lat)) }, cuisine, diets);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Route planen">
      <header className="modal-head">
        <button type="button" className="text-btn" onClick={onClose}>
          Abbrechen
        </button>
        <h2>Route</h2>
        <span style={{ width: 80 }} />
      </header>
      <div className="modal-body">
        <div className="group">
          <PlaceInput
            label="Von"
            value={v.start}
            placeholder="Start"
            near={user}
            recents={recents}
            allowMyLocation
            onChange={(p) => setV({ ...v, start: p })}
          />
          {v.waypoints.map((w, i) => (
            <PlaceInput
              key={i}
              label={`Stopp ${i + 1}`}
              value={w.label ? w : undefined}
              placeholder="Zwischenstopp"
              near={user}
              recents={recents}
              onChange={(p) => setV({ ...v, waypoints: v.waypoints.map((x, j) => (j === i ? (p ?? { label: "", lat: NaN, lon: NaN }) : x)) })}
              onRemove={() => setV({ ...v, waypoints: v.waypoints.filter((_, j) => j !== i) })}
            />
          ))}
          <PlaceInput
            label="Nach"
            value={v.destination}
            placeholder="Wohin fährst du?"
            near={user}
            recents={recents}
            autoFocus={!v.destination}
            onChange={(p) => setV({ ...v, destination: p })}
          />
        </div>
        {v.waypoints.length < 2 && (
          <button
            type="button"
            className="row-btn"
            onClick={() => setV({ ...v, waypoints: [...v.waypoints, { label: "", lat: NaN, lon: NaN }] })}
          >
            <Plus size={22} /> Zwischenstopp
          </button>
        )}

        <h3 className="section-title">Wann?</h3>
        <div className="segmented big" role="radiogroup" aria-label="Zeitpunkt">
          {(
            [
              ["now", "Jetzt los"],
              ["depart", "Später los"],
              ["meal", "Essen um"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={v.when.mode === id}
              className={v.when.mode === id ? "on" : ""}
              onClick={() => setV({ ...v, when: { ...v.when, mode: id } })}
            >
              {label}
            </button>
          ))}
        </div>
        {v.when.mode !== "now" && (
          <div className="time-row">
            {v.when.mode === "meal" ? <Utensils size={24} /> : <Clock size={24} />}
            <span>{v.when.mode === "meal" ? "Essen" : "Abfahrt"}</span>
            <div className="time-inputs">
              <input
                type="date"
                aria-label="Datum"
                min={today}
                value={v.when.date ?? today}
                onChange={(e) => setV({ ...v, when: { ...v.when, date: e.target.value || today } })}
              />
              <input
                type="time"
                aria-label="Uhrzeit"
                value={v.when.time}
                onChange={(e) => setV({ ...v, when: { ...v.when, time: e.target.value } })}
              />
            </div>
          </div>
        )}

        <h3 className="section-title">Ernährung</h3>
        <div className="chips">
          {DIETS.map((d) => {
            const on = diets.includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                aria-pressed={on}
                className={`chip${on ? " on" : ""}`}
                onClick={() => setDiets(on ? diets.filter((x) => x !== d.id) : [...diets, d.id])}
              >
                <span aria-hidden="true">{d.emoji}</span> {d.label}
              </button>
            );
          })}
        </div>
      </div>
      <footer className="modal-foot">
        <div className="nearby-options route-cuisines" role="group" aria-label="Essensart wählen und suchen">
          {QUICK_CUISINES.map((id) => {
            const { label, emoji } = cuisineInfo(id);
            return (
              <button key={id} type="button" className="secondary-btn" disabled={!canGo} onClick={() => submit(id)}>
                <span aria-hidden="true">{emoji}</span> {label}
              </button>
            );
          })}
        </div>
        <button type="button" className="primary-btn" disabled={!canGo} onClick={() => submit()}>
          <Search size={24} /> {cafesOnly ? "Cafés finden" : "Essen finden"}
        </button>
      </footer>
    </div>
  );
}
