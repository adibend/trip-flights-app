import type { Http } from "./http";
import type { Offer } from "./types";
import { googleFlightsUrl } from "./links";
import { encodeTfs } from "./tfs";

export class GoogleBlocked extends Error {}

const pad = (n: number | null | undefined) => String(n ?? 0).padStart(2, "0");
const time = (v: (number | null)[] | null | undefined) => `${pad(v?.[0])}:${pad(v?.[1])}`;
const ymd = (v: number[]) => `${v[0]}-${pad(v[1])}-${pad(v[2])}`;

/** Parses the `ds:1` data block of a Google Flights results page (same layout fast-flights reads). */
export function parseGoogleOffers(html: string, pax: number, bookUrl: string): (Omit<Offer, "totalUsd"> & { price: number })[] {
  const m = html.match(/<script[^>]*class="ds:1"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new GoogleBlocked("page without results data");
  const js = m[1];
  const start = js.indexOf("data:");
  if (start < 0) throw new GoogleBlocked("no data in ds:1");
  let data = js.slice(start + 5);
  data = data.slice(0, data.lastIndexOf(","));
  if (data.endsWith("errorHasStatus: true")) return [];
  const payload = JSON.parse(data);
  const rows = payload?.[3]?.[0];
  if (!rows) return [];
  const out: (Omit<Offer, "totalUsd"> & { price: number })[] = [];
  for (const k of rows) {
    const flight = k[0];
    const price = k?.[1]?.[0]?.[1];
    const segs = flight?.[2];
    if (!price || !segs?.length) continue;
    const first = segs[0];
    const last = segs[segs.length - 1];
    out.push({
      source: "google",
      from: first[3],
      to: last[6],
      depDate: ymd(first[20]),
      depTime: time(first[8]),
      arrDate: ymd(last[21]),
      arrTime: time(last[10]),
      price,
      pax,
      airlines: flight[1] ?? [],
      stops: segs.length - 1,
      bookUrl,
    });
  }
  return out;
}

export async function searchGoogle(http: Http, from: string, to: string, date: string, pax: number, lang: "he" | "en"): Promise<Offer[]> {
  const tfs = encodeURIComponent(encodeTfs([{ date, from, to }], pax));
  const url = `https://www.google.com/travel/flights?tfs=${tfs}&hl=${lang === "he" ? "iw" : "en-US"}&curr=USD`;
  const r = await http.getText(url, {
    "Accept-Language": lang === "he" ? "he,en;q=0.8" : "en-US,en;q=0.9",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    // Pre-answered cookie banner, so Google serves results instead of its consent page.
    Cookie: "CONSENT=YES+cb.20240101-00-p0.en+FX+000; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg",
  });
  if (r.status === 429 || r.status === 403) throw new GoogleBlocked(`HTTP ${r.status}`);
  if (r.status >= 500) throw new Error(`Google HTTP ${r.status}`);
  if (/consent\.google\.|Before you continue/i.test(r.text) && !r.text.includes('class="ds:1"'))
    throw new GoogleBlocked("consent page");
  if (/unusual traffic|\/sorry\/index/i.test(r.text)) throw new GoogleBlocked("captcha (unusual traffic)");
  const book = googleFlightsUrl(from, to, date, pax, lang);
  // Google's price for a multi-passenger search is the total for everyone, in the requested currency (USD).
  return parseGoogleOffers(r.text, pax, book).map(({ price, ...o }) => ({ ...o, totalUsd: price }));
}
