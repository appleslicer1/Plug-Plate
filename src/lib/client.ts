"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { LatLon } from "./types";

const identity = <T,>(v: unknown) => v as T;

/** localStorage-backed state that survives app restarts (spec 3.5). */
export function useStored<T>(key: string, initial: T, sanitize: (v: unknown) => T = identity) {
  const [value, setValue] = useState<T>(initial);
  // State created by an older schema (e.g. kept across Fast Refresh) must not reach consumers unsanitized.
  // Keep the reference when nothing changed so identity checks on the value stay meaningful.
  const safeValue = useMemo(() => {
    if (sanitize === identity) return value;
    const clean = sanitize(value);
    return JSON.stringify(clean) === JSON.stringify(value) ? value : clean;
  }, [value, sanitize]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from storage once on mount
      if (raw !== null) setValue(sanitize(JSON.parse(raw)));
    } catch {}
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = useCallback(
    (v: T | ((prev: T) => T)) =>
      setValue((prev) => {
        const next = typeof v === "function" ? (v as (p: T) => T)(sanitize(prev)) : v;
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {}
        return next;
      }),
    [key, sanitize],
  );
  return [safeValue, update, loaded] as const;
}

export function deviceId(): string {
  let id = localStorage.getItem("pp.device");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("pp.device", id);
  }
  return id;
}

const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

export function getPosition(): Promise<LatLon> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("Kein GPS"));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => reject(e),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  });
}

export function haptic(ms = 10) {
  try {
    navigator.vibrate?.(ms);
  } catch {}
}

export function fmtDuration(sec: number) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

export const fmtKm = (m: number) => (m < 10000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m / 1000)} km`);
