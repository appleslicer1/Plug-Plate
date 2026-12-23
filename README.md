# Plug & Plate ⚡️🍽️

Web-App (PWA) fürs iPhone: Findet Restaurants, die man während eines Schnellladestopps bequem zu Fuß erreicht – entlang einer Route oder in der Nähe.

## Funktionen

- **Route planen** (Start, Ziel, bis zu 2 Zwischenstopps) oder **„Essen in der Nähe“** mit Schnellbuttons für Deutsch, Asiatisch, Fastfood und Café. Ein Schnellbutton startet die Suche und speichert die gewählte Küche als Filter.
- **Wann?** Jetzt los · Später los · „Ich möchte essen um …“ (berechnet die späteste Abfahrt)
- Filter: Umweg gesamt, Fußweg, Ladeleistung, Stecker, Küche, Ernährung, Öffnungszeiten – bleiben gespeichert
- Treffer zeigen die gesamte zusätzliche Fahrzeit (zur Ladesäule und zurück auf die Route; bei „Essen in der Nähe“ nur die Hinfahrt), Fußweg (min + m), Ladeleistung und Öffnungsstatus zur Essenszeit (inkl. Feiertage)
- Sortierung, 🔊 **Vorlesen** des besten Tipps, 🎲 **Überrasch mich**, ❤️ Favoriten
- Schnellbuttons für die Website (falls in OpenStreetMap hinterlegt) und die Google-Maps-Suche nach dem Restaurant in der Trefferliste und Detailansicht
- Optional auf Abruf in der Restaurantdetailansicht: Google-Bewertung, aktuelle Öffnungszeiten und Hinweis auf vorübergehend/dauerhaft geschlossen; die Suche selbst bleibt bei OpenStreetMap
- In OpenStreetMap als nicht mehr in Betrieb oder durchgehend geschlossen markierte Restaurants werden nicht angezeigt, unabhängig vom Öffnungszeitenfilter
- **Weitere Restaurants suchen** wiederholt die Suche mit bis zu 300 m mehr Fußweg (maximal 1.000 m) und übernimmt das neue Limit in die Filter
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

### Google-Bewertungen und Öffnungszeiten aktivieren

1. Im Google-Cloud-Projekt mit aktiver Abrechnung die **Places API (New)** aktivieren.
2. Einen **eigenen Server-Key** erstellen (ohne Website-Einschränkung, da die Abfrage vom Server kommt) und per API-Einschränkung nur für die Places API (New) freigeben.
3. In Vercel (bzw. `.env.local`) setzen: `GOOGLE_PLACES_API_KEY=<Server-Key>` (geheim, nicht `NEXT_PUBLIC_`) und `NEXT_PUBLIC_GOOGLE_PLACES_ENABLED=true`. Danach neu deployen bzw. den Dev-Server neu starten.
4. Empfohlen: In Google Cloud unter *APIs & Dienste → Places API (New) → Kontingente* ein Tageslimit für Text Search setzen und ein Budget mit Benachrichtigung anlegen.

Erst beim Tippen auf **Bewertung & aktuelle Öffnungszeiten laden** fragt `/api/google-place` Google per Text Search (Name, Adresse, 250 m um das Restaurant) ab. Die Felder Bewertung und Öffnungszeiten fallen in eine kostenpflichtige SKU. Ergebnisse werden weder gespeichert noch für die Sortierung verwendet. Die Route begrenzt Abfragen pro IP (15/min, pro Serverinstanz).

Fehler werden verständlich angezeigt: aufgebrauchtes Kontingent (HTTP 429 / `RESOURCE_EXHAUSTED`), fehlende Abrechnung, ungültiger oder nicht freigegebener Key, fehlende Konfiguration sowie vorübergehende Störungen (mit **Erneut versuchen**). Details stehen in den Vercel-Funktionslogs (`google place lookup failed`).

### Abweichungen von der Spec (`LadeGenuss_Spec.md`)

- Web-App statt nativer Swift-App. Die Suche nutzt freie OSM-Daten statt Google Places; Sterne und aktuelle Öffnungszeiten sind optional über die Places API (New) verfügbar.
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
