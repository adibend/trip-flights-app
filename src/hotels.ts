// Hotels per stop. The app can't check hotel sites by itself (they block automated requests),
// so you type in what each site shows; a hotel only counts as available once two sites agree.
import { placeName } from "./trip";
import { airport } from "./airports";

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
/** Adults spread over the rooms as evenly as possible, e.g. 5 in 2 rooms -> [3, 2]. */
export function adultsPerRoom(adults: number, rooms: number): number[] {
  const n = Math.max(1, Math.min(rooms, adults));
  return Array.from({ length: n }, (_, i) => Math.floor(adults / n) + (i < adults % n ? 1 : 0));
}

// Checked by opening each link in a browser: a bare city name can land in the wrong country
// (Expedia read "Warsaw" as Warsaw, Indiana) and Google Hotels ignores date parameters, so the
// destination carries the country for Expedia and Hotels.com (Booking and Kayak break with it) and Google gets the dates and travellers in the search text.
export function hotelSearchLinks(s: Stop, minScore: number, lang: "he" | "en"): Record<string, string> {
  const cityName = placeName(s.code, "en");
  const country = airport(s.code)?.country;
  const where = country ? `${cityName}, ${country}` : cityName;
  const city = encodeURIComponent(cityName);
  const full = encodeURIComponent(where);
  const all = s.adults + s.childAges.length;
  const perRoom = adultsPerRoom(s.adults, s.rooms);
  const rooms = perRoom.length;
  const ages = s.childAges.map((a) => `&age=${a}`).join("");
  const nflt = encodeURIComponent(`ht_id=204;review_score=${Math.round(minScore * 10)};mealplan=1`);
  // Expedia group (Expedia, Hotels.com): adults per room "3,2"; children as "room_age".
  const expKids = s.childAges.length ? `&children=${encodeURIComponent(s.childAges.map((a) => `1_${a}`).join(","))}` : "";
  const exp = `destination=${full}&startDate=${s.checkin}&endDate=${s.checkout}&rooms=${rooms}&adults=${encodeURIComponent(perRoom.join(","))}${expKids}`;
  const fmt = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const googleQ = `hotels in ${where} from ${fmt(s.checkin)} to ${fmt(s.checkout)} for ${all} ${all === 1 ? "adult" : "adults"}${rooms > 1 ? ` in ${rooms} rooms` : ""}`;
  return {
    Booking: `https://www.booking.com/searchresults.${lang === "he" ? "he" : "en-gb"}.html?ss=${city}&checkin=${s.checkin}&checkout=${s.checkout}&group_adults=${s.adults}&group_children=${s.childAges.length}${ages}&no_rooms=${rooms}&nflt=${nflt}`,
    Expedia: `https://www.expedia.com/Hotel-Search?${exp}&lodging=HOTEL`,
    "Hotels.com": `https://www.hotels.com/Hotel-Search?${exp}`,
    // Kayak: a "City,Country" path or a children segment sends it back to its start page; count everyone as a guest.
    Kayak: `https://www.kayak.com/hotels/${city}/${s.checkin}/${s.checkout}/${all}adults/${rooms}rooms?fs=reviewscore=${Math.round(minScore * 10)};lodging=hotel`,
    "Google Hotels": `https://www.google.com/travel/search?q=${encodeURIComponent(googleQ)}&hl=${lang === "he" ? "iw" : "en"}`,
  };
}
