# Plug & Plate ⚡️🍽️

Web-App (PWA) fürs iPhone: Findet Restaurants, die man während eines Schnellladestopps bequem zu Fuß erreicht – entlang einer Route oder in der Nähe.

## Funktionen

- **Route planen** (Start, Ziel, bis zu 2 Zwischenstopps) oder **„Essen in der Nähe“**, jeweils mit Schnellbuttons für Regional, Asiatisch, Fastfood und Café. Ein Schnellbutton startet die Suche und speichert die gewählte Küche als Filter.
- **Wann?** Jetzt los · Später los · „Ich möchte essen um …“ (berechnet die späteste Abfahrt)
- Filter: zusätzliche Fahrzeit, Fußweg, Stecker (CCS, Typ 2) mit eigener Mindestleistung (DC ≥ 50/150/300 kW, AC ≥ 11/22 kW), Küche (gewünschte und ausgeschlossene), Ernährung, Öffnungszeiten – bleiben gespeichert
- Treffer zeigen die gesamte zusätzliche Fahrzeit (zur Ladesäule und zurück auf die Route; bei „Essen in der Nähe“ nur die Hinfahrt), Fußweg (min + m), Ladeleistung und Öffnungsstatus zur Essenszeit (inkl. Feiertage). Ist „Geschlossene ausblenden“ aus, werden die Öffnungszeiten nicht geprüft: kein Status, keine Sortierung danach
- Sortierung, ❤️ Favoriten
- Schnellbuttons für die Website (falls hinterlegt) und die Google-Maps-Suche nach dem Restaurant in der Trefferliste und Detailansicht
- Mit Google Places (optional): Restaurants kommen aus Google Maps inkl. Bewertung, aktueller Öffnungszeiten und Filter „Bewertung ab …“; dauerhaft oder vorübergehend geschlossene Orte werden ausgeblendet. Ohne Google oder bei Google-Fehlern (z. B. Kontingent aufgebraucht) wird automatisch OpenStreetMap genutzt und ein Hinweis angezeigt.
- „Regional“ zeigt landestypische Lokale des Landes, in dem das Restaurant liegt (Land aus Google-Adresse bzw. OSM `addr:country`, sonst Deutschland): z. B. Gasthaus/Wirtshaus in Deutschland, Brasserie/Auberge in Frankreich, Trattoria/Osteria in Italien – per Google-Typ (`french_restaurant` …), OSM-Küche oder klassischem Namen, keine Imbisse, Ketten oder fremden Küchen (Regeln in `src/lib/regional.ts`). Alte Einstellungen „Deutsch“ werden automatisch zu „Regional“
- Küchen ausschließen („Nicht anzeigen“), z. B. keine Pizza oder kein Fastfood; bei Google wird die Umkreissuche schon entsprechend eingeschränkt
- **Nur Specialty Coffee**: Ist Café gewählt, erscheint im Filter der Schalter „Nur Specialty Coffee“. Dann zählen nur Röstereien und Cafés, die sich als Specialty Coffee beschreiben (Google: Kategorie `coffee_roastery`, Name, Beschreibung, Bewertungen; OSM: `craft=coffee_roaster`, `microroasting=yes` oder Name bzw. `official_name`). Andere gewählte Küchen bleiben unberührt
- Live-Belegung der Ladesäule in der Detailansicht („3 von 8 frei“, je Stecker/Leistung, außer Betrieb, Stand) über Google Places `evChargeOptions` – nur wo Google Echtzeitdaten hat
- In OpenStreetMap als nicht mehr in Betrieb oder durchgehend geschlossen markierte Restaurants werden nicht angezeigt, unabhängig vom Öffnungszeitenfilter
- **Genauer suchen** wiederholt die Suche bei Google feiner: Routen mit Essensart in ca. 12-km-Abschnitten (max. 20 Abfragen), sonst doppelt so viele Orte (16). Ohne Google-Anbindung erweitert der Button stattdessen den Fußweg um 300 m (max. 1.000 m)
- Beim Start zeigt die Karte (mit Standortfreigabe) im Hintergrund nach und nach passende Restaurants mit Ladesäule in der Nähe; das Ergebnis wird pro Gegend und Filter 30 Minuten in der Sitzung zwischengespeichert (mit Google bis zu 8 Abfragen je Vorschau)
- Auf der Karte haben Restaurant und zugehörige Ladesäule(n) dieselbe Farbe (nahe Säulen bekommen unterschiedliche Farben; gehören mehrere Säulen zu einem Restaurant, ist der Ring mehrfarbig). Bis 8 Säulen ist jede Farbe eindeutig; bei mehr Säulen tragen Säulen und Restaurants zusätzlich eine Säulennummer (z. B. „3“ bzw. „1·3“)
- Die Fußweg-Kachel im Detail öffnet den Fußweg von der Ladesäule zum Restaurant direkt in Google Maps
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
| Ladesäulen | OpenStreetMap via Overpass API (Stecker, kW) |
| Restaurants | Google Places API (New) Nearby Search, Fallback OpenStreetMap (Küche, Diät-Tags, Öffnungszeiten) |
| Adresssuche | Photon (komoot) |
| Datenbank | Neon Postgres: Favoriten pro Gerät + Cache für API-Antworten (Tabellen werden automatisch angelegt) |
| Hosting | Vercel |

Die Kernlogik (`src/lib/planner.ts`) hängt nur am Interface `Services` und ist mit Mock-Diensten getestet. Sie läuft **auf dem Gerät**: Overpass läuft zuerst über `/api/overpass` (Query-Whitelist, Neon-Cache, meist ~1 s), nur bei Fehlern direkt vom Gerät; Routing läuft über `/api/osrm` (mit Neon-Cache). Bei Routen mit Essensart startet die Google-Suche parallel zur Ladesäulensuche.

### Google-Karte aktivieren

1. In einem Google-Cloud-Projekt mit aktiver Abrechnung die **Maps JavaScript API** aktivieren und eine **JavaScript-Karten-ID** erstellen.
2. Einen Browser-API-Key erstellen. Den Key per Website-Einschränkung auf die App-Domains (und lokal ggf. auf `http://localhost:3000/*`) und per API-Einschränkung auf die Maps JavaScript API begrenzen.
3. `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` und `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` in `.env.local` bzw. in den Vercel-Umgebungsvariablen setzen. Danach den Dev-Server neu starten bzw. neu deployen; die Werte sind öffentlich und werden beim Build eingebunden.

Ohne diese Konfiguration oder bei einem Ladefehler bleibt die OpenStreetMap-Karte verfügbar. Die Google-Maps-Links funktionieren unabhängig davon ohne API-Key. Routing verwendet weiterhin OSRM.

### Restaurants aus Google Maps aktivieren

1. Im Google-Cloud-Projekt mit aktiver Abrechnung die **Places API (New)** aktivieren.
2. Einen **eigenen Server-Key** erstellen (ohne Website-Einschränkung, da die Abfrage vom Server kommt) und per API-Einschränkung nur für die Places API (New) freigeben.
3. In Vercel (bzw. `.env.local`) setzen: `GOOGLE_PLACES_API_KEY=<Server-Key>` (geheim, nicht `NEXT_PUBLIC_`) und `NEXT_PUBLIC_GOOGLE_PLACES_ENABLED=true`. Danach neu deployen bzw. den Dev-Server neu starten.
4. Empfohlen: In Google Cloud unter *APIs & Dienste → Places API (New) → Kontingente* ein Tageslimit für Nearby Search und Text Search setzen und ein Budget mit Benachrichtigung anlegen.

Pro Suche fragt `/api/google-restaurants` Google per **Nearby Search** rund um die Ladesäulen ab (nahe Säulen werden zusammengefasst; höchstens 8 Standorte à 20 Treffer, über die ganze Strecke verteilt; bei gewählter Essensart nur passende Typen). Ist bei einer Route eine Essensart gewählt, sucht zusätzlich eine **Text Search entlang der Route** (z. B. „traditionelles Restaurant regionale Küche“; lange Strecken in Abschnitten von ca. 30 km, weil Google pro Abfrage höchstens 20 Treffer liefert). Danach werden nur die Ladesäulen in Gehweite dieser Treffer geprüft, und die Umkreissuche entfällt; nur wenn es neben keinem Treffer eine Ladesäule gibt, wird wie oben gesucht. Die Felder Bewertung, Öffnungszeiten, Website und Telefon fallen in die Enterprise-SKU, d. h. eine Suche kostet bis zu 8 Abfragen, eine Routensuche mit Essensart insgesamt höchstens 8 (Abschnitte × Essensarten), mit Ernährung zusätzlich höchstens 4 je Essensart. Ist eine Ernährung gewählt (z. B. vegan), fragt die Suche zusätzlich Bewertungen, Beschreibung, KI-Zusammenfassung und „serviert vegetarisch“ ab (SKU Enterprise + Atmosphere, etwas teurer). Entlang der Route läuft dann neben der unveränderten Küchensuche eine zweite Text Search mit dem Stichwort „vegane Optionen“; sie kann nur Treffer ergänzen, nie ersetzen, und bekommt die halbe Abfragenzahl (höchstens 4 statt 8 Abschnitte bei Normal, 10 statt 20 bei Präzise). Schlägt sie fehl, bleiben die Küchentreffer erhalten. Dieselben Zusatzfelder fragt „Nur Specialty Coffee“ bei gewähltem Café ab; dabei sucht die Suche nach „Specialty Coffee Kaffeerösterei“ statt nach „Café“ (entlang der Route und zusätzlich zur Umkreissuche um Ladesäulen). Ohne Google erkennt OpenStreetMap Specialty nur an `craft=coffee_roaster`, `microroasting=yes` oder am Namen, deshalb bleiben es dort oft nur wenige Orte. Um Ladesäulen sucht dann zusätzlich je Standort eine Text Search (z. B. „Restaurant vegane Optionen“), weil die Nearby Search nur die 20 nächsten Orte liefert; das verdoppelt dort die Abfragen. Treffer mit Hinweis (Google-Typ `vegan_restaurant`, Text wie „vegane Maultasche“ ohne Verneinung) stehen ganz oben; im Detail steht der Beleg. Lehnt Google die Zusatzfelder ab (Fehler 400 oder 403), läuft die Suche ohne sie weiter. Google-Daten werden nur im Speicher der laufenden Sitzung gehalten; Favoriten und der Offline-Stand speichern sie nicht. Für Favoriten oder OSM-Treffer lädt `/api/google-place` (Text Search) Bewertung und Öffnungszeiten auf Abruf. `/api/charger-availability` fragt beim Öffnen eines Treffers per Nearby Search (Typ `electric_vehicle_charging_station`, 150 m) die Belegung ab (Enterprise-SKU, eine Abfrage pro Öffnen, 2 min im Speicher). Die Routen begrenzen Abfragen pro IP (60, 15 bzw. 20/min, pro Serverinstanz).


Fehler werden verständlich angezeigt: aufgebrauchtes Kontingent (HTTP 429 / `RESOURCE_EXHAUSTED`), fehlende Abrechnung, ungültiger oder nicht freigegebener Key, fehlende Konfiguration sowie vorübergehende Störungen (mit **Erneut versuchen**). Details stehen in den Vercel-Funktionslogs (`google restaurant search failed` / `google place lookup failed`).

### Abweichungen von der Spec (`LadeGenuss_Spec.md`)

- Web-App statt nativer Swift-App. Restaurants kommen mit Konfiguration aus Google Places (New), sonst aus freien OSM-Daten; Ladesäulen immer aus OSM.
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
