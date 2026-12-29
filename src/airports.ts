// Airports offered in the place pickers. [code, city (en), city (he), airport, country]
// Anything not listed can still be typed as a 3-letter IATA code.
const RAW: [string, string, string, string, string][] = [
  ["TLV", "Tel Aviv", "תל אביב", "Ben Gurion", "Israel"],
  ["ETM", "Eilat", "אילת", "Ramon", "Israel"],
  ["HFA", "Haifa", "חיפה", "Haifa", "Israel"],
  ["LTN", "London", "לונדון", "Luton", "UK"],
  ["LGW", "London", "לונדון", "Gatwick", "UK"],
  ["STN", "London", "לונדון", "Stansted", "UK"],
  ["LHR", "London", "לונדון", "Heathrow", "UK"],
  ["LCY", "London", "לונדון", "City", "UK"],
  ["MAN", "Manchester", "מנצ'סטר", "Manchester", "UK"],
  ["EDI", "Edinburgh", "אדינבורו", "Edinburgh", "UK"],
  ["DUB", "Dublin", "דבלין", "Dublin", "Ireland"],
  ["CDG", "Paris", "פריז", "Charles de Gaulle", "France"],
  ["ORY", "Paris", "פריז", "Orly", "France"],
  ["BVA", "Paris", "פריז", "Beauvais", "France"],
  ["NCE", "Nice", "ניס", "Côte d'Azur", "France"],
  ["MRS", "Marseille", "מרסיי", "Provence", "France"],
  ["LYS", "Lyon", "ליון", "Saint-Exupéry", "France"],
  ["AMS", "Amsterdam", "אמסטרדם", "Schiphol", "Netherlands"],
  ["EIN", "Eindhoven", "איינדהובן", "Eindhoven", "Netherlands"],
  ["BRU", "Brussels", "בריסל", "Brussels", "Belgium"],
  ["CRL", "Brussels", "בריסל", "Charleroi", "Belgium"],
  ["BER", "Berlin", "ברלין", "Brandenburg", "Germany"],
  ["MUC", "Munich", "מינכן", "Munich", "Germany"],
  ["FRA", "Frankfurt", "פרנקפורט", "Frankfurt", "Germany"],
  ["DUS", "Düsseldorf", "דיסלדורף", "Düsseldorf", "Germany"],
  ["HAM", "Hamburg", "המבורג", "Hamburg", "Germany"],
  ["CGN", "Cologne", "קלן", "Cologne Bonn", "Germany"],
  ["DTM", "Dortmund", "דורטמונד", "Dortmund", "Germany"],
  ["STR", "Stuttgart", "שטוטגרט", "Stuttgart", "Germany"],
  ["FKB", "Karlsruhe", "קרלסרוהה", "Karlsruhe/Baden-Baden", "Germany"],
  ["NUE", "Nuremberg", "נירנברג", "Nuremberg", "Germany"],
  ["FMM", "Memmingen", "ממינגן", "Memmingen", "Germany"],
  ["FDH", "Friedrichshafen", "פרידריכסהפן", "Lake Constance", "Germany"],
  ["SXB", "Strasbourg", "שטרסבורג", "Strasbourg", "France"],
  ["LUX", "Luxembourg", "לוקסמבורג", "Findel", "Luxembourg"],
  ["INN", "Innsbruck", "אינסברוק", "Innsbruck", "Austria"],
  ["VRN", "Verona", "ורונה", "Villafranca", "Italy"],
  ["BZO", "Bolzano", "בולצאנו", "Bolzano", "Italy"],
  ["TRN", "Turin", "טורינו", "Caselle", "Italy"],
  ["GOA", "Genoa", "גנואה", "Cristoforo Colombo", "Italy"],
  ["PMO", "Palermo", "פלרמו", "Falcone-Borsellino", "Italy"],
  ["FAO", "Faro", "פארו", "Faro", "Portugal"],
  ["VIE", "Vienna", "וינה", "Schwechat", "Austria"],
  ["SZG", "Salzburg", "זלצבורג", "Salzburg", "Austria"],
  ["ZRH", "Zurich", "ציריך", "Zurich", "Switzerland"],
  ["GVA", "Geneva", "ז'נבה", "Geneva", "Switzerland"],
  ["BSL", "Basel", "באזל", "EuroAirport", "Switzerland"],
  ["FCO", "Rome", "רומא", "Fiumicino", "Italy"],
  ["CIA", "Rome", "רומא", "Ciampino", "Italy"],
  ["MXP", "Milan", "מילאנו", "Malpensa", "Italy"],
  ["BGY", "Milan", "מילאנו", "Bergamo", "Italy"],
  ["LIN", "Milan", "מילאנו", "Linate", "Italy"],
  ["VCE", "Venice", "ונציה", "Marco Polo", "Italy"],
  ["TSF", "Venice", "ונציה", "Treviso", "Italy"],
  ["NAP", "Naples", "נאפולי", "Naples", "Italy"],
  ["BLQ", "Bologna", "בולוניה", "Bologna", "Italy"],
  ["FLR", "Florence", "פירנצה", "Florence", "Italy"],
  ["PSA", "Pisa", "פיזה", "Pisa", "Italy"],
  ["CTA", "Catania", "קטניה", "Catania", "Italy"],
  ["BRI", "Bari", "בארי", "Bari", "Italy"],
  ["BCN", "Barcelona", "ברצלונה", "El Prat", "Spain"],
  ["MAD", "Madrid", "מדריד", "Barajas", "Spain"],
  ["AGP", "Malaga", "מלגה", "Malaga", "Spain"],
  ["PMI", "Palma", "פלמה דה מיורקה", "Palma de Mallorca", "Spain"],
  ["VLC", "Valencia", "ולנסיה", "Valencia", "Spain"],
  ["LIS", "Lisbon", "ליסבון", "Humberto Delgado", "Portugal"],
  ["OPO", "Porto", "פורטו", "Porto", "Portugal"],
  ["ATH", "Athens", "אתונה", "Athens", "Greece"],
  ["SKG", "Thessaloniki", "סלוניקי", "Thessaloniki", "Greece"],
  ["HER", "Heraklion", "הרקליון (כרתים)", "Heraklion", "Greece"],
  ["CHQ", "Chania", "חאניה (כרתים)", "Chania", "Greece"],
  ["RHO", "Rhodes", "רודוס", "Rhodes", "Greece"],
  ["JTR", "Santorini", "סנטוריני", "Santorini", "Greece"],
  ["CFU", "Corfu", "קורפו", "Corfu", "Greece"],
  ["LCA", "Larnaca", "לרנקה", "Larnaca", "Cyprus"],
  ["PFO", "Paphos", "פאפוס", "Paphos", "Cyprus"],
  ["WAW", "Warsaw", "ורשה", "Chopin", "Poland"],
  ["WMI", "Warsaw", "ורשה", "Modlin", "Poland"],
  ["KRK", "Krakow", "קרקוב", "Balice", "Poland"],
  ["GDN", "Gdansk", "גדנסק", "Gdansk", "Poland"],
  ["WRO", "Wroclaw", "ורוצלב", "Wroclaw", "Poland"],
  ["KTW", "Katowice", "קטוביץ", "Katowice", "Poland"],
  ["POZ", "Poznan", "פוזנן", "Poznan", "Poland"],
  ["PRG", "Prague", "פראג", "Václav Havel", "Czechia"],
  ["BUD", "Budapest", "בודפשט", "Liszt Ferenc", "Hungary"],
  ["BTS", "Bratislava", "ברטיסלבה", "Bratislava", "Slovakia"],
  ["OTP", "Bucharest", "בוקרשט", "Henri Coandă", "Romania"],
  ["CLJ", "Cluj", "קלוז'", "Cluj-Napoca", "Romania"],
  ["IAS", "Iasi", "יאשי", "Iasi", "Romania"],
  ["TSR", "Timisoara", "טימישוארה", "Timisoara", "Romania"],
  ["SBZ", "Sibiu", "סיביו", "Sibiu", "Romania"],
  ["SOF", "Sofia", "סופיה", "Sofia", "Bulgaria"],
  ["VAR", "Varna", "ורנה", "Varna", "Bulgaria"],
  ["BOJ", "Burgas", "בורגס", "Burgas", "Bulgaria"],
  ["BEG", "Belgrade", "בלגרד", "Nikola Tesla", "Serbia"],
  ["ZAG", "Zagreb", "זאגרב", "Zagreb", "Croatia"],
  ["SPU", "Split", "ספליט", "Split", "Croatia"],
  ["DBV", "Dubrovnik", "דוברובניק", "Dubrovnik", "Croatia"],
  ["LJU", "Ljubljana", "ליובליאנה", "Ljubljana", "Slovenia"],
  ["TIA", "Tirana", "טירנה", "Tirana", "Albania"],
  ["TGD", "Podgorica", "פודגוריצה", "Podgorica", "Montenegro"],
  ["TIV", "Tivat", "טיבאט", "Tivat", "Montenegro"],
  ["SKP", "Skopje", "סקופיה", "Skopje", "North Macedonia"],
  ["SJJ", "Sarajevo", "סרייבו", "Sarajevo", "Bosnia"],
  ["KIV", "Chisinau", "קישינב", "Chisinau", "Moldova"],
  ["TBS", "Tbilisi", "טביליסי", "Tbilisi", "Georgia"],
  ["BUS", "Batumi", "בטומי", "Batumi", "Georgia"],
  ["EVN", "Yerevan", "ירוואן", "Zvartnots", "Armenia"],
  ["GYD", "Baku", "באקו", "Heydar Aliyev", "Azerbaijan"],
  ["IST", "Istanbul", "איסטנבול", "Istanbul", "Turkey"],
  ["SAW", "Istanbul", "איסטנבול", "Sabiha Gökçen", "Turkey"],
  ["AYT", "Antalya", "אנטליה", "Antalya", "Turkey"],
  ["CPH", "Copenhagen", "קופנהגן", "Kastrup", "Denmark"],
  ["ARN", "Stockholm", "שטוקהולם", "Arlanda", "Sweden"],
  ["OSL", "Oslo", "אוסלו", "Gardermoen", "Norway"],
  ["HEL", "Helsinki", "הלסינקי", "Helsinki", "Finland"],
  ["RIX", "Riga", "ריגה", "Riga", "Latvia"],
  ["VNO", "Vilnius", "וילנה", "Vilnius", "Lithuania"],
  ["TLL", "Tallinn", "טאלין", "Tallinn", "Estonia"],
  ["KEF", "Reykjavik", "רייקיאוויק", "Keflavik", "Iceland"],
  ["MLA", "Malta", "מלטה", "Malta", "Malta"],
  ["AMM", "Amman", "עמאן", "Queen Alia", "Jordan"],
  ["DXB", "Dubai", "דובאי", "Dubai", "UAE"],
  ["AUH", "Abu Dhabi", "אבו דאבי", "Zayed", "UAE"],
  ["RAK", "Marrakech", "מרקש", "Menara", "Morocco"],
  ["CMN", "Casablanca", "קזבלנקה", "Mohammed V", "Morocco"],
  ["JFK", "New York", "ניו יורק", "JFK", "USA"],
  ["EWR", "New York", "ניו יורק", "Newark", "USA"],
  ["MIA", "Miami", "מיאמי", "Miami", "USA"],
  ["LAX", "Los Angeles", "לוס אנג'לס", "LAX", "USA"],
  ["BKK", "Bangkok", "בנגקוק", "Suvarnabhumi", "Thailand"],
  ["HKT", "Phuket", "פוקט", "Phuket", "Thailand"],
  ["BOM", "Mumbai", "מומבאי", "Mumbai", "India"],
  ["DEL", "Delhi", "דלהי", "Indira Gandhi", "India"],
  ["GOI", "Goa", "גואה", "Goa", "India"],
];

export interface Airport {
  code: string;
  city: { en: string; he: string };
  name: string;
  country: string;
}

export const AIRPORTS: Airport[] = RAW.map(([code, en, he, name, country]) => ({ code, city: { en, he }, name, country }));
const BY_CODE = new Map(AIRPORTS.map((a) => [a.code, a]));

export const airport = (code: string) => BY_CODE.get(code.toUpperCase());

/** Text shown in the picker for one airport, e.g. "Warsaw · Chopin (WAW)". */
export const airportLabel = (a: Airport, lang: "he" | "en") => `${a.city[lang]} · ${a.name} (${a.code})`;

/** City-level entries: typing "Warsaw" picks all its airports. */
export function cityEntries(lang: "he" | "en"): { label: string; codes: string[] }[] {
  const byCity = new Map<string, string[]>();
  for (const a of AIRPORTS) {
    const k = a.city.en;
    byCity.set(k, [...(byCity.get(k) ?? []), a.code]);
  }
  return [...byCity]
    .filter(([, c]) => c.length > 1)
    .map(([, c]) => ({ label: `${airport(c[0])!.city[lang]} · ${lang === "he" ? "כל השדות" : "all airports"} (${c.join(",")})`, codes: c }));
}

/**
 * Regions people ask for by name ("Black Forest", "טוסקנה"): each stands for the airports that
 * serve it, so a search covers all of them instead of guessing one.
 */
export const REGIONS: { en: string; he: string; names: string[]; codes: string[] }[] = [
  { en: "Black Forest", he: "היער השחור", names: ["black forest", "schwarzwald", "יער שחור", "היער השחור", "שוורצוולד"], codes: ["BSL", "ZRH", "STR", "SXB", "FKB"] },
  { en: "Tuscany", he: "טוסקנה", names: ["tuscany", "toscana", "טוסקנה"], codes: ["FLR", "PSA", "BLQ"] },
  { en: "Dolomites", he: "הדולומיטים", names: ["dolomites", "dolomiti", "דולומיטים", "הדולומיטים"], codes: ["VCE", "TSF", "VRN", "INN", "BZO"] },
  { en: "Lake Garda", he: "אגם גארדה", names: ["lake garda", "garda", "אגם גארדה", "גארדה"], codes: ["VRN", "BGY", "VCE"] },
  { en: "Lake Como", he: "אגם קומו", names: ["lake como", "como", "אגם קומו"], codes: ["MXP", "BGY", "LIN"] },
  { en: "Alsace", he: "אלזס", names: ["alsace", "אלזס"], codes: ["SXB", "BSL", "FKB"] },
  { en: "Swiss Alps", he: "האלפים השוויצריים", names: ["swiss alps", "switzerland", "שוויץ", "האלפים השוויצריים", "האלפים השוויצרים"], codes: ["ZRH", "GVA", "BSL"] },
  { en: "Tyrol", he: "טירול", names: ["tyrol", "tirol", "austrian alps", "טירול", "האלפים האוסטריים"], codes: ["INN", "SZG", "MUC", "FMM"] },
  { en: "Bavaria", he: "בוואריה", names: ["bavaria", "bayern", "בוואריה"], codes: ["MUC", "NUE", "FMM"] },
  { en: "Provence", he: "פרובנס", names: ["provence", "פרובנס"], codes: ["MRS", "NCE"] },
  { en: "Amalfi Coast", he: "חוף אמאלפי", names: ["amalfi", "amalfi coast", "אמאלפי", "חוף אמאלפי"], codes: ["NAP"] },
  { en: "Sicily", he: "סיציליה", names: ["sicily", "sicilia", "סיציליה"], codes: ["CTA", "PMO"] },
  { en: "Crete", he: "כרתים", names: ["crete", "כרתים"], codes: ["HER", "CHQ"] },
  { en: "Transylvania", he: "טרנסילבניה", names: ["transylvania", "טרנסילבניה"], codes: ["CLJ", "SBZ", "OTP"] },
  { en: "Algarve", he: "אלגרבה", names: ["algarve", "אלגרבה"], codes: ["FAO"] },
];

/** The region a typed name stands for, if any. */
export function regionOf(text: string) {
  const t = text.trim().toLowerCase();
  return t ? REGIONS.find((r) => r.names.includes(t) || r.en.toLowerCase() === t || r.he === text.trim()) : undefined;
}

/** Region entries for the place pickers: "Black Forest · region (BSL,ZRH,STR,SXB,FKB)". */
export const regionEntries = (lang: "he" | "en") =>
  REGIONS.map((r) => ({ label: `${r[lang]} · ${lang === "he" ? "אזור" : "region"} (${r.codes.join(",")})`, codes: r.codes }));

/** Country names in Hebrew (the airport list has them in English). */
const COUNTRY_HE: Record<string, string> = {
  Israel: "ישראל", UK: "בריטניה", Ireland: "אירלנד", France: "צרפת", Netherlands: "הולנד", Belgium: "בלגיה", Germany: "גרמניה",
  Luxembourg: "לוקסמבורג", Austria: "אוסטריה", Italy: "איטליה", Portugal: "פורטוגל", Switzerland: "שווייץ", Spain: "ספרד", Greece: "יוון",
  Cyprus: "קפריסין", Poland: "פולין", Czechia: "צ'כיה", Hungary: "הונגריה", Slovakia: "סלובקיה", Romania: "רומניה", Bulgaria: "בולגריה",
  Serbia: "סרביה", Croatia: "קרואטיה", Slovenia: "סלובניה", Albania: "אלבניה", Montenegro: "מונטנגרו", "North Macedonia": "מקדוניה הצפונית",
  Bosnia: "בוסניה", Moldova: "מולדובה", Georgia: "גאורגיה", Armenia: "ארמניה", Azerbaijan: "אזרבייג'ן", Turkey: "טורקיה", Denmark: "דנמרק",
  Sweden: "שוודיה", Norway: "נורווגיה", Finland: "פינלנד", Latvia: "לטביה", Lithuania: "ליטא", Estonia: "אסטוניה", Iceland: "איסלנד",
  Malta: "מלטה", Jordan: "ירדן", UAE: "איחוד האמירויות", Morocco: "מרוקו", USA: "ארצות הברית", Thailand: "תאילנד", India: "הודו",
};
/** Other names people type for a country. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  UK: ["united kingdom", "england", "great britain", "britain", "אנגליה"], USA: ["united states", "america", "us", "ארה\"ב", "אמריקה"],
  UAE: ["united arab emirates", "emirates", "dubai", "אמירויות", "דובאי"], Czechia: ["czech republic", "צכיה"], Turkey: ["türkiye", "turkiye", "תורכיה"],
  Netherlands: ["holland"], Georgia: ["גרוזיה"], Switzerland: ["שוויץ"],
};
/** A country stands for its main airports (the first ones listed), at most this many, so a search stays quick. */
const COUNTRY_MAX = 6;
/** The busiest airports first, where the list order isn't that. */
const COUNTRY_MAIN: Record<string, string[]> = {
  Italy: ["FCO", "MXP", "BGY", "VCE", "NAP", "BLQ"],
  Germany: ["FRA", "MUC", "BER", "DUS", "HAM", "CGN"],
};

/** The country a typed name stands for, with its main airports. */
export function countryOf(text: string): { en: string; he: string; codes: string[] } | undefined {
  const typed = text.trim(), low = typed.toLowerCase();
  if (!typed) return undefined;
  const en = Object.keys(COUNTRY_HE).find((c) => c.toLowerCase() === low || COUNTRY_HE[c] === typed || (COUNTRY_ALIASES[c] ?? []).includes(low));
  if (!en) return undefined;
  const codes = (COUNTRY_MAIN[en] ?? AIRPORTS.filter((a) => a.country === en).map((a) => a.code)).slice(0, COUNTRY_MAX);
  return codes.length ? { en, he: COUNTRY_HE[en], codes } : undefined;
}

/** Country entries for the place pickers: "Italy · country (FCO,CIA,MXP,…)". */
export const countryEntries = (lang: "he" | "en") =>
  Object.keys(COUNTRY_HE).flatMap((en) => {
    const c = countryOf(en);
    return c ? [{ label: `${lang === "he" ? c.he : c.en} · ${lang === "he" ? "מדינה" : "country"} (${c.codes.join(",")})`, codes: c.codes }] : [];
  });

/** The country or region exactly these airports stand for, by name ("Italy", "טוסקנה"), if any. */
export function groupName(codes: string[], lang: "he" | "en"): string | undefined {
  const same = (cs: string[]) => cs.length === codes.length && cs.every((c) => codes.includes(c));
  const country = Object.keys(COUNTRY_HE).map((en) => countryOf(en)).find((c) => c && same(c.codes));
  if (country) return lang === "he" ? country.he : country.en;
  const region = REGIONS.find((r) => same(r.codes));
  return region ? region[lang] : undefined;
}

/**
 * What to offer under the search box as the user types: countries, regions, cities and airports
 * whose name starts with what was typed (or has a word that does), best matches first.
 */
export function suggestPlaces(text: string, lang: "he" | "en", max = 6): { label: string; codes: string[] }[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const all = [
    ...countryEntries("en").map((e, i) => ({ ...e, names: [Object.keys(COUNTRY_HE)[i], COUNTRY_HE[Object.keys(COUNTRY_HE)[i]], ...(COUNTRY_ALIASES[Object.keys(COUNTRY_HE)[i]] ?? [])], label: countryEntries(lang)[i].label })),
    ...REGIONS.map((r, i) => ({ label: regionEntries(lang)[i].label, codes: r.codes, names: [r.en, r.he, ...r.names] })),
    ...cityEntries(lang).map((c) => ({ ...c, names: [airport(c.codes[0])!.city.en, airport(c.codes[0])!.city.he] })),
    ...AIRPORTS.map((a) => ({ label: airportLabel(a, lang), codes: [a.code], names: [a.city.en, a.city.he, a.code, a.name] })),
  ];
  const score = (names: string[]) => {
    let best = 0;
    for (const n of names.map((x) => x.toLowerCase())) {
      if (n === q) best = Math.max(best, 3);
      else if (n.startsWith(q)) best = Math.max(best, 2);
      else if (n.split(/[\s\-·]+/).some((w) => w.startsWith(q))) best = Math.max(best, 1);
    }
    return best;
  };
  const seen = new Set<string>();
  return all
    .map((e, i) => ({ e, s: score(e.names), i }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .filter((x) => !seen.has(x.e.codes.join()) && (seen.add(x.e.codes.join()), true))
    .slice(0, max)
    .map((x) => ({ label: x.e.label, codes: x.e.codes }));
}

/**
 * Turns whatever the user typed or picked into airport codes:
 * "WAW", "Warsaw", "ורשה", "Warsaw · WAW (Chopin)", "Warsaw · all airports (WAW,WMI)", "waw, wmi".
 */
export function parsePlaces(text: string): string[] {
  const out: string[] = [];
  // Picked entries carry their codes in parentheses.
  const rest = text.replace(/\(([A-Za-z]{3}(?:\s*,\s*[A-Za-z]{3})*)\)/g, (_, g: string) => {
    out.push(...g.split(/\s*,\s*/).map((c) => c.toUpperCase()));
    return " ";
  });
  for (const raw of rest.split(/[,;\n]+/)) {
    const part = raw.trim();
    if (!part || part.includes("·")) continue; // leftover label text of a picked entry
    if (/^[A-Za-z]{3}$/.test(part)) {
      out.push(part.toUpperCase());
      continue;
    }
    const region = regionOf(part);
    if (region) {
      out.push(...region.codes);
      continue;
    }
    const country = countryOf(part);
    if (country) {
      out.push(...country.codes);
      continue;
    }
    const lower = part.toLowerCase();
    out.push(...AIRPORTS.filter((a) => a.city.en.toLowerCase() === lower || a.city.he === part).map((a) => a.code));
  }
  return [...new Set(out)];
}

/** Short display for a list of codes: "Warsaw (WAW, WMI)". */
export function placesLabel(codes: string[], lang: "he" | "en"): string {
  if (!codes.length) return "";
  const cities = [...new Set(codes.map((c) => airport(c)?.city[lang] ?? c))];
  return cities.length === 1 ? `${cities[0]}` : cities.join(" / ");
}
