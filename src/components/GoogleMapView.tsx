"use client";

import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { cuisineInfo } from "@/lib/settings";
import type { LatLon } from "@/lib/types";
import type { MapViewProps } from "./MapView";

type Props = MapViewProps & { apiKey: string; mapId: string };
type Scene = {
  map: google.maps.Map;
  Polyline: typeof google.maps.Polyline;
  LatLngBounds: typeof google.maps.LatLngBounds;
  AdvancedMarkerElement: typeof google.maps.marker.AdvancedMarkerElement;
};

const point = (p: LatLon) => ({ lat: p.lat, lng: p.lon });
let libraries: Promise<[google.maps.MapsLibrary, google.maps.CoreLibrary, google.maps.MarkerLibrary]> | undefined;

function loadLibraries(apiKey: string) {
  if (!libraries) {
    setOptions({ key: apiKey, language: "de" });
    libraries = Promise.all([importLibrary("maps"), importLibrary("core"), importLibrary("marker")]);
  }
  return libraries;
}

function GoogleMapCanvas({ apiKey, mapId, route, stations, candidates, selectedId, user, bottomInset, onSelect, onUnavailable }: Props & { onUnavailable: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Scene>();
  const select = useEffectEvent(onSelect);
  const selected = candidates.find((c) => c.id === selectedId);

  useEffect(() => {
    const container = el.current;
    if (!container) return;
    let active = true;
    const fail = () => {
      if (active) onUnavailable();
    };
    const host = window as Window & { gm_authFailure?: () => void };
    const previousAuthFailure = host.gm_authFailure;
    const authFailure = () => {
      fail();
      previousAuthFailure?.();
    };
    host.gm_authFailure = authFailure;

    let tilesListener: google.maps.MapsEventListener | undefined;
    loadLibraries(apiKey).then(([{ Map, Polyline }, { LatLngBounds }, { AdvancedMarkerElement }]) => {
      if (!active) return;
      const map = new Map(container, {
        mapId,
        center: { lat: 51.16, lng: 10.45 },
        zoom: 5,
        colorScheme: "FOLLOW_SYSTEM",
        disableDefaultUI: true,
        clickableIcons: false,
        gestureHandling: "greedy",
      });
      tilesListener = map.addListener("tilesloaded", () => {
        if (map.getMapCapabilities().isAdvancedMarkersAvailable === false) fail();
      });
      setScene({ map, Polyline, LatLngBounds, AdvancedMarkerElement });
    }).catch(fail);

    return () => {
      active = false;
      tilesListener?.remove();
      if (host.gm_authFailure === authFailure) host.gm_authFailure = previousAuthFailure;
      container.replaceChildren();
    };
  }, [apiKey, mapId, onUnavailable]);

  useEffect(() => {
    if (!scene || !route || route.length < 2) return;
    const { map, Polyline } = scene;
    const path = route.map(([lng, lat]) => ({ lat, lng }));
    const casing = new Polyline({ map, path, strokeColor: "#ffffff", strokeOpacity: 0.9, strokeWeight: 9, clickable: false, zIndex: 1 });
    const line = new Polyline({ map, path, strokeColor: "#0a84ff", strokeWeight: 5, clickable: false, zIndex: 2 });
    return () => {
      casing.setMap(null);
      line.setMap(null);
    };
  }, [route, scene]);

  useEffect(() => {
    if (!scene) return;
    const { map, AdvancedMarkerElement } = scene;
    const markers: google.maps.marker.AdvancedMarkerElement[] = [];
    const addPin = (position: LatLon, title: string, className: string, text: string, zIndex: number, onClick?: () => void) => {
      const icon = document.createElement("span");
      icon.className = className;
      icon.textContent = text;
      icon.setAttribute("aria-hidden", "true");
      const marker = new AdvancedMarkerElement({
        map, position: point(position), title, anchorTop: "-50%", zIndex, gmpClickable: !!onClick,
      });
      marker.append(icon);
      if (onClick) marker.addEventListener("gmp-click", onClick);
      markers.push(marker);
    };

    const activeStations = new Set(candidates.map((c) => c.station.id));
    if (user) addPin(user, "Dein Standort", "pin-user", "", 0);
    for (const s of stations) {
      const title = /^lade/i.test(s.name) ? s.name : `Ladesäule ${s.name}`;
      addPin(s, title, `pin-station${activeStations.has(s.id) ? " active" : ""}`, "⚡", 1);
    }
    for (const c of candidates) {
      const isSelected = c.id === selectedId;
      addPin(c.restaurant, c.restaurant.name, `pin-food${isSelected ? " selected" : ""}`,
        cuisineInfo(c.restaurant.cuisines[0]).emoji, isSelected ? 3 : 2, () => select(c.id));
    }

    return () => {
      for (const marker of markers) marker.map = null;
    };
  }, [candidates, scene, selectedId, stations, user]);

  useEffect(() => {
    if (!scene) return;
    const { map, LatLngBounds } = scene;
    if (selected) {
      map.setZoom(16);
      map.panTo({
        lat: (selected.station.lat + selected.restaurant.lat) / 2,
        lng: (selected.station.lon + selected.restaurant.lon) / 2,
      });
    } else if (route && route.length > 1) {
      const bounds = new LatLngBounds();
      for (const [lng, lat] of route) bounds.extend({ lat, lng });
      map.fitBounds(bounds, Math.min(36, map.getDiv().clientHeight / 5));
    } else if (user) {
      map.setZoom(12);
      map.panTo(point(user));
    }
  }, [route, scene, selected, user]);

  return <div ref={el} className="map map-google" role="application" aria-label="Google Maps" style={{ bottom: bottomInset }} />;
}

export default function GoogleMapView({ fallback, ...props }: Props & { fallback: ReactNode }) {
  const [unavailable, setUnavailable] = useState(false);
  const onUnavailable = useCallback(() => setUnavailable(true), []);
  if (unavailable) {
    return (
      <>
        {fallback}
        <p className="map-warning glass" role="status">Google Maps nicht verfügbar. OpenStreetMap wird angezeigt.</p>
      </>
    );
  }
  return <GoogleMapCanvas {...props} onUnavailable={onUnavailable} />;
}
