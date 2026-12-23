import type { Candidate, LatLon, Place, Restaurant } from "./types";

const coordinates = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

export function googleMapsDriveUrl(
  c: Pick<Candidate, "station" | "routeLegIndex">,
  destination?: Place,
  waypoints: Place[] = [],
  start?: Place,
) {
  const p = new URLSearchParams({ api: "1", destination: coordinates(destination ?? c.station), travelmode: "driving" });
  if (start) p.set("origin", coordinates(start));
  if (destination) {
    const stops: LatLon[] = waypoints.slice(0, 2);
    stops.splice(c.routeLegIndex ?? 0, 0, c.station);
    p.set("waypoints", stops.map(coordinates).join("|"));
  }
  return `https://www.google.com/maps/dir/?${p}`;
}

export function googleMapsWalkUrl(c: Pick<Candidate, "station" | "restaurant">) {
  const p = new URLSearchParams({
    api: "1",
    origin: coordinates(c.station),
    destination: coordinates(c.restaurant),
    travelmode: "walking",
  });
  return `https://www.google.com/maps/dir/?${p}`;
}

export function googleMapsRestaurantUrl(r: Pick<Restaurant, "name" | "lat" | "lon" | "address">) {
  const p = new URLSearchParams({ api: "1", query: `${r.name}, ${r.address ?? coordinates(r)}` });
  return `https://www.google.com/maps/search/?${p}`;
}
