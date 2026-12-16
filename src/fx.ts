import type { Http } from "./http";

const cache = new Map<string, number>();

/** Free ECB rates (frankfurter.app, no key). */
export async function toUsd(http: Http, amount: number, currency: string): Promise<number> {
  const cur = currency.toUpperCase();
  if (cur === "USD") return amount;
  if (!cache.has(cur)) {
    const data = await http.getJson(`https://api.frankfurter.app/latest?from=${cur}&to=USD`);
    cache.set(cur, data.rates.USD);
  }
  return amount * cache.get(cur)!;
}

export function clearFxCache() {
  cache.clear();
}
