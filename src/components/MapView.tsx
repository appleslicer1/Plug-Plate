"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MLMap, Marker, GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { pinColors, ringBackground } from "@/lib/pin-colors";
import { cuisineInfo } from "@/lib/settings";
import type { Candidate, ChargingStation, LatLon } from "@/lib/types";

export type MapViewProps = {
  route?: [number, number][];
  stations: ChargingStation[];
  candidates: Candidate[];
  selectedId?: string;
  user?: LatLon;
  dark: boolean;
  bottomInset: number;
  onSelect: (id: string) => void;
};

const STYLE = (dark: boolean) => `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`;
const GERMANY: [number, number] = [10.45, 51.16];
const BOLT =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>';

/** Show German place names where available. */
function localize(map: MLMap) {
  for (const layer of map.getStyle().layers ?? []) {
    if (layer.type !== "symbol" || !map.getLayoutProperty(layer.id, "text-field")) continue;
    map.setLayoutProperty(layer.id, "text-field", ["coalesce", ["get", "name:de"], ["get", "name"]]);
  }
}

function addRouteLayer(map: MLMap, coords?: [number, number][]) {
  const data = {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates: coords ?? [] },
  };
  const src = map.getSource("route") as GeoJSONSource | undefined;
  if (src) return src.setData(data);
  map.addSource("route", { type: "geojson", data });
  map.addLayer({
    id: "route-casing",
    type: "line",
    source: "route",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.9 },
  });
  map.addLayer({
    id: "route-line",
    type: "line",
    source: "route",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#0A84FF", "line-width": 5 },
  });
}

export default function MapView({ route, stations, candidates, selectedId, user, dark, bottomInset, onSelect }: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const libRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markers = useRef<Marker[]>([]);
  const userMarker = useRef<Marker | null>(null);
  const routeRef = useRef(route);
  const onSelectRef = useRef(onSelect);
  const insetRef = useRef(bottomInset);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    routeRef.current = route;
    onSelectRef.current = onSelect;
    insetRef.current = bottomInset;
  });

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    import("maplibre-gl").then((lib) => {
      if (cancelled || !el.current) return;
      libRef.current = lib;
      lib.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");
      const map = new lib.Map({
        container: el.current,
        style: STYLE(false),
        center: GERMANY,
        zoom: 5,
        attributionControl: { compact: true },
        pitchWithRotate: false,
      });
      map.touchZoomRotate.disableRotation();
      // Some style icons are missing from the sprite; use a blank image instead of warnings.
      map.on("styleimagemissing", (e) => {
        if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
      });
      map.on("style.load", () => {
        localize(map);
        addRouteLayer(map, routeRef.current);
      });
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
     
  }, []);

  // Light/dark style switch.
  const styleDark = useRef<boolean | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (styleDark.current === null) styleDark.current = false;
    if (styleDark.current !== dark) {
      styleDark.current = dark;
      map.setStyle(STYLE(dark));
    }
  }, [dark, ready]);

  // Route line + fit bounds.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib) return;
    if (map.isStyleLoaded()) addRouteLayer(map, route);
    if (route && route.length > 1) {
      const b = new lib.LngLatBounds(route[0], route[0]);
      route.forEach((c) => b.extend(c));
      const h = map.getContainer().clientHeight;
      const bottom = Math.min(insetRef.current + 30, h * 0.6);
      map.fitBounds(b, { padding: { top: 90, left: 40, right: 40, bottom }, duration: 800 });
    }
  }, [route, ready]);

  // User location dot.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !user) return;
    if (!userMarker.current) {
      const dot = document.createElement("div");
      dot.className = "pin-user";
      dot.setAttribute("aria-label", "Dein Standort");
      userMarker.current = new lib.Marker({ element: dot }).setLngLat([user.lon, user.lat]).addTo(map);
      if (!routeRef.current) map.flyTo({ center: [user.lon, user.lat], zoom: 12, duration: 800 });
    } else userMarker.current.setLngLat([user.lon, user.lat]);
  }, [user, ready]);

  // Station and restaurant pins.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib) return;
    markers.current.forEach((m) => m.remove());
    markers.current = [];
    const colors = pinColors(candidates);
    for (const s of stations) {
      const e = document.createElement("div");
      const color = colors.station.get(s.id);
      e.className = `pin-station${color ? " active" : ""}`;
      if (color) e.style.setProperty("--pin", color);
      e.innerHTML = BOLT;
      const num = colors.stationLabel.get(s.id);
      if (num) e.dataset.num = num;
      e.setAttribute("aria-label", /^lade/i.test(s.name) ? s.name : `Ladesäule ${s.name}`);
      markers.current.push(new lib.Marker({ element: e }).setLngLat([s.lon, s.lat]).addTo(map));
    }
    for (const c of candidates) {
      const e = document.createElement("button");
      e.type = "button";
      e.className = `pin-food${c.id === selectedId ? " selected" : ""}`;
      e.style.setProperty("--ring", ringBackground(colors.restaurant.get(c.restaurant.id) ?? []));
      e.textContent = cuisineInfo(c.restaurant.cuisines[0]).emoji;
      const nums = colors.restaurantLabel.get(c.restaurant.id);
      if (nums) e.dataset.num = nums;
      e.setAttribute("aria-label", nums ? `${c.restaurant.name}, Ladesäule ${nums}` : c.restaurant.name);
      e.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectRef.current(c.id);
      });
      markers.current.push(new lib.Marker({ element: e }).setLngLat([c.restaurant.lon, c.restaurant.lat]).addTo(map));
    }
  }, [stations, candidates, selectedId, ready]);

  // Zoom to the selected hit.
  useEffect(() => {
    const map = mapRef.current;
    const c = candidates.find((x) => x.id === selectedId);
    if (!map || !c) return;
    map.flyTo({
      center: [(c.station.lon + c.restaurant.lon) / 2, (c.station.lat + c.restaurant.lat) / 2],
      zoom: 16,
      padding: { top: 60, bottom: Math.min(insetRef.current, map.getContainer().clientHeight * 0.6), left: 20, right: 20 },
      duration: 900,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return <div ref={el} className="map" role="application" aria-label="Karte" />;
}
