import type { Http } from "./http";

const cache = new Map<string, { rate: number; date: string }>();

/** Free ECB rates (frankfurter.app, no key): 1 `currency` in USD, with the rate's date. */
export async function usdRate(http: Http, currency: string): Promise<{ rate: number; date: string }> {
  const cur = currency.toUpperCase();
  if (cur === "USD") return { rate: 1, date: new Date().toISOString().slice(0, 10) };
  if (!cache.has(cur)) {
    const data = await http.getJson(`https://api.frankfurter.app/latest?from=${cur}&to=USD`);
    cache.set(cur, { rate: data.rates.USD, date: data.date });
  }
  return cache.get(cur)!;
}

export async function toUsd(http: Http, amount: number, currency: string): Promise<number> {
  return amount * (await usdRate(http, currency)).rate;
}

export function clearFxCache() {
  cache.clear();
}

/** Rounds to cents, half up, without binary floating-point drift (74.975 -> 74.98). */
export const cents = (v: number) => Math.round(Number((v * 100).toPrecision(12))) / 100;
