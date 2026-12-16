import { airport } from "./airports";
import type { RecordedAlternative } from "./types";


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

export const placeName = (code: string, lang: "he" | "en") => airport(code)?.city[lang] ?? code.toUpperCase();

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

