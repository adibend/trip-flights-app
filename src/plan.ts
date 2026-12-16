import { TRIP, enabledStopovers, legsFor, type TripSettings } from "./trip";
import type { Itinerary, LegId, Offer, Stopover } from "./types";

export type LegSearch = (from: string[], to: string[], dates: string[], pax: number) => Promise<Offer[]>;

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

export function cheapest(offers: Offer[], penalty = TRIP.stopPenaltyUsd): Offer | null {
  let best: Offer | null = null;
  for (const o of offers) {
    if (!best || o.totalUsd + o.stops * penalty < best.totalUsd + best.stops * penalty) best = o;
  }
  return best;
}

/**
 * Best combination for one meeting city: both groups reach it meetDaysMin..meetDaysMax
 * days before the shared flight to Cluj, which must land by the chosen deadline.
 */
export function combine(
  s: TripSettings,
  stopover: Stopover,
  coupleOut: Offer | null,
  ret: Offer | null,
  couple: Offer[],
  family: Offer[],
  toClj: Offer[],
): Itinerary | null {
  let best: Itinerary | null = null;
  for (const leg3 of toClj) {
    const arr = leg3.arrDate && leg3.arrTime ? `${leg3.arrDate}T${leg3.arrTime}` : null;
    if (arr ? arr > s.cljBy : leg3.depDate > s.cljBy.slice(0, 10)) continue;
    const ok = (o: Offer) => {
      const gap = daysBetween(o.depDate, leg3.depDate);
      return gap >= s.meetDaysMin && gap <= s.meetDaysMax;
    };
    const c = cheapest(couple.filter(ok));
    const f = s.familyPax > 0 ? cheapest(family.filter(ok)) : null;
    if (!c || (s.familyPax > 0 && !f)) continue;
    const legs: Record<LegId, Offer | null> = { coupleOut, coupleToStop: c, familyToStop: f, stopToClj: leg3, return: ret };
    const present = Object.values(legs).filter((x): x is Offer => !!x);
    const total = present.reduce((sum, x) => sum + x.totalUsd, 0);
    const score = total + present.reduce((sum, x) => sum + x.stops, 0) * TRIP.stopPenaltyUsd;
    if (!best || score < best.score) best = { stopover, total, score, complete: !!coupleOut && !!ret, legs };
  }
  return best;
}

export async function buildItineraries(
  s: TripSettings, search: LegSearch, onCity?: (st: Stopover) => void,
): Promise<Itinerary[]> {
  const L = legsFor(s);
  const fixed = (spec: (typeof L)["coupleOut"]) => spec.from as string[];
  const coupleOut = cheapest(await search(fixed(L.coupleOut), L.coupleOut.to as string[], L.coupleOut.dates, L.coupleOut.pax));
  const ret = cheapest(await search(fixed(L.return), L.return.to as string[], L.return.dates, L.return.pax));
  const out: Itinerary[] = [];
  for (const st of enabledStopovers(s)) {
    onCity?.(st);
    const couple = await search(fixed(L.coupleToStop), st.airports, L.coupleToStop.dates, L.coupleToStop.pax);
    const family = couple.length && s.familyPax > 0
      ? await search(fixed(L.familyToStop), st.airports, L.familyToStop.dates, L.familyToStop.pax) : [];
    const toClj = couple.length && (family.length || s.familyPax === 0)
      ? await search(st.airports, L.stopToClj.to as string[], L.stopToClj.dates, L.stopToClj.pax) : [];
    const it = combine(s, st, coupleOut, ret, couple, family, toClj);
    if (it) out.push(it);
  }
  return out.sort((a, b) => a.score - b.score);
}
