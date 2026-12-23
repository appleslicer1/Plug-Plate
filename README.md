# Plug & Plate ⚡️🍽️

Web-App (PWA) fürs iPhone: Findet Restaurants, die man während eines Schnellladestopps bequem zu Fuß erreicht – entlang einer Route oder in der Nähe.

## Funktionen

- **Route planen** (Start, Ziel, bis zu 2 Zwischenstopps) oder **„Essen in der Nähe“** mit einem Tipp
- **Wann?** Jetzt los · Später los · „Ich möchte essen um …“ (berechnet die späteste Abfahrt)
- Filter: Umweg gesamt, Fußweg, Ladeleistung, Stecker, Küche, Ernährung, Öffnungszeiten – bleiben gespeichert
- Treffer zeigen die gesamte zusätzliche Fahrzeit (zur Ladesäule und zurück auf die Route; bei „Essen in der Nähe“ nur die Hinfahrt), Fußweg (min + m), Ladeleistung und Öffnungsstatus zur Essenszeit (inkl. Feiertage)
- Sortierung, 🔊 **Vorlesen** des besten Tipps, 🎲 **Überrasch mich**, ❤️ Favoriten
- Website (falls in OpenStreetMap hinterlegt) und Google-Maps-Suche nach dem Restaurant direkt in der Trefferliste
- Autofahrt in Google Maps über die Ladesäule zum Ziel; Fußweg zum Restaurant separat
- Leere Ergebnisse werden erklärt, mit Ein-Tipp-Vorschlag (z. B. „20 min erlauben“)
- Hell/Dunkel, VoiceOver-Texte, große Tap-Flächen, Offline-Hinweis mit letzten Ergebnissen

Auf dem iPhone: Seite in Safari öffnen → Teilen → **Zum Home-Bildschirm**.

## Technik

| Bereich | Lösung |
|---|---|
| App | Next.js (App Router), TypeScript, PWA |
| Karte | Google Maps (mit Konfiguration) oder MapLibre GL + OpenFreeMap |
| Routing | OSRM (Auto: router.project-osrm.org, Fuß: routing.openstreetmap.de) |
| Ladesäulen & Restaurants | OpenStreetMap via Overpass API (Stecker, kW, Küche, Diät-Tags, Öffnungszeiten) |
| Adresssuche | Photon (komoot) |
| Datenbank | Neon Postgres: Favoriten pro Gerät + Cache für API-Antworten (Tabellen werden automatisch angelegt) |
| Hosting | Vercel |

Die Kernlogik (`src/lib/planner.ts`) hängt nur am Interface `Services` und ist mit Mock-Diensten getestet. Sie läuft **auf dem Gerät**: Overpass wird direkt vom iPhone abgefragt (eigenes Kontingent statt geteilter Server-IP), Routing läuft über `/api/osrm` (mit Neon-Cache), `/api/overpass` ist der Fallback mit Query-Whitelist.

### Google-Karte aktivieren

1. In einem Google-Cloud-Projekt mit aktiver Abrechnung die **Maps JavaScript API** aktivieren und eine **JavaScript-Karten-ID** erstellen.
2. Einen Browser-API-Key erstellen. Den Key per Website-Einschränkung auf die App-Domains (und lokal ggf. auf `http://localhost:3000/*`) und per API-Einschränkung auf die Maps JavaScript API begrenzen.
3. `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` und `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` in `.env.local` bzw. in den Vercel-Umgebungsvariablen setzen. Danach den Dev-Server neu starten bzw. neu deployen; die Werte sind öffentlich und werden beim Build eingebunden.

Ohne diese Konfiguration oder bei einem Ladefehler bleibt die OpenStreetMap-Karte verfügbar. Die Google-Maps-Links funktionieren unabhängig davon ohne API-Key. Routing und Restaurantsuche verwenden weiterhin OSRM bzw. OpenStreetMap.

### Abweichungen von der Spec (`LadeGenuss_Spec.md`)

- Web-App statt nativer Swift-App, freie OSM-Daten statt Google Places → keine Bewertungen/Preisklassen.
- Besuchszeit: Man isst **während** des Ladens (Ankunft Restaurant = Ankunft Ladesäule + Fußweg), nicht erst nach dem Laden.
- Ernährungsfilter blendet nur Orte mit ausdrücklichem „nein“ aus; Orte ohne Angabe bleiben sichtbar.

## Entwicklung

```bash
npm install          # kopiert auch den MapLibre-Worker nach public/vendor
cp .env.example .env.local   # optional DATABASE_URL eintragen
npm run dev
npm test             # Unit-Tests (Filter, Zeiten, Öffnungszeiten, Planner)
npm run lint
```

Daten © OpenStreetMap-Mitwirkende (ODbL).
