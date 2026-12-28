export type LatLon = { lat: number; lon: number };

export type Place = LatLon & { label: string; sub?: string };

export type ConnectorType = "ccs2" | "type2" | "chademo";
export type Cuisine =
  | "regional"
  | "italian"
  | "asian"
  | "turkish"
  | "greek"
  | "indian"
  | "mexican"
  | "burger"
  | "fast_food"
  | "pizza"
  | "cafe"
  | "other";
export type Diet = "vegan" | "vegetarian" | "gluten_free" | "lactose_free" | "halal" | "kosher";
export type SortKey = "effort" | "detour" | "walk";

export type FilterSettings = {
  maxDetourMinutes: number;
  maxWalkMeters: number;
  /** Minimum DC power (CCS/CHAdeMO). */
  minChargerPowerKW: number;
  /** Minimum AC power (Typ 2). */
  minAcPowerKW: number;
  connectors: ConnectorType[];
  cuisines: Cuisine[];
  /** Cuisines that are never shown. */
  excludedCuisines: Cuisine[];
  diets: Diet[];
  requireOpenAtVisit: boolean;
  openingBufferMinutes: number;
  /** Minimum Google rating; 0 = any. Only applies to restaurants with Google data. */
  minRating: number;
  /** With "Café" chosen: only specialty coffee places count as cafés. */
  specialtyCoffee: boolean;
};

export type ChargingStation = LatLon & {
  id: string;
  name: string;
  operatorName?: string;
  maxPowerKW?: number;
  /** Power per plug type, if tagged. */
  powerKW?: Partial<Record<ConnectorType, number>>;
  connectors: ConnectorType[];
  pointCount?: number;
};

export type Restaurant = LatLon & {
  id: string;
  name: string;
  address?: string;
  cuisines: Cuisine[];
  cuisineRaw?: string;
  diets: Diet[];
  dietsNo: Diet[];
  openingHours?: string;
  website?: string;
  phone?: string;
  /** ISO 3166 country code, if known (decides what "regional" cuisine means). */
  country?: string;
  /** A café that is a specialty coffee place (roastery or described as such). */
  specialtyCoffee?: boolean;
  /** Present when the restaurant comes from Google Places. Must not be stored permanently. */
  google?: GooglePlaceInfo;
};

export type GooglePlaceInfo = {
  name: string;
  rating?: number;
  ratingCount?: number;
  businessStatus?: "OPERATIONAL" | "CLOSED_TEMPORARILY" | "CLOSED_PERMANENTLY";
  openNow?: boolean;
  weekdayHours?: string[];
  mapsUri?: string;
  /** Why a diet was detected, e.g. a review excerpt. */
  dietEvidence?: Partial<Record<Diet, string>>;
};

export type OpenState =
  | { kind: "open"; closesAt?: string; minutesLeft?: number }
  | { kind: "closingSoon"; closesAt: string; minutesLeft: number }
  | { kind: "closed"; opensAt?: string }
  | { kind: "unknown" }
  /** Opening hours were not looked at because "Geschlossene ausblenden" is off. */
  | { kind: "notChecked" };

export type Candidate = {
  id: string;
  station: ChargingStation;
  restaurant: Restaurant;
  detourMinutes: number;
  driveToStationMinutes: number;
  /** Driving distance from the start to the charger. */
  driveToStationMeters?: number;
  routeLegIndex?: number;
  walkMeters: number;
  walkMinutes: number;
  walkEstimated: boolean;
  arriveStation: string;
  visitStart: string;
  departureLatest?: string;
  openState: OpenState;
};

export type PlanRequest = {
  start: Place;
  destination?: Place;
  waypoints?: Place[];
  departure?: string;
  mealTime?: string;
  settings: FilterSettings;
  /** Search Google in finer steps (more calls) for more and better matches. */
  precise?: boolean;
};

export type RouteInfo = {
  coords: [number, number][];
  durationSec: number;
  distanceM: number;
};

export type EmptyReason = {
  code: "noStations" | "noStationsInDetour" | "noRestaurants" | "filtered" | "closed" | "tooLate";
  message: string;
  suggestion?: { label: string; patch: Partial<FilterSettings> };
};

export type PlanEvent =
  | { type: "route"; route: RouteInfo }
  | { type: "progress"; step: string }
  | { type: "stations"; stations: ChargingStation[] }
  | { type: "candidates"; candidates: Candidate[] }
  | { type: "empty"; reason: EmptyReason }
  | { type: "notice"; message: string }
  | { type: "error"; message: string }
  | { type: "done" };

export type ChargerConnectorAvailability = {
  type: ConnectorType | "tesla" | "other";
  maxPowerKW?: number;
  count: number;
  available?: number;
  outOfService?: number;
};

/** Live charger occupancy from Google Places; must not be stored permanently. */
export type ChargerAvailability = {
  name: string;
  connectors: ChargerConnectorAvailability[];
  /** Free connectors over all aggregations with live data; undefined when Google has no live data. */
  available?: number;
  /** Connectors covered by the live data. */
  liveTotal?: number;
  total: number;
  outOfService?: number;
  updatedAt?: string;
  mapsUri?: string;
};
