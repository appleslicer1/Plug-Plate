"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Candidate, LatLon, PlanEvent, PlanRequest, Place } from "./types";

/** localStorage-backed state that survives app restarts (spec 3.5). */
export function useStored<T>(key: string, initial: T, sanitize: (v: unknown) => T = (v) => v as T) {
  const [value, setValue] = useState<T>(initial);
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
        const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v;
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {}
        return next;
      }),
    [key],
  );
  return [value, update, loaded] as const;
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

/** Streams NDJSON plan events from the server. */
export async function streamPlan(req: PlanRequest, signal: AbortSignal, onEvent: (e: PlanEvent) => void) {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error ?? "Server nicht erreichbar");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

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

const ll = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

/** Apple Maps: drive via the charger (and user waypoints) to the destination. */
export function appleMapsDriveUrl(c: Candidate, destination?: Place, waypoints: Place[] = []) {
  const p = new URLSearchParams({ mode: "driving" });
  if (destination) {
    p.set("destination", ll(destination));
    p.append("waypoint", ll(c.station));
    waypoints.forEach((w) => p.append("waypoint", ll(w)));
  } else {
    p.set("destination", ll(c.station));
  }
  return `https://maps.apple.com/directions?${p}`;
}

export function appleMapsWalkUrl(c: Candidate) {
  const p = new URLSearchParams({ source: ll(c.station), destination: ll(c.restaurant), mode: "walking" });
  return `https://maps.apple.com/directions?${p}`;
}

export function haptic(ms = 10) {
  try {
    navigator.vibrate?.(ms);
  } catch {}
}

export function speak(text: string) {
  if (!("speechSynthesis" in window)) return false;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "de-DE";
  u.rate = 1;
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith("de"));
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
  return true;
}

export function fmtDuration(sec: number) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

export const fmtKm = (m: number) => (m < 10000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m / 1000)} km`);
