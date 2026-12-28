"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { CarFront, ChevronRight, Coffee, Footprints, Leaf, LocateFixed, MapPin, RotateCw, Search, SlidersHorizontal, WifiOff, X, Zap } from "lucide-react";
import BottomSheet, { type Detent } from "./BottomSheet";
import FilterSheet from "./FilterSheet";
import Logo from "./Logo";
import { DetailView, ResultCard } from "./Results";
import SearchPanel, { MY_LOCATION, type SearchValue, type When, whenDate } from "./SearchPanel";
import { deviceId, fmtDuration, fmtKm, getPosition, haptic, useOnline, useStored } from "@/lib/client";
import { UserFacingError } from "@/lib/errors";
import { googleMapsKey } from "@/lib/google-maps";
import { googlePlacesEnabled } from "@/lib/google-place-client";
import { effort, sortCandidates } from "@/lib/rank";
import { cuisineInfo, DEFAULT_SETTINGS, DIETS, MAX_WALK_METERS, onlyCafesChosen, powerSummary, QUICK_CUISINES, sanitizeSettings, SORTS } from "@/lib/settings";
import type { Candidate, ChargingStation, Cuisine, EmptyReason, FilterSettings, LatLon, PlanEvent, Place, RouteInfo, SortKey } from "@/lib/types";

const MapView = dynamic(() => import("./MapView"), { ssr: false, loading: () => <div className="map" /> });
const GoogleMapView = dynamic(() => import("./GoogleMapView"), { ssr: false, loading: () => <div className="map" /> });
const googleMapsMapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim();
type Search = SearchValue & { nearby: boolean; precise?: boolean };
const PREVIEW_TTL_MS = 30 * 60 * 1000;

type Snapshot = { key: string; at: number; route?: RouteInfo; stations: ChargingStation[]; candidates: Candidate[] };

/** Google content (rating, hours) may only be cached for the session, never stored permanently. */
const withoutGoogle = (c: Candidate): Candidate =>
  c.restaurant.google ? { ...c, restaurant: { ...c.restaurant, google: undefined } } : c;

const searchKey = (s: Search, settings: FilterSettings) =>
  JSON.stringify([s.nearby, s.start?.lat, s.start?.lon, s.destination?.lat, s.destination?.lon, s.waypoints.map((w) => [w.lat, w.lon]), s.when, settings]);

function useDarkMode() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return dark;
}

export default function App() {
  const [settings, setSettings, settingsLoaded] = useStored<FilterSettings>("pp.settings", DEFAULT_SETTINGS, sanitizeSettings);
  const [recents, setRecents] = useStored<Place[]>("pp.recents", []);
  const [favorites, setFavorites] = useStored<Candidate[]>("pp.favorites", []);
  const [snapshot, setSnapshot] = useStored<Snapshot | null>("pp.last", null);
  const [sort, setSort] = useStored<SortKey>("pp.sort", "effort");

  const dark = useDarkMode();
  const online = useOnline();
  const [user, setUser] = useState<LatLon>();
  const [search, setSearch] = useState<Search>();
  const [route, setRoute] = useState<RouteInfo>();
  const [stations, setStations] = useState<ChargingStation[]>([]);
  const [found, setFound] = useState<Map<string, Candidate>>(new Map());
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState<string>();
  const [empty, setEmpty] = useState<EmptyReason>();
  const [notice, setNotice] = useState<string>();
  const [staleAt, setStaleAt] = useState<number>();
  const [selectedId, setSelectedId] = useState<string>();
  const [viewingFavorite, setViewingFavorite] = useState(false);
  const [detent, setDetent] = useState<Detent>("medium");
  const [sheetH, setSheetH] = useState(400);
  const [showSearch, setShowSearch] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<Candidate[]>([]);

  // Locate the user once (silently; errors only matter when needed).
  useEffect(() => {
    getPosition().then(setUser).catch(() => {});
  }, []);

  // Sync favorites from Neon (local copy stays the source of truth offline).
  useEffect(() => {
    fetch("/api/favorites", { headers: { "x-device-id": deviceId() } })
      .then((r) => r.json())
      .then((j) => {
        if (j.stored && Array.isArray(j.favorites) && j.favorites.length) {
          setFavorites((local) => {
            const ids = new Set(local.map((f) => f.restaurant.id));
            return [...local, ...(j.favorites as Candidate[]).filter((f) => f?.restaurant && !ids.has(f.restaurant.id))];
          });
        }
      })
      .catch(() => {});
  }, [setFavorites]);

  // Fill the map with nearby hits in the background once the location is known (only while no search is open).
  const previewArea = user ? `${user.lat.toFixed(2)},${user.lon.toFixed(2)}` : undefined;
  const searching = !!search;
  const loadPreview = useEffectEvent(async (signal: AbortSignal) => {
    if (!user) return;
    const key = `pp.preview:${previewArea}:${JSON.stringify(settings)}`;
    try {
      // Session storage only: Google content must not be stored permanently. Saves quota on reloads.
      const cached = JSON.parse(sessionStorage.getItem(key) ?? "null") as { at: number; candidates: Candidate[] } | null;
      if (cached && Date.now() - cached.at < PREVIEW_TTL_MS) {
        setPreview(cached.candidates);
        return;
      }
    } catch {}
    const merged = new Map<string, Candidate>();
    try {
      const [{ plan }, { browserServices }] = await Promise.all([import("@/lib/planner"), import("@/lib/services/browser")]);
      for await (const e of plan({ start: { ...user, label: MY_LOCATION }, waypoints: [], settings }, browserServices)) {
        if (signal.aborted) return;
        if (e.type !== "candidates") continue;
        for (const c of e.candidates) {
          const prev = merged.get(c.restaurant.id);
          if (!prev || effort(c) < effort(prev)) merged.set(c.restaurant.id, c);
        }
        setPreview([...merged.values()]);
      }
      if (signal.aborted) return;
      // A run without candidates must clear the places of the previous filter.
      setPreview([...merged.values()]);
      sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), candidates: [...merged.values()] }));
    } catch {
      // The preview is a bonus; a real search reports its own errors.
    }
  });
  useEffect(() => {
    if (!previewArea || !settingsLoaded || searching || !online) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => void loadPreview(ctrl.signal), 800);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [previewArea, settings, settingsLoaded, searching, online]);

  const candidates = useMemo(() => sortCandidates([...found.values()], sort, settings.diets), [found, sort, settings.diets]);
  const previewCandidates = useMemo(() => sortCandidates(preview, sort, settings.diets), [preview, sort, settings.diets]);
  const listForDetail = viewingFavorite ? favorites : search ? candidates : previewCandidates;
  const selected = listForDetail.find((c) => c.id === selectedId);
  const isFav = (c: Candidate) => favorites.some((f) => f.restaurant.id === c.restaurant.id);
  const mapCandidates = useMemo(
    () => (viewingFavorite && selected ? [selected] : search ? candidates : previewCandidates),
    [viewingFavorite, selected, search, candidates, previewCandidates],
  );
  const mapStations = useMemo(
    () => [...new Map(mapCandidates.map((c) => [c.station.id, c.station])).values()],
    [mapCandidates],
  );

  const run = useCallback(
    async (s: Search, cfg: FilterSettings) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      setError(undefined);
      setEmpty(undefined);
      setNotice(undefined);
      setStaleAt(undefined);
      setSelectedId(undefined);
      setViewingFavorite(false);
      setFound(new Map());
      setStations([]);
      setStep("Route berechnen");
      if (!s.destination) setRoute(undefined);

      let start = s.start;
      if (!start || start.label === MY_LOCATION || !Number.isFinite(start.lat)) {
        try {
          setStep("Standort bestimmen");
          const p = await getPosition();
          setUser(p);
          start = { ...p, label: MY_LOCATION };
        } catch {
          setLoading(false);
          setError("Dein Standort ist nicht freigegeben. Bitte gib einen Startpunkt ein.");
          return;
        }
      }
      if (ctrl.signal.aborted) return;

      const when: When = s.when;
      const t = when.mode === "now" ? undefined : whenDate(when).toISOString();
      const key = searchKey(s, cfg);
      const acc: Snapshot = { key, at: Date.now(), stations: [], candidates: [] };
      const merged = new Map<string, Candidate>();
      try {
        // The planner runs on the device (loaded on demand) so map data is fetched with the user's own quota.
        const [{ plan }, { browserServices }] = await Promise.all([import("@/lib/planner"), import("@/lib/services/browser")]);
        const handle = (e: PlanEvent) => {
          switch (e.type) {
            case "route":
              setRoute(e.route);
              acc.route = e.route;
              break;
            case "progress":
              setStep(e.step);
              break;
            case "stations":
              setStations(e.stations);
              acc.stations = e.stations;
              break;
            case "candidates":
              for (const c of e.candidates) {
                const prev = merged.get(c.restaurant.id);
                if (!prev || effort(c) < effort(prev)) merged.set(c.restaurant.id, c);
              }
              setFound(new Map(merged));
              break;
            case "empty":
              setEmpty(e.reason);
              break;
            case "notice":
              setNotice(e.message);
              break;
            case "error":
              setError(e.message);
              break;
          }
        };
        for await (const e of plan(
          {
            start,
            destination: s.destination,
            waypoints: s.waypoints,
            departure: when.mode === "depart" ? t : undefined,
            mealTime: when.mode === "meal" ? t : undefined,
            settings: cfg,
            precise: s.precise,
          },
          browserServices,
        )) {
          if (ctrl.signal.aborted) return;
          handle(e);
        }
        if (!ctrl.signal.aborted) {
          acc.candidates = [...merged.values()].map(withoutGoogle);
          if (acc.candidates.length) setSnapshot(acc);
          haptic(15);
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        if (snapshot && snapshot.key === key && !navigator.onLine) {
          setRoute(snapshot.route);
          setStations(snapshot.stations);
          setFound(new Map(snapshot.candidates.map((c) => [c.restaurant.id, c])));
          setStaleAt(snapshot.at);
          setError("Keine Verbindung. Du siehst die letzten Ergebnisse.");
        } else {
          setError(
            !navigator.onLine
              ? "Keine Internetverbindung."
              : e instanceof UserFacingError
                ? e.message
                : "Da ist etwas schiefgelaufen. Bitte nochmal versuchen.",
          );
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [setSnapshot, snapshot],
  );

  // Re-run when filters change while results are shown (spec 4: cancel running work).
  const settingsRef = useRef(settings);
  useEffect(() => {
    if (!settingsLoaded || settingsRef.current === settings) return;
    settingsRef.current = settings;
    if (!search) return;
    const t = setTimeout(() => run(search, settings), 500);
    return () => clearTimeout(t);
  }, [settings, settingsLoaded, search, run]);

  const runWithSettings = (s: Search, cfg: FilterSettings) => {
    if (cfg !== settings) {
      settingsRef.current = cfg;
      setSettings(cfg);
    }
    void run(s, cfg);
  };

  const startSearch = (v: SearchValue, cfg = settings) => {
    const s: Search = { ...v, nearby: !v.destination };
    setShowSearch(false);
    setSearch(s);
    setDetent("medium");
    if (v.destination) {
      setRecents((r) => [v.destination!, ...r.filter((x) => x.label !== v.destination!.label)].slice(0, 5));
    }
    runWithSettings(s, cfg);
  };

  const withCuisine = (cuisine?: Cuisine) =>
    cuisine ? { ...settings, cuisines: [cuisine], excludedCuisines: settings.excludedCuisines.filter((c) => c !== cuisine) } : settings;
  const nearbySearch = (cuisine?: Cuisine) => startSearch(
    { start: undefined, destination: undefined, waypoints: [], when: { mode: "now", time: "" } },
    withCuisine(cuisine),
  );

  const closeResults = () => {
    abortRef.current?.abort();
    setSearch(undefined);
    setRoute(undefined);
    setStations([]);
    setFound(new Map());
    setError(undefined);
    setEmpty(undefined);
    setNotice(undefined);
    setLoading(false);
    setSelectedId(undefined);
  };

  const toggleFavorite = (c: Candidate) => {
    haptic();
    const headers = { "x-device-id": deviceId(), "Content-Type": "application/json" };
    if (isFav(c)) {
      setFavorites((f) => f.filter((x) => x.restaurant.id !== c.restaurant.id));
      fetch(`/api/favorites?id=${encodeURIComponent(c.restaurant.id)}`, { method: "DELETE", headers }).catch(() => {});
    } else {
      const fav = withoutGoogle(c);
      setFavorites((f) => [fav, ...f].slice(0, 50));
      fetch("/api/favorites", { method: "PUT", headers, body: JSON.stringify({ ...fav, id: c.restaurant.id }) }).catch(() => {});
    }
  };

  const select = (id: string, fromFavorites = false) => {
    haptic();
    setViewingFavorite(fromFavorites);
    setSelectedId(id);
    setDetent("large");
  };

  const applySuggestion = (patch: Partial<FilterSettings>) => setSettings((s) => ({ ...s, ...patch }));

  const plugSummary = powerSummary(settings);
  const cafesOnly = onlyCafesChosen(settings.cuisines);
  const dietNames = settings.diets.map((d) => DIETS.find((x) => x.id === d)?.label).filter(Boolean);
  const specialtyActive = settings.specialtyCoffee && settings.cuisines.includes("cafe");

  // ---------- Sheet content ----------
  let header: React.ReactNode;
  let body: React.ReactNode;

  if (selected) {
    header = null;
    body = (
      <DetailView
        c={selected}
        nearby={viewingFavorite ? !selected.detourMinutes : !search || !!search.nearby}
        start={!viewingFavorite && search?.start?.label !== MY_LOCATION ? search?.start : undefined}
        destination={viewingFavorite ? undefined : search?.destination}
        waypoints={viewingFavorite ? [] : (search?.waypoints ?? [])}
        favorite={isFav(selected)}
        onBack={() => {
          setSelectedId(undefined);
          setDetent("medium");
        }}
        onToggleFavorite={() => toggleFavorite(selected)}
      />
    );
  } else if (search) {
    const nextWalkMeters = Math.min(MAX_WALK_METERS, settings.maxWalkMeters + 300);
    const title = search.nearby
      ? search.start && search.start.label !== MY_LOCATION
        ? `Rund um ${search.start.label}`
        : "In deiner Nähe"
      : search.destination?.label;
    header = (
      <div className="results-head">
        <div className="results-title">
          <div>
            <h2>{title}</h2>
            <p className="muted">
              {route ? `${fmtDuration(route.durationSec)} · ${fmtKm(route.distanceM)} · ` : ""}
              {loading ? step + " …" : `${candidates.length} ${candidates.length === 1 ? "Treffer" : "Treffer"}`}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Suche schließen" onClick={closeResults}>
            <X size={24} />
          </button>
        </div>
        {loading && <div className="progress" aria-hidden="true" />}
        {candidates.length > 0 && (
          <div className="toolbar">
            <div className="segmented" role="radiogroup" aria-label="Sortierung">
              {SORTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={sort === s.id}
                  className={sort === s.id ? "on" : ""}
                  onClick={() => {
                    haptic();
                    setSort(s.id);
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
    body = (
      <>
        {error && (
          <div className="notice error" role="alert">
            {staleAt ? <WifiOff size={22} /> : null}
            <p>{error}</p>
            {!staleAt && (
              <button type="button" className="secondary-btn" onClick={() => (error.includes("Standort") ? setShowSearch(true) : run(search, settings))}>
                {error.includes("Standort") ? (
                  <>
                    <MapPin size={20} /> Start eingeben
                  </>
                ) : (
                  <>
                    <RotateCw size={20} /> Nochmal
                  </>
                )}
              </button>
            )}
          </div>
        )}
        {notice && !error && (
          <div className="notice" role="status">
            <p>{notice}</p>
          </div>
        )}
        {empty && !loading && candidates.length === 0 && (
          <div className="notice" role="status">
            <span className="notice-emoji" aria-hidden="true">
              🤷
            </span>
            <p>{empty.message}</p>
            {empty.suggestion && (
              <button type="button" className="primary-btn" onClick={() => applySuggestion(empty.suggestion!.patch)}>
                {empty.suggestion.label}
              </button>
            )}
          </div>
        )}
        {loading && candidates.length === 0 && (
          <div className="skeletons" aria-label="Lädt">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton" />
            ))}
          </div>
        )}
        <div className="list">
          {candidates.map((c) => (
            <ResultCard key={c.id} c={c} nearby={search.nearby} favorite={isFav(c)} onOpen={() => select(c.id)} />
          ))}
        </div>
        {!loading && !error && stations.length > 0 && googlePlacesEnabled && !search.precise && (
          <button
            type="button"
            className="secondary-btn more-restaurants"
            onClick={() => {
              haptic();
              const precise = { ...search, precise: true };
              setSearch(precise);
              runWithSettings(precise, settings);
            }}
          >
            <Search size={20} aria-hidden="true" />
            <span>
              Genauer suchen
              <small>
                {!search.nearby && settings.cuisines.length
                  ? "Route in kürzeren Abschnitten durchsuchen"
                  : "Doppelt so viele Orte bei Google abfragen"}
              </small>
            </span>
          </button>
        )}
        {!loading && !error && stations.length > 0 && !googlePlacesEnabled && nextWalkMeters > settings.maxWalkMeters && (
          <button
            type="button"
            className="secondary-btn more-restaurants"
            onClick={() => {
              haptic();
              runWithSettings(search, { ...settings, maxWalkMeters: nextWalkMeters });
            }}
          >
            <Search size={20} aria-hidden="true" />
            <span>
              {cafesOnly ? "Weitere Cafés suchen" : "Weitere Restaurants suchen"}
              <small>Bis {nextWalkMeters.toLocaleString("de-DE")} m Fußweg</small>
            </span>
          </button>
        )}
        {candidates.length > 0 && <p className="footnote center">Daten © OpenStreetMap-Mitwirkende</p>}
      </>
    );
  } else {
    header = (
      <div className="home-head">
        <h1>Hunger?</h1>
        <p className="muted">Voller Akku, voller Bauch.</p>
      </div>
    );
    body = (
      <div className="home">
        <button type="button" className="search-field" onClick={() => setShowSearch(true)}>
          <Search size={24} /> Wohin fährst du?
        </button>
        <section className="nearby-search" aria-labelledby="nearby-search-title">
          <h2 id="nearby-search-title">{cafesOnly ? "Cafés in der Nähe" : "Essen in der Nähe"}</h2>
          <div className="nearby-options">
            {QUICK_CUISINES.map((id) => {
              const { label, emoji } = cuisineInfo(id);
              return (
                <button key={id} type="button" className="secondary-btn" onClick={() => nearbySearch(id)}>
                  <span aria-hidden="true">{emoji}</span> {label}
                </button>
              );
            })}
          </div>
          <button type="button" className="text-btn" onClick={() => nearbySearch()}>
            <Search size={18} aria-hidden="true" /> Mit aktuellen Filtern suchen
          </button>
        </section>
        <button
          type="button"
          className="filter-summary"
          aria-label={`Filter ändern: ${plugSummary}, höchstens ${settings.maxDetourMinutes} Minuten zusätzliche Fahrzeit, ${settings.maxWalkMeters} Meter zu Fuß${dietNames.length ? `, ${dietNames.join(", ")}` : ""}${specialtyActive ? ", nur Specialty Coffee" : ""}`}
          onClick={() => setShowFilter(true)}
        >
          <span className="filter-summary-head">
            <SlidersHorizontal size={16} aria-hidden="true" /> Deine Filter
            <span className="filter-summary-edit">
              Ändern <ChevronRight size={16} aria-hidden="true" />
            </span>
          </span>
          <span className="filter-pills" aria-hidden="true">
            <span className="filter-pill">
              <Zap size={15} /> {plugSummary}
            </span>
            <span className="filter-pill">
              <CarFront size={15} /> +{settings.maxDetourMinutes}&nbsp;min
            </span>
            <span className="filter-pill">
              <Footprints size={15} /> {settings.maxWalkMeters}&nbsp;m
            </span>
            {dietNames.map((name) => (
              <span key={name} className="filter-pill">
                <Leaf size={15} /> {name}
              </span>
            ))}
            {specialtyActive && (
              <span className="filter-pill">
                <Coffee size={15} /> Specialty Coffee
              </span>
            )}
          </span>
        </button>
        {favorites.length > 0 && (
          <>
            <h3 className="section-title">Gemerkt ❤️</h3>
            <div className="list">
              {favorites.map((c) => (
                <ResultCard key={c.id} c={c} nearby={false} favorite onOpen={() => select(c.id, true)} />
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  const mapProps = {
    route: route?.coords,
    stations: mapStations,
    candidates: mapCandidates,
    selectedId,
    user,
    dark,
    bottomInset: sheetH,
    onSelect: (id: string) => select(id, viewingFavorite),
  };
  const osmMap = <MapView {...mapProps} />;

  return (
    <main className="app">
      {googleMapsKey && googleMapsMapId ? (
        <GoogleMapView {...mapProps} mapId={googleMapsMapId} fallback={osmMap} />
      ) : osmMap}

      <div className="top-bar">
        <div className="brand glass" aria-label="Plug and Plate">
          <Logo size={26} /> Plug &amp; Plate
        </div>
        {!online && (
          <div className="offline glass" role="status">
            <WifiOff size={18} /> Offline
          </div>
        )}
        <div className="top-actions">
          <button type="button" className="icon-btn glass" aria-label="Filter" onClick={() => setShowFilter(true)}>
            <SlidersHorizontal size={24} />
          </button>
          <button
            type="button"
            className="icon-btn glass"
            aria-label="Mein Standort"
            onClick={() =>
              getPosition()
                .then((p) => setUser({ ...p }))
                .catch(() => setError("Standort nicht verfügbar"))
            }
          >
            <LocateFixed size={24} />
          </button>
        </div>
      </div>

      <BottomSheet detent={detent} onDetent={setDetent} header={header} onHeight={setSheetH}>
        {body}
      </BottomSheet>

      {showSearch && (
        <SearchPanel
          initial={search ? search : { waypoints: [], when: { mode: "now", time: "" } }}
          user={user}
          recents={recents}
          diets={settings.diets}
          cafesOnly={cafesOnly}
          onClose={() => setShowSearch(false)}
          onSubmit={(v, cuisine, diets) => startSearch(v, { ...withCuisine(cuisine), diets })}
        />
      )}
      {showFilter && <FilterSheet value={settings} onChange={setSettings} onClose={() => setShowFilter(false)} />}
    </main>
  );
}
