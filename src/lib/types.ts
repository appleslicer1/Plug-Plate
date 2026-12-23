export type LatLon = { lat: number; lon: number };

export type Place = LatLon & { label: string; sub?: string };

export type ConnectorType = "ccs2" | "type2" | "chademo";
export type Cuisine =
  | "german"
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
  minChargerPowerKW: number;
  connectors: ConnectorType[];
  cuisines: Cuisine[];
  diets: Diet[];
  requireOpenAtVisit: boolean;
  openingBufferMinutes: number;
};

export type ChargingStation = LatLon & {
  id: string;
  name: string;
  operatorName?: string;
  maxPowerKW?: number;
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
};

export type OpenState =
  | { kind: "open"; closesAt?: string; minutesLeft?: number }
  | { kind: "closingSoon"; closesAt: string; minutesLeft: number }
  | { kind: "closed"; opensAt?: string }
  | { kind: "unknown" };

export type Candidate = {
  id: string;
  station: ChargingStation;
  restaurant: Restaurant;
  detourMinutes: number;
  driveToStationMinutes: number;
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
  | { type: "error"; message: string }
  | { type: "done" };
