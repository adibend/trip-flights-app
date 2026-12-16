export type LegId = "coupleOut" | "coupleToStop" | "familyToStop" | "stopToClj" | "return";
export const LEG_ORDER: LegId[] = ["coupleOut", "coupleToStop", "familyToStop", "stopToClj", "return"];

export type Source = "google" | "wizz" | "ryanair";

/** The price as the source quoted it, with the rate used to turn it into USD. */
export interface Quote {
  currency: string;
  amount: number; // total for all passengers, in `currency`
  usdRate: number; // 1 unit of `currency` in USD
  rateDate: string; // date of that rate (ECB reference date, or the search date for USD)
}

export interface Offer {
  source: Source;
  from: string;
  to: string;
  depDate: string; // YYYY-MM-DD
  depTime?: string; // HH:MM
  arrDate?: string;
  arrTime?: string;
  totalUsd: number; // all passengers of this leg
  pax: number;
  airlines: string[];
  stops: number;
  bookUrl: string;
  quote?: Quote;
  fetchedAt?: string; // ISO time of the search
  flightNo?: string;
  alsoAt?: { source: Source; totalUsd: number; bookUrl: string }[]; // same flight found on other sources
  unverified?: boolean; // price jumped >5% and a second check did not confirm it
}

export interface Stopover {
  he: string;
  en: string;
  airports: string[];
}

export interface Itinerary {
  stopover: Stopover;
  total: number;
  score: number;
  complete: boolean;
  legs: Record<LegId, Offer | null>;
}

/** Totals recorded before the app existed (no per-leg breakdown). */
export interface RecordedAlternative {
  he: string;
  en: string;
  totalUsd: number;
  date: string;
  noteHe?: string;
  noteEn?: string;
}
