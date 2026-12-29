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

/** Today's ECB rates from USD (Frankfurter, free, no key; a second free source if it doesn't answer). */
export async function fetchRates(http: Pick<Http, "getJson">): Promise<Rates> {
  try {
    const d = await http.getJson("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,ILS");
    if (d?.rates?.EUR > 0 && d?.rates?.ILS > 0) return { date: d.date, EUR: d.rates.EUR, ILS: d.rates.ILS };
  } catch {
    /* try the next source */
  }
  const d = await http.getJson("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json");
  return { date: d.date, EUR: d.usd.eur, ILS: d.usd.ils };
}

/** Formats a USD amount in the chosen currency; falls back to USD until rates arrive. */
export function money(amountUsd: number, c: Currency = current, r: Rates | null = rates): string {
  const cur: Currency = c !== "USD" && r ? c : "USD";
  const v = cur === "USD" ? amountUsd : amountUsd * r![cur];
  return SYMBOL[cur] + Math.round(v).toLocaleString("en-US");
}
