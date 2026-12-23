export const googleMapsKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
let configured = false;

export async function loadGoogleLibrary<K extends keyof google.maps.ImportLibraryMap>(library: K) {
  if (!googleMapsKey) throw new Error("Google Maps API key is missing");
  const { importLibrary, setOptions } = await import("@googlemaps/js-api-loader");
  if (!configured) {
    setOptions({ key: googleMapsKey, language: "de" });
    configured = true;
  }
  return importLibrary(library);
}
