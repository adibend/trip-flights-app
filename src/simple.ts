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

/** What a search found outside the trip's rules when nothing matched them. */
export interface Fallback {
  stops: { best: number | null; count: number }; // flights with a stop, left out by "direct only"
  nearby: { code: string; km: number; best: number }[]; // other airports close by, under the same rules
  refused?: string[]; // sources that refused or failed during this search
}

/** What the trip screen says when a search has no price: never an empty or unexplained screen. */
export interface NoFlightsAnswer {
  title: "fbNoDirect" | "fbNoFlights" | "fbRefused";
  stops: boolean; // offer "Show flights with a stop"
  nearby: boolean; // list airports nearby
  note: "fbNothing" | "fbRefusedNote" | "fbSearchAgain" | null; // shown when there is nothing to offer
  sites: true; // links to check the sites by hand are always there
}

export function noFlightsAnswer(fb: Fallback | undefined, directOnly: boolean): NoFlightsAnswer {
  const refused = !!fb?.refused?.length;
  const stops = !!fb && directOnly && fb.stops.best != null;
  const nearby = !!fb?.nearby.length;
  const title = refused && !stops && !nearby ? "fbRefused" : directOnly ? "fbNoDirect" : "fbNoFlights";
  const note = stops || nearby ? null : !fb ? "fbSearchAgain" : refused ? "fbRefusedNote" : "fbNothing";
  return { title, stops, nearby, note, sites: true };
}

export interface SimpleSaved {
  time: string;
  outbound: Offer[];
  inbound: Offer[];
  fallback?: Fallback;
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

export interface Choice {
  tag: "cheapest" | "direct" | "alt";
  combo: Combo;
}

const stopsOf = (c: Combo) => c.out.stops + (c.back?.stops ?? 0);
const comboKey = (c: Combo) => `${c.out.depDate}|${c.back?.depDate ?? ""}|${c.out.airlines.join()}|${c.back?.airlines.join() ?? ""}`;

/**
 * Three distinct options to decide between: the cheapest, the cheapest that is
 * direct both ways (if different), and the best one on other dates.
 */
export function threeChoices(outbound: Offer[], inbound: Offer[], oneWay: boolean): Choice[] {
  const all = bestCombos(outbound, inbound, oneWay, 50, 0);
  if (!all.length) return [];
  const picked: Choice[] = [{ tag: "cheapest", combo: all[0] }];
  const used = new Set([comboKey(all[0])]);
  const directOut = outbound.filter((o) => o.stops === 0), directBack = inbound.filter((o) => o.stops === 0);
  const direct = bestCombos(directOut, directBack, oneWay, 1, 0)[0];
  if (direct && !used.has(comboKey(direct)) && stopsOf(all[0]) > 0) {
    picked.push({ tag: "direct", combo: direct });
    used.add(comboKey(direct));
  }
  const datesOf = (c: Combo) => `${c.out.depDate}|${c.back?.depDate ?? ""}`;
  const usedDates = new Set(picked.map((p) => datesOf(p.combo)));
  for (const c of all) {
    if (picked.length >= 3) break;
    if (used.has(comboKey(c)) || usedDates.has(datesOf(c))) continue;
    picked.push({ tag: "alt", combo: c });
    used.add(comboKey(c));
    usedDates.add(datesOf(c));
  }
  return picked;
}
