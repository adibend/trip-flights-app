import type { LegId, RecordedAlternative, Stopover } from "./types";

export interface LegSpec {
  from: string[] | "stopover";
  to: string[] | "stopover";
  dates: string[];
  pax: number;
}

/** Everything the user picks in the settings screen. */
export interface TripSettings {
  coupleOutDate: string; // couple flies Tel Aviv -> London
  meetFrom: string; // first day the groups may fly to the meeting city
  meetTo: string; // last day
  cljBy: string; // latest arrival in Cluj, YYYY-MM-DDTHH:MM
  returnDate: string; // everyone flies Cluj -> Tel Aviv
  couplePax: number;
  familyPax: number;
  meetDaysMin: number; // days in the meeting city before the shared flight
  meetDaysMax: number;
  stopovers: string[]; // English names of the enabled meeting cities
}

export const DEFAULT_SETTINGS: TripSettings = {
  coupleOutDate: "2027-07-29",
  meetFrom: "2027-08-01",
  meetTo: "2027-08-04",
  cljBy: "2027-08-05T10:00",
  returnDate: "2027-08-09",
  couplePax: 2,
  familyPax: 3,
  meetDaysMin: 1,
  meetDaysMax: 2,
  stopovers: ["Bucharest", "Milan", "Rome", "Budapest", "Vienna", "Athens", "Larnaca"],
};

export const LONDON = ["LTN", "LGW", "STN", "LHR"];

export const ALL_STOPOVERS: Stopover[] = [
  { he: "בוקרשט", en: "Bucharest", airports: ["OTP"] },
  { he: "מילאנו", en: "Milan", airports: ["MXP", "BGY"] },
  { he: "רומא", en: "Rome", airports: ["FCO", "CIA"] },
  { he: "בודפשט", en: "Budapest", airports: ["BUD"] },
  { he: "וינה", en: "Vienna", airports: ["VIE"] },
  { he: "אתונה", en: "Athens", airports: ["ATH"] },
  { he: "לרנקה", en: "Larnaca", airports: ["LCA"] },
];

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

/** Turns the chosen dates into the five legs that get searched. */
export function legsFor(s: TripSettings): Record<LegId, LegSpec> {
  const meet = dateRange(s.meetFrom, s.meetTo);
  const cljLast = s.cljBy.slice(0, 10);
  const cljDates = dateRange(addDays(s.meetFrom, s.meetDaysMin), cljLast).filter((d) => d <= cljLast);
  const all = s.couplePax + s.familyPax;
  return {
    coupleOut: { from: ["TLV"], to: LONDON, dates: [s.coupleOutDate], pax: s.couplePax },
    coupleToStop: { from: LONDON, to: "stopover", dates: meet, pax: s.couplePax },
    familyToStop: { from: ["TLV"], to: "stopover", dates: meet, pax: s.familyPax },
    stopToClj: { from: "stopover", to: ["CLJ"], dates: cljDates, pax: all },
    return: { from: ["CLJ"], to: ["TLV"], dates: [s.returnDate], pax: all },
  };
}

export const enabledStopovers = (s: TripSettings) => ALL_STOPOVERS.filter((x) => s.stopovers.includes(x.en));

/** Returns an error key when the dates don't make a possible trip, else null. */
export function validate(s: TripSettings): string | null {
  if (!s.coupleOutDate || !s.meetFrom || !s.meetTo || !s.cljBy || !s.returnDate) return "errMissing";
  if (s.meetTo < s.meetFrom) return "errMeetOrder";
  if (s.meetFrom <= s.coupleOutDate) return "errAfterLondon";
  if (s.cljBy.slice(0, 10) <= s.meetFrom) return "errCljOrder";
  if (s.returnDate <= s.cljBy.slice(0, 10)) return "errReturnOrder";
  if (s.couplePax < 1 || s.familyPax < 0) return "errPax";
  if (!s.stopovers.length) return "errNoCity";
  return null;
}

/** Totals found by the price watcher on 13.12.2026 (whole trip, 5 travellers, separate tickets). */
export const RECORDED: RecordedAlternative[] = [
  {
    he: "בוקרשט + TAROM", en: "Bucharest + TAROM", totalUsd: 2059, date: "2026-12-13",
    noteHe: "TAROM בוקרשט-קלוז' ב-04.08 ב-07:10", noteEn: "TAROM OTP-CLJ 04.08 07:10",
  },
  { he: "בוקרשט", en: "Bucharest", totalUsd: 2243, date: "2026-12-13" },
  { he: "מילאנו", en: "Milan", totalUsd: 2306, date: "2026-12-13" },
  { he: "רומא", en: "Rome", totalUsd: 2394, date: "2026-12-13" },
];
