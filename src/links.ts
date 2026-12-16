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

/** Searches on other sites for one leg, so prices can be compared by hand. */
export function compareUrls(from: string, to: string, date: string, adults: number, lang: "he" | "en") {
  const ymd = date.slice(2).replace(/-/g, "");
  return {
    Google: googleFlightsUrl(from, to, date, adults, lang),
    Kayak: `https://www.kayak.com/flights/${from}-${to}/${date}/${adults}adults?sort=price_a`,
    Skyscanner: `https://www.skyscanner.net/transport/flights/${from.toLowerCase()}/${to.toLowerCase()}/${ymd}/?adultsv2=${adults}`,
    Momondo: `https://www.momondo.com/flight-search/${from}-${to}/${date}/${adults}adults?sort=price_a`,
    Kiwi: `https://www.kiwi.com/deep?from=${from}&to=${to}&departure=${date}&return=no-return&adults=${adults}`,
    Wizz: wizzUrl(from, to, date, adults, lang),
    Ryanair: `https://www.ryanair.com/gb/en/trip/flights/select?adults=${adults}&teens=0&children=0&infants=0&dateOut=${date}&isReturn=false&originIata=${from}&destinationIata=${to}`,
  };
}
