import { cuisineInfo, DIETS } from "./settings";
import type { Candidate, OpenState } from "./types";

export function openLabel(s: OpenState): { text: string; tone: "green" | "orange" | "red" | "gray" } {
  switch (s.kind) {
    case "open":
      return { text: s.closesAt ? `Offen bis ${s.closesAt}` : "Durchgehend offen", tone: "green" };
    case "closingSoon":
      return { text: `Schließt ${s.closesAt}`, tone: "orange" };
    case "closed":
      return { text: s.opensAt ? `Zu · öffnet ${s.opensAt}` : "Geschlossen", tone: "red" };
    default:
      return { text: "Zeiten unbekannt", tone: "gray" };
  }
}

const spokenTime = (hhmm: string) => {
  const [h, m] = hhmm.replace(/^\D+ /, "").split(":").map(Number);
  return m === 0 ? `${h} Uhr` : `${h} Uhr ${m}`;
};

function spokenOpen(s: OpenState) {
  switch (s.kind) {
    case "open":
      return s.closesAt ? `geöffnet bis ${spokenTime(s.closesAt)}` : "durchgehend geöffnet";
    case "closingSoon":
      return `schließt schon um ${spokenTime(s.closesAt)}`;
    case "closed":
      return "dann geschlossen";
    case "notChecked":
      return "";
    default:
      return "Öffnungszeiten unbekannt";
  }
}

export function fmtKm(m: number) {
  const km = m / 1000;
  return `${km.toLocaleString("de-DE", { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
}

/** Compact card text: distance to the charger, then drive time (nearby) or extra time (route). */
export function detourText(c: Candidate, nearby: boolean) {
  const time = nearby ? `${c.detourMinutes} min` : `${c.detourMinutes === 0 ? "±0" : `+${c.detourMinutes}`} min`;
  return c.driveToStationMeters === undefined ? time : `${fmtKm(c.driveToStationMeters)} · ${time}`;
}

/** Sentence for VoiceOver and the read-aloud button (spec 6). */
export function spokenCandidate(c: Candidate, nearby: boolean) {
  const kind = cuisineInfo(c.restaurant.cuisines[0]).label;
  const km = c.driveToStationMeters === undefined ? "" : `${fmtKm(c.driveToStationMeters).replace("km", "Kilometer")} entfernt, `;
  const detour = km + (nearby
    ? `${c.detourMinutes} Minuten Fahrt`
    : c.detourMinutes === 0
      ? "kein Umweg gesamt"
      : `Umweg gesamt ${c.detourMinutes} Minuten`);
  const diets = c.restaurant.diets
    .map((d) => DIETS.find((x) => x.id === d)?.label)
    .filter(Boolean)
    .join(", ");
  return [
    `${c.restaurant.name}, ${kind}`,
    ...(c.restaurant.google?.rating !== undefined
      ? [`Google-Bewertung ${c.restaurant.google.rating.toLocaleString("de-DE", { maximumFractionDigits: 1 })} Sterne`]
      : []),
    detour,
    `${c.walkMeters} Meter zu Fuß`,
    spokenOpen(c.openState),
    diets ? `Angaben: ${diets}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}
