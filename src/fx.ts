import type { Http } from "./http";

const cache = new Map<string, { rate: number; date: string }>();

/**
 * Free ECB rates (Frankfurter, no key): 1 `currency` in USD, with the rate's date. Frankfurter moved
 * from frankfurter.app to frankfurter.dev (the old address stopped answering browsers), so the new
 * address comes first and a second free source is the fallback.
 */
export async function usdRate(http: Http, currency: string): Promise<{ rate: number; date: string }> {
  const cur = currency.toUpperCase();
  if (cur === "USD") return { rate: 1, date: new Date().toISOString().slice(0, 10) };
  if (!cache.has(cur)) cache.set(cur, await fetchUsdRate(http, cur));
  return cache.get(cur)!;
}

async function fetchUsdRate(http: Http, cur: string): Promise<{ rate: number; date: string }> {
  try {
    const d = await http.getJson(`https://api.frankfurter.dev/v1/latest?base=${cur}&symbols=USD`);
    if (d?.rates?.USD > 0) return { rate: d.rates.USD, date: d.date };
  } catch {
    /* try the next source */
  }
  const low = cur.toLowerCase();
  const d = await http.getJson(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${low}.min.json`);
  const rate = d?.[low]?.usd;
  if (!(rate > 0)) throw new Error(`no USD rate for ${cur}`);
  return { rate, date: d.date };
}

export async function toUsd(http: Http, amount: number, currency: string): Promise<number> {
  return amount * (await usdRate(http, currency)).rate;
}

export function clearFxCache() {
  cache.clear();
}

/** Rounds to cents, half up, without binary floating-point drift (74.975 -> 74.98). */
export const cents = (v: number) => Math.round(Number((v * 100).toPrecision(12))) / 100;
