export type LegId = "coupleOut" | "coupleToStop" | "familyToStop" | "stopToClj" | "return";
export const LEG_ORDER: LegId[] = ["coupleOut", "coupleToStop", "familyToStop", "stopToClj", "return"];

export interface Offer {
  source: "google" | "wizz";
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
