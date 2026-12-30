// Runs flight searches politely and carefully:
// - each source has its own request limit and spacing; refusals are retried with a back-off,
//   and a source is only dropped after repeated refusals;
// - offers are filtered by the trip's rules (direct only, max stops, departure window);
// - the same flight found on several sources is merged, cheapest first, the others kept in `alsoAt`;
// - a price that moved more than 5% since the last check is fetched again before it is kept.
import type { Http } from "./http";
import type { Offer, Source } from "./types";
import { GoogleBlocked, searchGoogle } from "./google";
import { WizzBlocked, WizzClient } from "./wizz";
import { RyanairBlocked, searchRyanair } from "./ryanair";
import { searchAviasales } from "./aviasales";

export interface SearchEvents {
  /** Some sources didn't answer: one more pass for them after a short pause. */
  retrying?(sources: string[]): void;
  blocked(source: string, reason: string): void;
  failed(source: string, reason: string): void;
  rechecked?(key: string, before: number, after: number, confirmed: boolean): void;
}

export interface Rules {
  directOnly: boolean;
  maxStops: number;
  earliest: string; // HH:MM, departure no earlier than
  latest: string; // HH:MM, departure no later than
}
export const DEFAULT_RULES: Rules = { directOnly: true, maxStops: 0, earliest: "00:00", latest: "23:59" };

export type Sources = Record<Source, boolean>;
export const DEFAULT_SOURCES: Sources = { google: true, wizz: true, ryanair: true, aviasales: true };
const NAMES: Record<Source, string> = { google: "Google", wizz: "Wizz", ryanair: "Ryanair", aviasales: "Aviasales" };

export function passesRules(o: Offer, r: Rules): boolean {
  if (r.directOnly && o.stops > 0) return false;
  if (o.stops > r.maxStops) return false;
  if (o.depTime && (o.depTime < r.earliest || o.depTime > r.latest)) return false;
  return true;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const flightKey = (o: Offer) => `${o.from}|${o.to}|${o.depDate}|${o.depTime ?? "?"}|${norm(o.airlines[0] ?? "")}`;

/** Merges the same flight found on several sources: cheapest first, the rest listed in `alsoAt`. */
/** True when the offer comes from the airline's own site (Wizz Air from Wizz, Ryanair from Ryanair). */
const isAirlineOwn = (o: Offer) =>
  (o.source === "wizz" && o.airlines.some((a) => /wizz/i.test(a))) || (o.source === "ryanair" && o.airlines.some((a) => /ryanair/i.test(a)));

export function mergeSources(offers: Offer[]): Offer[] {
  const byKey = new Map<string, Offer[]>();
  for (const o of offers) {
    const k = o.depTime ? flightKey(o) : `${flightKey(o)}|${o.source}|${o.totalUsd}`;
    byKey.set(k, [...(byKey.get(k) ?? []), o]);
  }
  return [...byKey.values()].map((list) => {
    const sorted = [...list].sort((a, b) => a.totalUsd - b.totalUsd);
    // The airline's own site is what the traveller pays when booking: when it quotes the same
    // flight, its price leads, even if a search engine shows a lower (often out-of-date) one.
    const own = sorted.find((x) => isAirlineOwn(x));
    const best = own ?? sorted[0];
    const rest = sorted.filter((x) => x !== best);
    const others = rest.filter((x) => x.source !== best.source).map((x) => ({ source: x.source, totalUsd: x.totalUsd, bookUrl: x.bookUrl }));
    return others.length ? { ...best, alsoAt: others } : best;
  });
}

/** Key for one source's cheapest price on one route and day, used for the >5% re-check. */
export const priceKey = (src: Source, from: string, to: string, date: string, pax: number) => `${src}|${from}|${to}|${date}|${pax}`;
const minPrice = (o: Offer[]) => (o.length ? Math.min(...o.map((x) => x.totalUsd)) : null);

function limiter(max: number, gapMs: number) {
  let active = 0;
  let last = 0;
  const queue: (() => void)[] = [];
  return async <T,>(fn: () => Promise<T>, skip?: () => T | undefined): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
    // A job that waited in the queue while its source was switched off ends at once, without waiting its turn.
    const skipped = skip?.();
    if (skipped !== undefined) {
      queue.shift()?.();
      return skipped;
    }
    active++;
    const wait = last + gapMs - Date.now();
    last = Math.max(Date.now(), last + gapMs);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

export interface SearcherOptions {
  rules?: Rules;
  previous?: Record<string, number>; // priceKey -> cheapest USD at the last check
  sleep?: (ms: number) => Promise<void>;
  /** The way to Aviasales: always through the server's /relay, which adds the token. None: skipped. */
  avia?: Http;
}

export function createSearcher(http: Http, lang: "he" | "en", sources: Sources, ev: SearchEvents, opts: SearcherOptions = {}) {
  const rules = opts.rules ?? DEFAULT_RULES;
  const previous = opts.previous ?? {};
  const observed: Record<string, number> = {};
  const wizz = new WizzClient(http, lang);
  const limits: Record<Source, ReturnType<typeof limiter>> = { google: limiter(2, 700), wizz: limiter(3, 250), ryanair: limiter(2, 400), aviasales: limiter(4, 120) };
  const off = new Set<Source>();
  const strikes = new Map<Source, number>();
  const cache = new Map<string, Promise<Offer[]>>();
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const fetchedAt = new Date().toISOString();
  const withStops = new Map<string, Offer[]>();

  // Each source's failure is reported once per search, not once per route and day.
  const reported = new Set<string>();
  const failOnce = (src: Source, msg: string) => {
    const key = `${src}|${msg}`;
    if (reported.has(key)) return;
    reported.add(key);
    ev.failed(NAMES[src], msg);
  };
  /** An empty answer that means "the source didn't answer", not "no flights": retried at the end. */
  const noAnswer = (): Offer[] => Object.assign([] as Offer[], { noAnswer: true });
  const guarded = async (src: Source, fn: () => Promise<Offer[]>): Promise<Offer[]> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (off.has(src)) return noAnswer();
      try {
        const r = await limits[src](fn, () => (off.has(src) ? [] : undefined));
        strikes.set(src, 0);
        return r.map((o) => ({ ...o, fetchedAt }));
      } catch (e) {
        const msg = (e as Error).message.slice(0, 80);
        // A site that is down (HTTP 5xx) or unreachable is treated like a refusal: after a few in a
        // row it is switched off for this search, instead of trying every route and day again.
        const outage = /HTTP 5\d\d|failed to fetch|network|timed? ?out|aborted/i.test(msg);
        if (e instanceof GoogleBlocked || e instanceof WizzBlocked || e instanceof RyanairBlocked || outage) {
          const n = (strikes.get(src) ?? 0) + 1;
          strikes.set(src, n);
          if (n >= 5) {
            if (!off.has(src)) ev.blocked(NAMES[src], msg);
            off.add(src);
            return noAnswer();
          }
          await sleep(3000 * n); // back off: 3s, 6s, 9s...
        } else if (attempt < 2) {
          await sleep(1500);
        } else {
          failOnce(src, msg);
          return noAnswer();
        }
      }
    }
    // Refused on every try: say so, so an empty result isn't mistaken for "no flights".
    failOnce(src, "refused the request three times");
    return noAnswer();
  };

  /** Fetches one source's prices for a route and day; re-fetches once if the cheapest moved >5%. */
  const verified = async (src: Source, from: string, to: string, date: string, pax: number, fn: () => Promise<Offer[]>, fresh = fn) => {
    const key = priceKey(src, from, to, date, pax);
    let offers = await guarded(src, fn);
    if ((offers as { noAnswer?: boolean }).noAnswer) return offers;
    const now = minPrice(offers);
    const before = previous[key];
    if (now != null && before != null && Math.abs(now - before) / before > 0.05) {
      const again = await guarded(src, fresh);
      const second = minPrice(again);
      const confirmed = second != null && Math.abs(second - now) / now <= 0.02;
      ev.rechecked?.(key, before, second ?? now, confirmed);
      offers = confirmed ? again : offers.map((o) => ({ ...o, unverified: true }));
    }
    const final = minPrice(offers);
    if (final != null && !offers.some((o) => o.unverified)) observed[key] = final;
    else if (before != null) observed[key] = before; // keep the last verified value
    return offers;
  };

  // Requests a source didn't answer: asked again by retryUnanswered(), the rest come from the cache.
  const unanswered = new Set<string>();
  const cached = (key: string, fn: () => Promise<Offer[]>) => {
    if (!cache.has(key))
      cache.set(key, fn().then((r) => {
        if ((r as { noAnswer?: boolean }).noAnswer) unanswered.add(key);
        return r;
      }));
    return cache.get(key)!;
  };

  const route = async (from: string, to: string, dates: string[], pax: number): Promise<Offer[]> => {
    if (!dates.length || from === to) return [];
    const jobs: Promise<Offer[]>[] = [];
    const sorted = [...dates].sort();
    const a = sorted[0], b = sorted[sorted.length - 1];
    if (sources.google)
      for (const d of dates)
        jobs.push(cached(`google-${from}-${to}-${d}-${pax}`, () =>
          verified("google", from, to, d, pax, () => searchGoogle(http, from, to, d, pax, lang))));
    if (sources.wizz) {
      // One timetable call covers the whole range; the per-day split keeps the re-check per day.
      let range: Promise<Offer[]> | null = null;
      const all = () => (range ??= wizz.search(from, to, a, pax, b));
      jobs.push(...dates.map((d) => cached(`wizz-${from}-${to}-${d}-${pax}`, () =>
        verified("wizz", from, to, d, pax, async () => (await all()).filter((o) => o.depDate === d),
          async () => (await wizz.search(from, to, d, pax, d)).filter((o) => o.depDate === d)))));
    }
    if (sources.ryanair) {
      let range: Promise<Offer[]> | null = null;
      const all = () => (range ??= searchRyanair(http, from, to, dates, pax, lang));
      jobs.push(...dates.map((d) => cached(`ryanair-${from}-${to}-${d}-${pax}`, () =>
        verified("ryanair", from, to, d, pax, async () => (await all()).filter((o) => o.depDate === d),
          async () => (await searchRyanair(http, from, to, [d], pax, lang)).filter((o) => o.depDate === d)))));
    }
    if (sources.aviasales && opts.avia) {
      // Prices Aviasales users found in the last 48 hours: one request per day, through the server.
      const avia = opts.avia;
      // One request per month covers every day of the range.
      let range: Promise<Offer[]> | null = null;
      const all = () => (range ??= searchAviasales(avia, from, to, dates, pax));
      for (const d of dates)
        jobs.push(cached(`aviasales-${from}-${to}-${d}-${pax}`, () => guarded("aviasales", async () => (await all()).filter((o) => o.depDate === d))));
    }
    const all = (await Promise.all(jobs)).flat();
    // Flights left out only because they have stops are kept aside, so an empty "direct only"
    // search can still say "none direct, but N with a stop from $X".
    const loose = { ...rules, directOnly: false, maxStops: Math.max(1, rules.maxStops) };
    const aside = all.filter((o) => !passesRules(o, rules) && passesRules(o, loose));
    if (aside.length) withStops.set(`${from}-${to}`, [...(withStops.get(`${from}-${to}`) ?? []), ...aside]);
    return mergeSources(all.filter((o) => passesRules(o, rules)));
  };

  /** Every from x to pair over the dates. */
  const legs = async (froms: string[], tos: string[], dates: string[], pax: number): Promise<Offer[]> =>
    (await Promise.all(froms.flatMap((f) => tos.map((t) => route(f, t, dates, pax))))).flat();

  /** Flights with a stop that the rules left out, for the same from x to pairs. */
  const stopped = (froms: string[], tos: string[]): Offer[] =>
    mergeSources(froms.flatMap((f) => tos.flatMap((t) => withStops.get(`${f}-${t}`) ?? [])));

  /** Sources that didn't answer at least one request (switched off, or refused). */
  const missing = () => [...new Set([...off, ...[...unanswered].map((k) => k.split("-")[0] as Source)])].map((s) => NAMES[s]);
  /**
   * Gets ready for one more pass over what didn't answer: switched-off sources come back and their
   * requests are forgotten, so the same search asks only those again (answers already in are kept).
   */
  const retryUnanswered = () => {
    const n = unanswered.size;
    for (const k of unanswered) cache.delete(k);
    unanswered.clear();
    off.clear();
    strikes.clear();
    withStops.clear();
    return n;
  };

  return { legs, stopped, dropped: () => [...off].map((s) => NAMES[s]), missing, retryUnanswered, observed: () => observed };
}
