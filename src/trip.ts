import type { LegId, RecordedAlternative, Stopover } from "./types";

export interface LegSpec {
  from: string[] | "stopover";
  to: string[] | "stopover";
  dates: string[];
  pax: number;
}

/**
 * Everything the user picks in the settings screen. The trip shape is fixed
 * (group A flies home -> hub first, group B flies home -> meeting city, both
 * meet and fly together to the destination, then everyone flies home), but
 * every place, date and head-count is the user's choice.
 */
export interface TripSettings {
  tripName: string;
  home: string; // IATA, e.g. TLV
  hub: string; // comma-separated IATA airports of the first city, e.g. "LTN,LGW,STN,LHR"
  dest: string; // IATA, e.g. CLJ
  hubOutDate: string; // group A flies home -> hub
  meetFrom: string; // first day the groups may fly to the meeting city
  meetTo: string; // last day
  destBy: string; // latest arrival at the destination, YYYY-MM-DDTHH:MM
  returnDate: string; // everyone flies destination -> home
  hubPax: number; // group A (via hub)
  homePax: number; // group B (straight from home)
  meetDaysMin: number;
  meetDaysMax: number;
  stopovers: string[]; // ids of the enabled meeting cities
  extraStopovers: string; // more meeting airports typed by the user, comma-separated IATA
  hubEventName: string; // optional marker in the hub city (e.g. a concert)
  hubEventDate: string;
  destEventName: string; // optional label for the stay at the destination (e.g. a festival)
}

export const DEFAULT_SETTINGS: TripSettings = {
  tripName: "London & UNTOLD",
  home: "TLV",
  hub: "LTN,LGW,STN,LHR",
  dest: "CLJ",
  hubOutDate: "2027-07-29",
  meetFrom: "2027-08-01",
  meetTo: "2027-08-04",
  destBy: "2027-08-05T10:00",
  returnDate: "2027-08-09",
  hubPax: 2,
  homePax: 3,
  meetDaysMin: 1,
  meetDaysMax: 2,
  stopovers: ["OTP", "MXP", "FCO", "BUD", "VIE", "ATH", "LCA"],
  extraStopovers: "",
  hubEventName: "J.Lo",
  hubEventDate: "2027-07-31",
  destEventName: "UNTOLD",
};

/** Bilingual names for common airports and city codes; anything else shows its code. */
const PLACES: Record<string, { he: string; en: string }> = {
  TLV: { he: "תל אביב", en: "Tel Aviv" },
  ETM: { he: "אילת", en: "Eilat" },
  LON: { he: "לונדון", en: "London" }, LTN: { he: "לונדון", en: "London" }, LGW: { he: "לונדון", en: "London" },
  STN: { he: "לונדון", en: "London" }, LHR: { he: "לונדון", en: "London" }, LCY: { he: "לונדון", en: "London" },
  CLJ: { he: "קלוז'", en: "Cluj" },
  OTP: { he: "בוקרשט", en: "Bucharest" },
  MXP: { he: "מילאנו", en: "Milan" }, BGY: { he: "מילאנו", en: "Milan" }, LIN: { he: "מילאנו", en: "Milan" },
  FCO: { he: "רומא", en: "Rome" }, CIA: { he: "רומא", en: "Rome" },
  BUD: { he: "בודפשט", en: "Budapest" },
  VIE: { he: "וינה", en: "Vienna" },
  ATH: { he: "אתונה", en: "Athens" },
  LCA: { he: "לרנקה", en: "Larnaca" }, PFO: { he: "פאפוס", en: "Paphos" },
  PRG: { he: "פראג", en: "Prague" }, WAW: { he: "ורשה", en: "Warsaw" }, KRK: { he: "קרקוב", en: "Krakow" },
  BER: { he: "ברלין", en: "Berlin" }, MUC: { he: "מינכן", en: "Munich" }, FRA: { he: "פרנקפורט", en: "Frankfurt" },
  CDG: { he: "פריז", en: "Paris" }, ORY: { he: "פריז", en: "Paris" }, BVA: { he: "פריז", en: "Paris" },
  AMS: { he: "אמסטרדם", en: "Amsterdam" }, BCN: { he: "ברצלונה", en: "Barcelona" }, MAD: { he: "מדריד", en: "Madrid" },
  SOF: { he: "סופיה", en: "Sofia" }, BEG: { he: "בלגרד", en: "Belgrade" }, IST: { he: "איסטנבול", en: "Istanbul" },
  SAW: { he: "איסטנבול", en: "Istanbul" }, SKG: { he: "סלוניקי", en: "Thessaloniki" }, TIA: { he: "טירנה", en: "Tirana" },
  NYC: { he: "ניו יורק", en: "New York" }, JFK: { he: "ניו יורק", en: "New York" }, EWR: { he: "ניו יורק", en: "New York" },
};

export const placeName = (code: string, lang: "he" | "en") => PLACES[code.toUpperCase()]?.[lang] ?? code.toUpperCase();

/** Meeting-city candidates offered as checkboxes (grouped airports per city). */
export const BUILTIN_STOPOVERS: Stopover[] = [
  { he: "בוקרשט", en: "Bucharest", airports: ["OTP"] },
  { he: "מילאנו", en: "Milan", airports: ["MXP", "BGY"] },
  { he: "רומא", en: "Rome", airports: ["FCO", "CIA"] },
  { he: "בודפשט", en: "Budapest", airports: ["BUD"] },
  { he: "וינה", en: "Vienna", airports: ["VIE"] },
  { he: "אתונה", en: "Athens", airports: ["ATH"] },
  { he: "לרנקה", en: "Larnaca", airports: ["LCA"] },
];
export const stopoverId = (s: Stopover) => s.airports[0];

export const codes = (list: string) =>
  list.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c));

export function enabledStopovers(s: TripSettings): Stopover[] {
  const built = BUILTIN_STOPOVERS.filter((x) => s.stopovers.includes(stopoverId(x)));
  const taken = new Set(built.flatMap((b) => b.airports));
  const extra = codes(s.extraStopovers)
    .filter((c) => !taken.has(c))
    .map((c) => ({ he: placeName(c, "he"), en: placeName(c, "en"), airports: [c] }));
  return [...built, ...extra];
}

export const TRIP = { baselineUsd: 2059, stopPenaltyUsd: 40, maxRangeDays: 10 };

export function dateRange(from: string, to: string, max = TRIP.maxRangeDays): string[] {
  const out: string[] = [];
  let d = Date.parse(from + "T00:00:00Z");
  const end = Date.parse(to + "T00:00:00Z");
  while (d <= end && out.length < max) {
    out.push(new Date(d).toISOString().slice(0, 10));
    d += 86_400_000;
  }
  return out;
}

export const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

/** Turns the chosen places and dates into the five legs that get searched. */
export function legsFor(s: TripSettings): Record<LegId, LegSpec> {
  const hub = codes(s.hub);
  const home = s.home.toUpperCase();
  const dest = s.dest.toUpperCase();
  const meet = dateRange(s.meetFrom, s.meetTo);
  const destLast = s.destBy.slice(0, 10);
  const destDates = dateRange(addDays(s.meetFrom, s.meetDaysMin), destLast).filter((d) => d <= destLast);
  const all = s.hubPax + s.homePax;
  return {
    coupleOut: { from: [home], to: hub, dates: [s.hubOutDate], pax: s.hubPax },
    coupleToStop: { from: hub, to: "stopover", dates: meet, pax: s.hubPax },
    familyToStop: { from: [home], to: "stopover", dates: meet, pax: s.homePax },
    stopToClj: { from: "stopover", to: [dest], dates: destDates, pax: all },
    return: { from: [dest], to: [home], dates: [s.returnDate], pax: all },
  };
}

/** Returns an i18n error key when the trip isn't possible, else null. */
export function validate(s: TripSettings): string | null {
  if (!/^[A-Za-z]{3}$/.test(s.home) || !/^[A-Za-z]{3}$/.test(s.dest) || !codes(s.hub).length) return "errPlaces";
  if (!s.hubOutDate || !s.meetFrom || !s.meetTo || !s.destBy || !s.returnDate) return "errMissing";
  if (s.meetTo < s.meetFrom) return "errMeetOrder";
  if (s.meetFrom <= s.hubOutDate) return "errAfterLondon";
  if (s.destBy.slice(0, 10) <= s.meetFrom) return "errCljOrder";
  if (s.returnDate <= s.destBy.slice(0, 10)) return "errReturnOrder";
  if (s.hubPax < 1 || s.homePax < 0) return "errPax";
  if (!enabledStopovers(s).length) return "errNoCity";
  return null;
}

/** Totals found by the price watcher on 13.12.2026 for the default trip (5 travellers, separate tickets). */
export const RECORDED: RecordedAlternative[] = [
  {
    he: "בוקרשט + TAROM", en: "Bucharest + TAROM", totalUsd: 2059, date: "2026-12-13",
    noteHe: "TAROM בוקרשט-קלוז' ב-04.08 ב-07:10", noteEn: "TAROM OTP-CLJ 04.08 07:10",
  },
  { he: "בוקרשט", en: "Bucharest", totalUsd: 2243, date: "2026-12-13" },
  { he: "מילאנו", en: "Milan", totalUsd: 2306, date: "2026-12-13" },
  { he: "רומא", en: "Rome", totalUsd: 2394, date: "2026-12-13" },
];

/** The recorded totals only describe the default trip. */
export function recordedFor(s: TripSettings): RecordedAlternative[] {
  const keys: (keyof TripSettings)[] = ["home", "hub", "dest", "hubOutDate", "returnDate", "hubPax", "homePax"];
  return keys.every((k) => String(s[k]) === String(DEFAULT_SETTINGS[k])) ? RECORDED : [];
}
