// Runs flight searches politely: each source has its own request limit and spacing,
// a refusal is retried with a back-off, and a source is only dropped after repeated refusals.
import type { Http } from "./http";
import type { Offer } from "./types";
import { GoogleBlocked, searchGoogle } from "./google";
import { WizzBlocked, WizzClient } from "./wizz";

export interface SearchEvents {
  blocked(source: string, reason: string): void;
  failed(source: string, reason: string): void;
}

function limiter(max: number, gapMs: number) {
  let active = 0;
  let last = 0;
  const queue: (() => void)[] = [];
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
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

export function createSearcher(http: Http, lang: "he" | "en", sources: { google: boolean; wizz: boolean }, ev: SearchEvents) {
  const wizz = new WizzClient(http, lang);
  const limits = { Google: limiter(2, 700), Wizz: limiter(3, 250) };
  const off = new Set<string>();
  const strikes = new Map<string, number>();
  const cache = new Map<string, Promise<Offer[]>>();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const guarded = async (name: "Google" | "Wizz", fn: () => Promise<Offer[]>): Promise<Offer[]> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (off.has(name)) return [];
      try {
        const r = await limits[name](fn);
        strikes.set(name, 0);
        return r;
      } catch (e) {
        const msg = (e as Error).message.slice(0, 80);
        if (e instanceof GoogleBlocked || e instanceof WizzBlocked) {
          const n = (strikes.get(name) ?? 0) + 1;
          strikes.set(name, n);
          if (n >= 5) {
            if (!off.has(name)) ev.blocked(name, msg);
            off.add(name);
            return [];
          }
          await sleep(3000 * n); // back off: 3s, 6s, 9s...
        } else if (attempt < 2) {
          await sleep(1500);
        } else {
          ev.failed(name, msg);
          return [];
        }
      }
    }
    return [];
  };
  const cached = (key: string, fn: () => Promise<Offer[]>) => {
    if (!cache.has(key)) cache.set(key, fn());
    return cache.get(key)!;
  };

  const route = async (from: string, to: string, dates: string[], pax: number): Promise<Offer[]> => {
    if (!dates.length || from === to) return [];
    const jobs: Promise<Offer[]>[] = [];
    if (sources.google)
      for (const d of dates)
        jobs.push(cached(`g-${from}-${to}-${d}-${pax}`, () => guarded("Google", () => searchGoogle(http, from, to, d, pax, lang))));
    if (sources.wizz) {
      const sorted = [...dates].sort();
      const a = sorted[0], b = sorted[sorted.length - 1];
      jobs.push(
        cached(`w-${from}-${to}-${a}-${b}-${pax}`, () => guarded("Wizz", () => wizz.search(from, to, a, pax, b))).then((o) =>
          o.filter((x) => dates.includes(x.depDate)),
        ),
      );
    }
    return (await Promise.all(jobs)).flat();
  };

  /** Every from x to pair over the dates. */
  const legs = async (froms: string[], tos: string[], dates: string[], pax: number): Promise<Offer[]> =>
    (await Promise.all(froms.flatMap((f) => tos.map((t) => route(f, t, dates, pax))))).flat();

  return { legs, dropped: () => [...off] };
}
