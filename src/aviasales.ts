// Aviasales (Travelpayouts Data API): the cheapest prices Aviasales users found on a route and day in
// the last 48 hours, with stops and airlines Google sometimes misses. A second source, not a live one:
// the price is per adult, so the total for several travellers is an estimate. The request goes through
// the server's /relay, which adds the token (it never reaches the app).
import type { Http } from "./http";
import type { Offer } from "./types";

export const AVIASALES_HOST = "api.travelpayouts.com";

/** Airline codes as Aviasales gives them, as the other sources name them. */
const AIRLINES: Record<string, string> = {
  W6: "Wizz Air", W4: "Wizz Air", W9: "Wizz Air", W2: "Wizz Air", FR: "Ryanair", RK: "Ryanair", AL: "Ryanair", U2: "easyJet", EC: "easyJet", DS: "easyJet",
  LY: "El Al", "6H": "Israir", IZ: "Arkia", LX: "Swiss", LH: "Lufthansa", OS: "Austrian", LO: "LOT", A3: "Aegean", TK: "Turkish Airlines", PC: "Pegasus",
  AZ: "ITA Airways", AF: "Air France", KL: "KLM", BA: "British Airways", UX: "Air Europa", RO: "TAROM", "0B": "Blue Air", H4: "HiSky", VY: "Vueling",
  HV: "Transavia", TO: "Transavia", FZ: "flydubai", ET: "Ethiopian", SN: "Brussels Airlines", EW: "Eurowings", BT: "airBaltic", OK: "Czech Airlines",
  AI: "Air India", TG: "Thai Airways", EK: "Emirates", QR: "Qatar Airways", EY: "Etihad", WY: "Oman Air", GF: "Gulf Air", HY: "Uzbekistan Airways",
  KC: "Air Astana", "3U": "Sichuan Airlines", CA: "Air China", MU: "China Eastern", HU: "Hainan Airlines", CX: "Cathay Pacific", SQ: "Singapore Airlines",
  VN: "Vietnam Airlines", BR: "EVA Air", CI: "China Airlines", JL: "Japan Airlines", NH: "ANA", KE: "Korean Air", OZ: "Asiana", FD: "Thai AirAsia",
  XY: "flynas", J9: "Jazeera Airways", G9: "Air Arabia", SV: "Saudia", MS: "EgyptAir", RJ: "Royal Jordanian", PS: "UIA", A9: "Georgian Airways",
  AA: "American Airlines", DL: "Delta", UA: "United", IB: "Iberia", TP: "TAP", AY: "Finnair", SK: "SAS", DY: "Norwegian",
};
export const airlineName = (code: string) => AIRLINES[code] ?? code;

interface Row {
  origin_airport?: string;
  destination_airport?: string;
  origin?: string;
  destination?: string;
  price?: number;
  airline?: string;
  flight_number?: string | number;
  departure_at?: string;
  transfers?: number;
  link?: string;
}

/** Offers for one route on the given days, from an Aviasales answer. */
export function parseAviasales(json: unknown, dates: string | string[], pax: number): Offer[] {
  const days = new Set(Array.isArray(dates) ? dates : [dates]);
  const j = json as { success?: boolean; data?: Row[]; error?: string } | null;
  if (!j) throw new Error("Aviasales: no answer");
  if (j.success === false) {
    // A refused key is a real error; anything else (a code or date Aviasales doesn't know) is "no prices".
    if (/unauthor|token|forbidden|not_configured/i.test(j.error ?? "")) throw new Error(`Aviasales: ${j.error}`);
    return [];
  }
  if ((j as { error?: string }).error) throw new Error(`Aviasales: ${(j as { error?: string }).error}`);
  const out: Offer[] = [];
  for (const r of j.data ?? []) {
    const date = r.departure_at?.slice(0, 10) ?? "";
    if (!r.price || !days.has(date)) continue;
    const from = r.origin_airport ?? r.origin ?? "", to = r.destination_airport ?? r.destination ?? "";
    if (!from || !to) continue;
    out.push({
      source: "aviasales",
      from, to,
      depDate: date,
      depTime: r.departure_at!.slice(11, 16) || undefined,
      totalUsd: Math.round(r.price * pax),
      pax,
      airlines: r.airline ? [airlineName(r.airline)] : [],
      stops: r.transfers ?? 0,
      flightNo: r.airline && r.flight_number != null ? `${r.airline}${r.flight_number}` : undefined,
      bookUrl: r.link ? `https://www.aviasales.com${r.link}` : `https://www.aviasales.com/search/${from}${date.slice(8, 10)}${date.slice(5, 7)}${to}${pax}`,
      quote: { currency: "USD", amount: Math.round(r.price * pax), usdRate: 1, rateDate: new Date().toISOString().slice(0, 10) },
    });
  }
  return out;
}

/**
 * Aviasales keeps prices its users saw recently, so asking for one exact day is mostly empty.
 * One request per month of the trip's dates (up to 1,000 prices), then only the asked days are kept.
 */
export async function searchAviasales(http: Http, from: string, to: string, dates: string[], pax: number): Promise<Offer[]> {
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
  const parts = await Promise.all(months.map(async (month) => {
    const q = new URLSearchParams({ origin: from, destination: to, departure_at: month, one_way: "true", direct: "false", sorting: "price", currency: "usd", limit: "1000" });
    const days = dates.filter((d) => d.startsWith(month));
    return parseAviasales(await http.getJson(`https://${AVIASALES_HOST}/aviasales/v3/prices_for_dates?${q}`), days, pax);
  }));
  return parts.flat();
}
