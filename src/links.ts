import { encodeTfs } from "./tfs";

export function googleFlightsUrl(from: string, to: string, date: string, adults: number, lang: "he" | "en"): string {
  const tfs = encodeURIComponent(encodeTfs([{ date, from, to }], adults));
  return `https://www.google.com/travel/flights/search?tfs=${tfs}&hl=${lang === "he" ? "iw" : "en"}&curr=USD`;
}

/** Opens Wizz Air's flight-selection page for that route, date and number of adults. */
export function wizzUrl(from: string, to: string, date: string, adults: number, lang: "he" | "en"): string {
  const locale = lang === "he" ? "he-il" : "en-gb";
  return `https://www.wizzair.com/${locale}/booking/select-flight/${from}/${to}/${date}/null/${adults}/0/0/null`;
}
