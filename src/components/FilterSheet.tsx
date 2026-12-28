"use client";

import { RotateCcw } from "lucide-react";
import { haptic } from "@/lib/client";
import { fmtRating, googlePlacesEnabled } from "@/lib/google-place-client";
import { AC_POWER_OPTIONS, CUISINES, DEFAULT_SETTINGS, DIETS, FILTER_CONNECTORS, MAX_WALK_METERS, POWER_OPTIONS, RATING_OPTIONS } from "@/lib/settings";
import type { FilterSettings } from "@/lib/types";

type Props = {
  value: FilterSettings;
  onChange: (v: FilterSettings) => void;
  onClose: () => void;
};

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  hint,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  hint?: string;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <label className="slider">
      <div className="slider-head">
        <span>{label}</span>
        <strong>
          {value} {unit}
        </strong>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={`${value} ${unit}`}
        onChange={(e) => {
          haptic(5);
          onChange(Number(e.target.value));
        }}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}

function toggle<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export default function FilterSheet({ value: s, onChange, onClose }: Props) {
  const set = (patch: Partial<FilterSettings>) => {
    haptic();
    onChange({ ...s, ...patch });
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Filter">
      <header className="modal-head">
        <button type="button" className="text-btn" onClick={() => set(DEFAULT_SETTINGS)}>
          <RotateCcw size={18} /> Zurücksetzen
        </button>
        <h2>Filter</h2>
        <button type="button" className="text-btn strong" onClick={onClose}>
          Fertig
        </button>
      </header>
      <div className="modal-body">
        <p className="summary-big" aria-live="polite">
          +{s.maxDetourMinutes} min Fahrzeit · {s.maxWalkMeters} m zu Fuß
        </p>

        <div className="group pad">
          <Slider label="Zusätzliche Fahrzeit max." value={s.maxDetourMinutes} min={0} max={60} step={5} unit="min" onChange={(n) => set({ maxDetourMinutes: n })} />
          <Slider
            label="Fußweg max."
            value={s.maxWalkMeters}
            min={100}
            max={MAX_WALK_METERS}
            step={100}
            unit="m"
            hint={`≈ ${Math.ceil(s.maxWalkMeters / 80)} min gehen`}
            onChange={(n) => set({ maxWalkMeters: n })}
          />
        </div>

        <h3 className="section-title">Ladesäule</h3>
        <div className="group pad">
          <div className="field-label">Stecker</div>
          <div className="chips">
            {FILTER_CONNECTORS.map((c) => {
              const on = s.connectors.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  className={`chip${on ? " on" : ""}`}
                  onClick={() => {
                    const next = toggle(s.connectors, c.id);
                    if (next.length) set({ connectors: next });
                  }}
                >
                  ⚡ {c.label}
                </button>
              );
            })}
          </div>
          {s.connectors.some((c) => c !== "type2") && (
            <PowerPicker
              label="DC-Schnellladen (CCS) mind."
              options={POWER_OPTIONS}
              value={s.minChargerPowerKW}
              onChange={(kw) => set({ minChargerPowerKW: kw })}
            />
          )}
          {s.connectors.includes("type2") && (
            <PowerPicker
              label="AC-Laden (Typ 2) mind."
              options={AC_POWER_OPTIONS}
              value={s.minAcPowerKW}
              onChange={(kw) => set({ minAcPowerKW: kw })}
            />
          )}
        </div>

        <h3 className="section-title">Essen {s.cuisines.length === 0 && <span className="muted">· alles</span>}</h3>
        <div className="chips">
          {CUISINES.map((c) => {
            const on = s.cuisines.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                className={`chip${on ? " on" : ""}`}
                onClick={() => set({ cuisines: toggle(s.cuisines, c.id), excludedCuisines: s.excludedCuisines.filter((x) => x !== c.id) })}
              >
                <span aria-hidden="true">{c.emoji}</span> {c.label}
              </button>
            );
          })}
        </div>
        <p className="footnote">Regional heißt landestypisch: Gasthaus in Deutschland, Brasserie oder Auberge in Frankreich, Trattoria in Italien.</p>

        {s.cuisines.includes("cafe") && (
          <>
            <div className="group pad">
              <label className="switch-row">
                <span>Nur Specialty Coffee</span>
                <input type="checkbox" role="switch" checked={s.specialtyCoffee} onChange={(e) => set({ specialtyCoffee: e.target.checked })} />
              </label>
            </div>
            <p className="footnote">
              Gilt für Cafés: Röstereien und Orte, die sich als Specialty Coffee beschreiben (Google: Kategorie, Name, Beschreibung und Bewertungen).
            </p>
          </>
        )}

        <h3 className="section-title">Nicht anzeigen {s.excludedCuisines.length === 0 && <span className="muted">· nichts</span>}</h3>
        <div className="chips" role="group" aria-label="Küchen ausschließen">
          {CUISINES.map((c) => {
            const off = s.excludedCuisines.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={off}
                aria-label={`${c.label} ausschließen`}
                className={`chip${off ? " excluded" : ""}`}
                onClick={() => set({ excludedCuisines: toggle(s.excludedCuisines, c.id), cuisines: s.cuisines.filter((x) => x !== c.id) })}
              >
                <span aria-hidden="true">{c.emoji}</span> {c.label}
              </button>
            );
          })}
        </div>

        {googlePlacesEnabled && (
          <>
            <h3 className="section-title">Bewertung (Google)</h3>
            <div className="group pad">
              <div className="segmented" role="radiogroup" aria-label="Mindestbewertung">
                {RATING_OPTIONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={s.minRating === r}
                    className={s.minRating === r ? "on" : ""}
                    onClick={() => set({ minRating: r })}
                  >
                    {r === 0 ? "Alle" : `ab ${fmtRating(r)} ★`}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <h3 className="section-title">Ernährung</h3>
        <div className="chips">
          {DIETS.map((d) => {
            const on = s.diets.includes(d.id);
            return (
              <button key={d.id} type="button" aria-pressed={on} className={`chip${on ? " on" : ""}`} onClick={() => set({ diets: toggle(s.diets, d.id) })}>
                <span aria-hidden="true">{d.emoji}</span> {d.label}
              </button>
            );
          })}
        </div>
        <p className="footnote">Geprüft werden Google-Kategorie, Beschreibung und Bewertungen (z. B. „vegan“). Passende Orte stehen ganz oben, Orte ohne Hinweis bleiben sichtbar.</p>

        <h3 className="section-title">Öffnungszeiten</h3>
        <div className="group pad">
          <label className="switch-row">
            <span>Geschlossene ausblenden</span>
            <input
              type="checkbox"
              role="switch"
              checked={s.requireOpenAtVisit}
              onChange={(e) => set({ requireOpenAtVisit: e.target.checked })}
            />
          </label>
          <Slider
            label="Offen mindestens noch"
            value={s.openingBufferMinutes}
            disabled={!s.requireOpenAtVisit}
            min={0}
            max={60}
            step={5}
            unit="min"
            onChange={(n) => set({ openingBufferMinutes: n })}
          />
        </div>
      </div>
    </div>
  );
}

function PowerPicker({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly number[];
  value: number;
  onChange: (kw: number) => void;
}) {
  return (
    <>
      <div className="field-label">{label}</div>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map((kw) => (
          <button
            key={kw}
            type="button"
            role="radio"
            aria-checked={value === kw}
            className={value === kw ? "on" : ""}
            onClick={() => onChange(kw)}
          >
            ≥&nbsp;{kw}&nbsp;kW
          </button>
        ))}
      </div>
    </>
  );
}
