import type { Http } from "./http";

export type Currency = "USD" | "EUR" | "ILS";
export const CURRENCIES: Currency[] = ["USD", "EUR", "ILS"];
const SYMBOL: Record<Currency, string> = { USD: "$", EUR: "€", ILS: "₪" };

export interface Rates {
  date: string; // ECB reference date the rates belong to
  EUR: number;
  ILS: number;
}

let current: Currency = "USD";
let rates: Rates | null = null;

export const getCurrency = () => current;
export const getRates = () => rates;
export function setCurrency(c: Currency) {
  current = c;
}
export function setRates(r: Rates | null) {
  rates = r;
}

/** Today's ECB rates from USD (frankfurter.app, free, no key). */
export async function fetchRates(http: Pick<Http, "getJson">): Promise<Rates> {
  const d = await http.getJson("https://api.frankfurter.app/latest?from=USD&to=EUR,ILS");
  return { date: d.date, EUR: d.rates.EUR, ILS: d.rates.ILS };
}

/** Formats a USD amount in the chosen currency; falls back to USD until rates arrive. */
export function money(amountUsd: number, c: Currency = current, r: Rates | null = rates): string {
  const cur: Currency = c !== "USD" && r ? c : "USD";
  const v = cur === "USD" ? amountUsd : amountUsd * r![cur];
  return SYMBOL[cur] + Math.round(v).toLocaleString("en-US");
}
