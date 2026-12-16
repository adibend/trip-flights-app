// A plain trip: origin -> destination (and back), the user's own dates and travellers.
import { dateRange } from "./trip";
import type { Offer } from "./types";

export interface SimpleTrip {
  from: string; // comma-separated airport codes
  to: string;
  departFrom: string;
  departTo: string;
  oneWay: boolean;
  returnFrom: string;
  returnTo: string;
  pax: number;
}

export interface SimpleSaved {
  time: string;
  outbound: Offer[];
  inbound: Offer[];
}

export interface Combo {
  out: Offer;
  back: Offer | null;
  total: number;
}

export const codeList = (s: string) => s.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c));

export function defaultSimple(): SimpleTrip {
  const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  return { from: "TLV", to: "", departFrom: d(30), departTo: d(32), oneWay: false, returnFrom: d(37), returnTo: d(39), pax: 1 };
}

export function simpleLegs(s: SimpleTrip) {
  const from = codeList(s.from), to = codeList(s.to);
  return {
    out: { from, to, dates: dateRange(s.departFrom, s.departTo), pax: s.pax },
    back: s.oneWay ? null : { from: to, to: from, dates: dateRange(s.returnFrom, s.returnTo), pax: s.pax },
  };
}

export function validateSimple(s: SimpleTrip): string | null {
  if (!codeList(s.from).length || !codeList(s.to).length) return "errPlaces";
  if (codeList(s.from).some((c) => codeList(s.to).includes(c))) return "errSamePlace";
  if (!s.departFrom || !s.departTo || (!s.oneWay && (!s.returnFrom || !s.returnTo))) return "errMissing";
  if (s.departTo < s.departFrom || (!s.oneWay && s.returnTo < s.returnFrom)) return "errMeetOrder";
  if (!s.oneWay && s.returnFrom < s.departFrom) return "errReturnOrder";
  if (!(s.pax >= 1 && s.pax <= 9)) return "errPax";
  return null;
}

const score = (o: Offer, penalty: number) => o.totalUsd + o.stops * penalty;

/** Cheapest offer for each date (by value score), sorted by date. */
export function cheapestByDate(offers: Offer[], penalty = 40): Offer[] {
  const best = new Map<string, Offer>();
  for (const o of offers) {
    const b = best.get(o.depDate);
    if (!b || score(o, penalty) < score(b, penalty)) best.set(o.depDate, o);
  }
  return [...best.values()].sort((a, b) => a.depDate.localeCompare(b.depDate));
}

/** Best outbound + return pairs (return at least a day later), one per date pair, cheapest first. */
export function bestCombos(outbound: Offer[], inbound: Offer[], oneWay: boolean, n = 5, penalty = 40): Combo[] {
  const outs = cheapestByDate(outbound, penalty);
  if (oneWay) return outs.map((o) => ({ out: o, back: null, total: o.totalUsd })).sort((a, b) => a.total - b.total).slice(0, n);
  const backs = cheapestByDate(inbound, penalty);
  const combos: Combo[] = [];
  for (const o of outs) for (const b of backs) if (b.depDate > o.depDate) combos.push({ out: o, back: b, total: o.totalUsd + b.totalUsd });
  return combos.sort((a, b) => a.total - b.total).slice(0, n);
}

/** Top offers in one direction, cheapest first, without near-duplicates. */
export function topOffers(offers: Offer[], n = 6, penalty = 40): Offer[] {
  const seen = new Set<string>();
  return [...offers]
    .sort((a, b) => score(a, penalty) - score(b, penalty))
    .filter((o) => {
      const k = `${o.from}${o.to}${o.depDate}${o.depTime}${o.airlines.join()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, n);
}
