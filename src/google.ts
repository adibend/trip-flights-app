import type { Http } from "./http";
import type { Offer } from "./types";
import { googleFlightsUrl } from "./links";
import { encodeTfs } from "./tfs";

export class GoogleBlocked extends Error {}

const pad = (n: number | null | undefined) => String(n ?? 0).padStart(2, "0");
const time = (v: (number | null)[] | null | undefined) => `${pad(v?.[0])}:${pad(v?.[1])}`;
const ymd = (v: number[]) => `${v[0]}-${pad(v[1])}-${pad(v[2])}`;

/** Returns the JSON array that starts at `from`, matching brackets and skipping strings. */
export function balancedArray(text: string, from: number): string | null {
  if (from < 0 || text[from] !== "[") return null;
  let depth = 0;
  let inStr = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) return text.slice(from, i + 1);
    }
  }
  return null;
}

/** Parses the `ds:1` data block of a Google Flights results page (same layout fast-flights reads). */
export function parseGoogleOffers(html: string, pax: number, bookUrl: string): (Omit<Offer, "totalUsd"> & { price: number })[] {
  const m = html.match(/<script[^>]*class="ds:1"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new GoogleBlocked("page without results data");
  const js = m[1];
  const start = js.indexOf("data:");
  if (start < 0) throw new GoogleBlocked("no data in ds:1");
  // Google says "error" for blocked server requests as often as for a route with no flights, so
  // treat it as a refusal: it is retried, and if it stays, reported (the other sources still answer).
  if (/data:\s*[^[]*errorHasStatus:\s*true/.test(js)) throw new GoogleBlocked("Google answered with an error page");
  const data = balancedArray(js, js.indexOf("[", start));
  if (!data) throw new GoogleBlocked("results data cut short");
  const payload = JSON.parse(data);
  // Google splits results into "best" (payload[2]) and "other" (payload[3]) flights;
  // either list can be empty, so read both.
  const rows = [...(Array.isArray(payload?.[2]?.[0]) ? payload[2][0] : []), ...(Array.isArray(payload?.[3]?.[0]) ? payload[3][0] : [])];
  if (!rows.length) return [];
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

/** At most this many Google requests at once from one phone; the rest wait their turn. */
export const GOOGLE_PARALLEL = 3;
let googleActive = 0;
const googleQueue: (() => void)[] = [];
async function googleSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (googleActive >= GOOGLE_PARALLEL) await new Promise<void>((res) => googleQueue.push(res));
  googleActive++;
  try {
    return await fn();
  } finally {
    googleActive--;
    googleQueue.shift()?.();
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function searchGoogle(http: Http, from: string, to: string, date: string, pax: number, lang: "he" | "en", retryWaitMs = 2500): Promise<Offer[]> {
  const tfs = encodeURIComponent(encodeTfs([{ date, from, to }], pax));
  const url = `https://www.google.com/travel/flights?tfs=${tfs}&hl=${lang === "he" ? "iw" : "en-US"}&curr=USD`;
  const get = () => googleSlot(() => http.getText(url, {
    "Accept-Language": lang === "he" ? "he,en;q=0.8" : "en-US,en;q=0.9",
  }));
  let r = await get();
  // "Too many requests": wait a moment (with jitter, so phones don't retry in step) and try once more.
  if (r.status === 429) {
    await sleep(retryWaitMs + Math.random() * retryWaitMs);
    r = await get();
  }
  if (r.status === 429 || r.status === 403) throw new GoogleBlocked(`HTTP ${r.status}`);
  if (r.status >= 500) throw new Error(`Google HTTP ${r.status}`);
  if (/consent\.google\.|Before you continue/i.test(r.text) && !r.text.includes('class="ds:1"'))
    throw new GoogleBlocked("consent page");
  if (/unusual traffic|\/sorry\/index/i.test(r.text)) throw new GoogleBlocked("captcha (unusual traffic)");
  const book = googleFlightsUrl(from, to, date, pax, lang);
  // Google's price for a multi-passenger search is the total for everyone, in the requested currency (USD).
  const today = new Date().toISOString().slice(0, 10);
  return parseGoogleOffers(r.text, pax, book).map(({ price, ...o }) => ({
    ...o,
    totalUsd: price,
    quote: { currency: "USD", amount: price, usdRate: 1, rateDate: today },
  }));
}
