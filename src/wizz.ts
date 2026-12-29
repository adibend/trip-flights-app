import type { Http } from "./http";
import type { Offer } from "./types";
import { cents, usdRate } from "./fx";
import { wizzUrl } from "./links";

const HOME = "https://www.wizzair.com/en-gb";
const API = "https://be.wizzair.com";
const DEFAULT_VERSION = "29.14.0";
const NO_FARE = new Set(["checkPrice", "soldOut", "noFare"]);

export class WizzBlocked extends Error {}

export interface TimetableRow {
  departureStation: string;
  arrivalStation: string;
  departureDate: string;
  price?: { amount: number; currencyCode: string } | null;
  priceType?: string;
  departureDates?: { date: string }[];
}

/** One timetable day -> one offer per departure, priced for all adults (Wizz quotes per person). */
export function timetableToOffers(
  rows: TimetableRow[], pax: number, rate: number, bookUrl: (from: string, to: string, date: string) => string, rateDate = "",
): Offer[] {
  const out: Offer[] = [];
  for (const r of rows) {
    const amount = r.price?.amount;
    if (!amount || (r.priceType && NO_FARE.has(r.priceType))) continue;
    const deps = r.departureDates?.length ? r.departureDates.map((d) => d.date) : [r.departureDate];
    for (const dep of deps) {
      const date = dep.slice(0, 10);
      const t = dep.slice(11, 16);
      out.push({
        source: "wizz",
        from: r.departureStation,
        to: r.arrivalStation,
        depDate: date,
        depTime: t && t !== "00:00" ? t : undefined,
        totalUsd: cents(amount * rate * pax),
        quote: { currency: r.price!.currencyCode, amount: amount * pax, usdRate: rate, rateDate },
        pax,
        airlines: ["Wizz Air"],
        stops: 0,
        bookUrl: bookUrl(r.departureStation, r.arrivalStation, date),
      });
    }
  }
  return out;
}

export class WizzClient {
  private base?: string;
  constructor(private http: Http, private lang: "he" | "en") {}

  private async session() {
    if (this.base) return this.base;
    let version = DEFAULT_VERSION;
    try {
      const home = await this.http.getText(HOME);
      version = home.text.match(/be\.wizzair\.com\/(\d+\.\d+\.\d+)\/Api/)?.[1] ?? DEFAULT_VERSION;
    } catch {
      /* fall back to the default version */
    }
    this.base = `${API}/${version}/Api`;
    try {
      await this.http.getText(`${this.base}/userSession/new`);
    } catch {
      /* token is optional for the timetable */
    }
    return this.base;
  }

  /** One call covers a whole date range: Wizz returns the cheapest fare per day. */
  async search(from: string, to: string, date: string, pax: number, dateTo = date, fresh = false): Promise<Offer[]> {
    if (fresh) this.base = undefined; // a new session: new version check and new cookies
    const base = await this.session();
    const token = await this.http.cookie(API, "RequestVerificationToken");
    const headers: Record<string, string> = { Origin: "https://www.wizzair.com", Referer: HOME };
    if (token) headers["X-RequestVerificationToken"] = token;
    const body = {
      flightList: [{ departureStation: from, arrivalStation: to, from: date, to: dateTo }],
      priceType: "regular",
      adultCount: pax,
      childCount: 0,
      infantCount: 0,
    };
    const r = await this.http.postJson(`${base}/search/timetableV2`, body, headers);
    if (r.status === 429) throw new WizzBlocked("bot gate (429)");
    // 401/403: the session expired or Wizz turned the server away. One retry with a new session,
    // then report it as a refusal (Aviasales still lists Wizz flights).
    if (r.status === 401 || r.status === 403) {
      if (!fresh) return this.search(from, to, date, pax, dateTo, true);
      throw new WizzBlocked(`refused (${r.status})`);
    }
    if (r.status === 400 || r.status === 404) return []; // route not flown / invalid station
    if (r.status >= 400 || !r.json) throw new Error(`Wizz HTTP ${r.status}`);
    const rows: TimetableRow[] = r.json.outboundFlights ?? [];
    const cur = rows.find((x) => x.price?.currencyCode)?.price?.currencyCode ?? "USD";
    const fx = await usdRate(this.http, cur);
    return timetableToOffers(rows, pax, fx.rate, (f, t, d) => wizzUrl(f, t, d, pax, this.lang), fx.date);
  }
}
