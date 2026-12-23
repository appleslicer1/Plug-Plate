"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { haptic, speak } from "@/lib/client";

type Props = { endsAt: number; totalMin: number; place: string; onClose: () => void };

const pad = (n: number) => String(n).padStart(2, "0");

/** Playful countdown while the car charges and the driver eats. */
export default function ChargeTimer({ endsAt, totalMin, place, onClose }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const announced = useRef(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const left = Math.max(0, endsAt - now);
  const done = left === 0;
  const progress = 1 - left / (totalMin * 60000);

  useEffect(() => {
    if (done && !announced.current) {
      announced.current = true;
      haptic(300);
      speak("Laden fertig. Zeit zum Weiterfahren. Gute Fahrt!");
    }
  }, [done]);

  const mins = Math.floor(left / 60000);
  const secs = Math.floor((left % 60000) / 1000);
  const msg = done
    ? "Fertig geladen – gute Fahrt! 🚗"
    : mins < 5
      ? "Gleich fertig – Zeit zum Zahlen 💳"
      : progress < 0.15
        ? `Guten Appetit im ${place}! 🍽️`
        : progress < 0.6
          ? "Lass es dir schmecken 😋"
          : "Noch Zeit für einen Espresso ☕️";

  const r = 110;
  const circ = 2 * Math.PI * r;

  return (
    <div className="timer" role="dialog" aria-modal="true" aria-label="Lade-Timer">
      <button type="button" className="icon-btn timer-close" aria-label="Timer beenden" onClick={onClose}>
        <X size={26} />
      </button>
      <div className="ring" aria-live="polite" aria-label={done ? "Laden fertig" : `Noch ${mins} Minuten`}>
        <svg viewBox="0 0 260 260" aria-hidden="true">
          <circle cx="130" cy="130" r={r} className="ring-bg" />
          <circle
            cx="130"
            cy="130"
            r={r}
            className={`ring-fg${done ? " done" : ""}`}
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - Math.min(1, progress))}
          />
        </svg>
        <div className="ring-text">
          <span className="ring-battery" aria-hidden="true">
            {done ? "🔋" : "⚡️"}
          </span>
          <strong>{done ? "Fertig" : `${pad(mins)}:${pad(secs)}`}</strong>
          <span>{done ? "Akku voll genug" : "bis Weiterfahrt"}</span>
        </div>
      </div>
      <p className="timer-msg">{msg}</p>
      <button type="button" className="primary-btn" onClick={onClose}>
        {done ? "Weiterfahren" : "Timer beenden"}
      </button>
    </div>
  );
}
