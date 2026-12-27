/**
 * "Regional" means the local cuisine of the country a place is in: a Gasthaus in Germany,
 * a brasserie or auberge in France, a trattoria in Italy.
 */
type Region = {
  /** Google place types that stand for the local cuisine. */
  types: string[];
  /** OpenStreetMap cuisine tags that stand for the local cuisine. */
  osm: string[];
  /** Names of classic local places. */
  names: RegExp;
};

const GERMAN_OSM = [
  "german", "bavarian", "franconian", "swabian", "baden", "hessian", "palatine", "saxon", "thuringian",
  "westphalian", "rhenish", "frisian", "north_german", "austrian", "tyrolean", "alpine", "schnitzel",
];
const GERMAN_NAMES =
  /gasthaus|gasthof|gaststätte|gaststube|wirtshaus|wirtschaft|brauhaus|brauerei|bräu|stüberl|stube|ratskeller|keller|schänke|schenke|biergarten|hütte|krug|(^|[\s-])alm($|[\s-])|^(zum|zur|zu den)\s/i;
const FRENCH_NAMES = /auberge|brasserie|bistrot?|relais|bouchon|estaminet|winstub|ferme|cr[eê]perie|r[ôo]tisserie|taverne|^chez\s/i;

const REGIONS: Record<string, Region> = {
  DE: { types: ["german_restaurant", "bavarian_restaurant"], osm: GERMAN_OSM, names: GERMAN_NAMES },
  AT: { types: ["austrian_restaurant", "german_restaurant", "bavarian_restaurant"], osm: GERMAN_OSM, names: GERMAN_NAMES },
  CH: {
    types: ["swiss_restaurant", "fondue_restaurant"],
    osm: ["swiss", "fondue", "raclette", "alpine"],
    names: /gasthaus|gasthof|wirtschaft|beiz|stübli|stube|hütte|auberge|brasserie|(^|[\s-])alp($|[\s-])|^(zum|zur)\s/i,
  },
  LI: { types: ["swiss_restaurant", "austrian_restaurant"], osm: ["swiss", "austrian", "alpine"], names: GERMAN_NAMES },
  FR: {
    types: ["french_restaurant"],
    osm: ["french", "alsatian", "breton", "provencal", "savoyard", "lyonnaise", "basque", "crepe", "crêpe", "galette"],
    names: FRENCH_NAMES,
  },
  BE: { types: ["belgian_restaurant", "french_restaurant"], osm: ["belgian", "french"], names: /brasserie|estaminet|bistrot?|auberge|herberg|taverne|eetcaf[eé]/i },
  LU: { types: ["french_restaurant", "german_restaurant"], osm: ["luxembourgish", "french"], names: /brasserie|auberge|bistrot?|stuff|wirtschaft|gasthaus/i },
  NL: { types: ["dutch_restaurant"], osm: ["dutch"], names: /eetcaf[eé]|herberg|pannenkoe?k|brasserie|uitspanning/i },
  IT: { types: ["italian_restaurant"], osm: ["italian"], names: /trattoria|osteria|locanda|agriturismo|taverna|enoteca/i },
  ES: { types: ["spanish_restaurant", "tapas_restaurant", "basque_restaurant"], osm: ["spanish", "tapas", "basque", "catalan"], names: /mes[oó]n|taberna|asador|venta|bodega|tasca|sidrer[ií]a/i },
  PT: { types: ["portuguese_restaurant"], osm: ["portuguese"], names: /tasca|taberna|churrasqueira|marisqueira/i },
  PL: { types: ["polish_restaurant"], osm: ["polish"], names: /karczma|gospoda|zajazd|bar mleczny/i },
  CZ: { types: ["czech_restaurant"], osm: ["czech"], names: /hospoda|hostinec|pivnice|krčma/i },
  SK: { types: ["eastern_european_restaurant"], osm: ["slovak"], names: /koliba|krčma|salaš/i },
  SI: { types: ["eastern_european_restaurant"], osm: ["slovenian"], names: /gostilna|gostišče/i },
  HU: { types: ["hungarian_restaurant"], osm: ["hungarian"], names: /csárda|vendéglő/i },
  HR: { types: ["croatian_restaurant"], osm: ["croatian"], names: /konoba/i },
  RO: { types: ["romanian_restaurant"], osm: ["romanian"], names: /hanul|cârciuma/i },
  DK: { types: ["danish_restaurant", "scandinavian_restaurant"], osm: ["danish", "scandinavian"], names: /\bkro\b/i },
  SE: { types: ["scandinavian_restaurant"], osm: ["swedish", "scandinavian"], names: /värdshus|krog/i },
  NO: { types: ["scandinavian_restaurant"], osm: ["norwegian", "scandinavian"], names: /vertshus|kro\b/i },
  FI: { types: ["scandinavian_restaurant"], osm: ["finnish", "scandinavian"], names: /majatalo/i },
  GB: { types: ["british_restaurant"], osm: ["british", "english", "scottish", "welsh"], names: /\b(inn|arms|tavern)\b/i },
  IE: { types: ["irish_restaurant"], osm: ["irish"], names: /\b(inn|tavern)\b/i },
  GR: { types: ["greek_restaurant"], osm: ["greek"], names: /taverna|ταβέρνα|ψησταριά/i },
  TR: { types: ["turkish_restaurant"], osm: ["turkish"], names: /lokanta|ocakbaşı/i },
};

/** OSM tags meaning "local food" everywhere. */
const GENERIC_OSM = ["regional", "local", "traditional"];

/** Place types that say nothing about the cuisine's origin. */
export const NEUTRAL_TYPES = new Set([
  "restaurant", "family_restaurant", "fine_dining_restaurant", "european_restaurant", "breakfast_restaurant",
  "brunch_restaurant", "buffet_restaurant", "seafood_restaurant", "soup_restaurant", "dessert_restaurant",
  "vegan_restaurant", "vegetarian_restaurant",
]);

/** Name parts that point to a foreign cuisine, with the countries where they are local. */
const FOREIGN_WORDS: [string, string[]][] = [
  ["pizz", ["IT"]],
  ["sushi|asia|china|thai|wok|curry|indian|taco|burger|mediterran|nostrum", []],
  ["döner|doner|kebab", ["TR"]],
  ["griech|hellas|olymp|akropolis", ["GR"]],
  ["italia|trattoria|osteria|ristorante", ["IT"]],
  ["taverne|taverna", ["GR", "IT", "FR", "BE"]],
  ["balkan|dalmatien", ["HR", "SI"]],
];
const foreignPatterns = new Map<string, RegExp>();

/** Unknown countries fall back to Germany, where most trips start. */
const regionOf = (country?: string): Region | undefined => (country ? REGIONS[country.toUpperCase()] : REGIONS.DE);

/** All Google types that are local somewhere; used to search for regional food without knowing the country. */
export const REGIONAL_TYPES = [...new Set(Object.values(REGIONS).flatMap((r) => r.types))];

export function looksForeign(name: string, country?: string): boolean {
  const key = (country ?? "DE").toUpperCase();
  let re = foreignPatterns.get(key);
  if (!re) {
    re = new RegExp(FOREIGN_WORDS.filter(([, local]) => !local.includes(key)).map(([w]) => w).join("|"), "i");
    foreignPatterns.set(key, re);
  }
  return re.test(name);
}

/** Classic local place names ("Gasthof …", "Auberge …", "Trattoria …") without a foreign cuisine in the name. */
export const looksTraditional = (name: string, country?: string) =>
  !!regionOf(country)?.names.test(name) && !looksForeign(name, country);

export const isRegionalType = (type: string, country?: string) => !!regionOf(country)?.types.includes(type);

export const isRegionalTag = (tag: string, country?: string) =>
  GENERIC_OSM.includes(tag) || !!regionOf(country)?.osm.includes(tag);
