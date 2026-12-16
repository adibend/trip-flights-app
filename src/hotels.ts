// Hotels per stop. The app can't check hotel sites by itself (they block automated requests),
// so you type in what each site shows; a hotel only counts as available once two sites agree.
import { placeName } from "./trip";

export const HOTEL_SITES = ["Booking", "Expedia", "Hotels.com", "Kayak", "Google Hotels", "Hotel site", "Trip.com"] as const;
export type HotelSite = (typeof HOTEL_SITES)[number];

export interface SitePrice {
  site: HotelSite;
  breakfastUsd: number | null; // total for the stay, breakfast included
  roomOnlyUsd: number | null;
  available: boolean;
  checkedAt: string;
}
export interface Hotel {
  id: string;
  name: string;
  score: number | null; // review score, e.g. 8.6
  prices: SitePrice[];
  chosen: boolean;
}
export interface Stop {
  key: string; // e.g. "dest", "hub", "via-<group>"
  code: string; // airport/city code
  checkin: string;
  checkout: string;
  adults: number;
  childAges: number[];
  rooms: number;
}

export type Verdict = "verified" | "single" | "ghost" | "unavailable";

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const priceOf = (p: SitePrice) => p.breakfastUsd ?? p.roomOnlyUsd;

/**
 * verified: at least two sites other than Trip.com show it available at prices within 10%;
 * ghost: one site is far cheaper (<75% of the others) or it only shows up on one site while others say no;
 * single: only one usable source so far (Trip.com never counts on its own).
 */
export function verdict(h: Hotel): Verdict {
  const avail = h.prices.filter((p) => p.available && priceOf(p) != null);
  const trusted = avail.filter((p) => p.site !== "Trip.com");
  if (!avail.length) return "unavailable";
  const prices = avail.map((p) => priceOf(p)!);
  if (avail.length >= 2) {
    const lo = Math.min(...prices);
    const others = prices.filter((x) => x !== lo);
    if (others.length && lo < 0.75 * median(others)) return "ghost";
  }
  if (avail.length === 1 && h.prices.some((p) => !p.available)) return "ghost";
  if (trusted.length >= 2) {
    const tp = trusted.map((p) => priceOf(p)!);
    const lo = Math.min(...tp), hi = Math.max(...tp);
    if ((hi - lo) / lo <= 0.1) return "verified";
  }
  return "single";
}

/** Cheapest confirmed price (breakfast if known), for the trip total. */
export function bestPrice(h: Hotel): number | null {
  const v = h.prices.filter((p) => p.available && p.site !== "Trip.com").map(priceOf).filter((x): x is number => x != null);
  return v.length ? Math.min(...v) : null;
}

export const nights = (s: Stop) => Math.max(0, Math.round((Date.parse(s.checkout) - Date.parse(s.checkin)) / 86_400_000));

/**
 * Search links per site with the stop's dates, rooms and filters (hotels only, review 8+, breakfast).
 * Booking treats under-18s as children with ages; the others take everyone as adults.
 */
export function hotelSearchLinks(s: Stop, minScore: number, lang: "he" | "en"): Record<string, string> {
  const city = encodeURIComponent(placeName(s.code, "en"));
  const all = s.adults + s.childAges.length;
  const ages = s.childAges.map((a) => `&age=${a}`).join("");
  const nflt = encodeURIComponent(`ht_id=204;review_score=${Math.round(minScore * 10)};mealplan=1`);
  return {
    Booking: `https://www.booking.com/searchresults.${lang === "he" ? "he" : "en-gb"}.html?ss=${city}&checkin=${s.checkin}&checkout=${s.checkout}&group_adults=${s.adults}&group_children=${s.childAges.length}${ages}&no_rooms=${s.rooms}&nflt=${nflt}`,
    Expedia: `https://www.expedia.com/Hotel-Search?destination=${city}&startDate=${s.checkin}&endDate=${s.checkout}&rooms=${s.rooms}&adults=${all}&lodging=HOTEL`,
    "Hotels.com": `https://www.hotels.com/Hotel-Search?destination=${city}&startDate=${s.checkin}&endDate=${s.checkout}&rooms=${s.rooms}&adults=${all}`,
    Kayak: `https://www.kayak.com/hotels/${city}/${s.checkin}/${s.checkout}/${all}adults/${s.rooms}rooms?fs=reviewscore=${Math.round(minScore * 10)};lodging=hotel`,
    "Google Hotels": `https://www.google.com/travel/search?q=${encodeURIComponent(`hotels in ${placeName(s.code, "en")}`)}&checkin=${s.checkin}&checkout=${s.checkout}&hl=${lang === "he" ? "iw" : "en"}`,
  };
}
