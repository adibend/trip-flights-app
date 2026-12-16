// Ryanair's public fare finder: cheapest fare per day for a route, per person.
import type { Http } from "./http";
import type { Offer } from "./types";
import { cents, usdRate } from "./fx";

export class RyanairBlocked extends Error {}

interface DayFare {
  day: string; // YYYY-MM-DD
  departureDate?: string | null; // YYYY-MM-DDTHH:MM:SS
  arrivalDate?: string | null;
  price?: { value: number; currencyCode: string } | null;
  soldOut?: boolean;
  unavailable?: boolean;
}

export function ryanairUrl(from: string, to: string, date: string, adults: number, lang: "he" | "en") {
  return `https://www.ryanair.com/${lang === "he" ? "il/he" : "gb/en"}/trip/flights/select?adults=${adults}&teens=0&children=0&infants=0&dateOut=${date}&isReturn=false&originIata=${from}&destinationIata=${to}`;
}

export function faresToOffers(
  fares: DayFare[], from: string, to: string, dates: string[], pax: number, rate: number, rateDate: string, lang: "he" | "en",
): Offer[] {
  const out: Offer[] = [];
  for (const f of fares) {
    if (!dates.includes(f.day) || !f.price?.value || f.soldOut || f.unavailable) continue;
    const amount = f.price.value * pax;
    out.push({
      source: "ryanair",
      from,
      to,
      depDate: f.day,
      depTime: f.departureDate?.slice(11, 16) || undefined,
      arrDate: f.arrivalDate?.slice(0, 10) || undefined,
      arrTime: f.arrivalDate?.slice(11, 16) || undefined,
      totalUsd: cents(amount * rate),
      pax,
      airlines: ["Ryanair"],
      stops: 0,
      bookUrl: ryanairUrl(from, to, f.day, pax, lang),
      quote: { currency: f.price.currencyCode, amount, usdRate: rate, rateDate },
    });
  }
  return out;
}

export async function searchRyanair(http: Http, from: string, to: string, dates: string[], pax: number, lang: "he" | "en"): Promise<Offer[]> {
  const months = [...new Set(dates.map((d) => d.slice(0, 7) + "-01"))];
  const fares: DayFare[] = [];
  for (const m of months) {
    const url = `https://www.ryanair.com/api/farfnd/v4/oneWayFares/${from}/${to}/cheapestPerDay?outboundMonthOfDate=${m}&currency=USD`;
    const r = await http.getText(url, { Accept: "application/json" });
    if (r.status === 429 || r.status === 403) throw new RyanairBlocked(`HTTP ${r.status}`);
    if (r.status === 404 || r.status === 400) return []; // Ryanair doesn't fly this route
    if (r.status >= 400) throw new Error(`Ryanair HTTP ${r.status}`);
    const data = JSON.parse(r.text);
    fares.push(...(data?.outbound?.fares ?? []));
  }
  const cur = fares.find((f) => f.price?.currencyCode)?.price?.currencyCode ?? "USD";
  const fx = await usdRate(http, cur);
  return faresToOffers(fares, from, to, dates, pax, fx.rate, fx.date, lang);
}
