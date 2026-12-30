// Multi-group trips: any number of groups start from their own homes (optionally via a
// first city, e.g. for a concert), meet in a hub city, fly on together to the destination,
// and fly home. The planner tries every hub, totals each one, and explains every rejection.
import { AIRPORTS, airport } from "./airports";
import { addDays, dateRange, TRIP } from "./trip";
import type { Offer, Stopover } from "./types";

export interface Group {
  id: string;
  name: string;
  adults: number;
  childAges: number[]; // children's ages; they take a seat like adults, hotels may treat them differently
  home: string; // airport codes, comma separated
  via: string; // optional first city (codes); empty = straight to the hub
  viaDate: string; // flight home -> first city
  viaEvent: string; // optional event in the first city
  viaEventDate: string;
}

export interface MultiTrip {
  groups: Group[];
  dest: string; // codes
  meetFrom: string; // first day groups may fly to the hub
  meetTo: string; // last day
  meetDaysMin: number; // days in the hub before the shared flight
  meetDaysMax: number;
  destBy: string; // latest arrival at the destination, YYYY-MM-DDTHH:MM
  returnFrom: string; // fly home no earlier than
  returnTo: string; // ...and no later than
  hubs: string[]; // ids (first airport) of the chosen built-in hubs
  extraHubs: string; // more hub airports typed by the user
  autoHubs: boolean; // also try a wider list of European hubs
  hubDirect: boolean; // flights into and out of the hub must be direct
  destEvent: string; // optional event at the destination
  aiHubs?: string; // meeting cities suggested by Smart routes (AI), priced like the others
}

export type LegKind = "via" | "toHub" | "toDest" | "home";
export const KIND_SLOT: Record<LegKind, number> = { via: 1, toHub: 2, toDest: 4, home: 5 };

export interface PlanLeg {
  key: string;
  kind: LegKind;
  groups: string[]; // group names on this leg
  from: string[];
  to: string[];
  pax: number;
  offer: Offer | null;
}

export interface Plan {
  hub: Stopover;
  total: number;
  score: number;
  complete: boolean;
  legs: PlanLeg[];
}

export interface Rejection {
  hub: Stopover;
  reason: "noToDest" | "lateToDest" | "noToHub" | "noDates" | "screened" | "screenedNoData";
  vars: Record<string, string>;
}

export const paxOf = (g: Group) => g.adults + g.childAges.length;
export const totalPax = (t: MultiTrip) => t.groups.reduce((s, g) => s + paxOf(g), 0);
export const codeList = (s: string) => s.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c));

const cityOf = (code: string): Stopover => {
  const a = airport(code);
  const sameCity = a ? AIRPORTS.filter((x) => x.city.en === a.city.en).map((x) => x.code) : [code];
  return { he: a?.city.he ?? code, en: a?.city.en ?? code, airports: sameCity };
};

export const BUILTIN_HUBS: Stopover[] = ["OTP", "MXP", "FCO", "BUD", "VIE", "ATH", "LCA"].map(cityOf);

/** Wider list tried when "also try other European cities" is on. */
const AUTO_HUB_CODES = ["WAW", "KRK", "PRG", "SOF", "BEG", "IST", "MUC", "FRA", "BER", "AMS", "ZAG", "TIA", "SKG", "LTN", "BCN", "CIA"];

export function hubsFor(t: MultiTrip): Stopover[] {
  const exclude = new Set([...codeList(t.dest), ...t.groups.flatMap((g) => codeList(g.home))]);
  const out: Stopover[] = [];
  const seen = new Set<string>();
  const add = (s: Stopover) => {
    const air = s.airports.filter((a) => !exclude.has(a));
    if (!air.length || seen.has(s.en)) return;
    seen.add(s.en);
    out.push({ ...s, airports: air });
  };
  BUILTIN_HUBS.filter((h) => t.hubs.includes(h.airports[0])).forEach(add);
  codeList(t.extraHubs).forEach((c) => add(cityOf(c)));
  if (t.autoHubs) AUTO_HUB_CODES.map(cityOf).forEach(add);
  codeList(t.aiHubs ?? "").forEach((c) => add(cityOf(c)));
  return out;
}

export function newGroup(n: number, extra: Partial<Group> = {}): Group {
  return { id: Math.random().toString(36).slice(2, 8), name: `Group ${n}`, adults: 2, childAges: [], home: "TLV", via: "", viaDate: "", viaEvent: "", viaEventDate: "", ...extra };
}

export function defaultMulti(): MultiTrip {
  return {
    groups: [
      newGroup(1, { name: "Couple", via: "LTN,LGW,STN,LHR", viaDate: "2027-07-29", viaEvent: "J.Lo", viaEventDate: "2027-07-31" }),
      newGroup(2, { name: "Family", childAges: [17] }),
    ],
    dest: "CLJ", meetFrom: "2027-08-01", meetTo: "2027-08-04", meetDaysMin: 1, meetDaysMax: 2,
    destBy: "2027-08-05T10:00", returnFrom: "2027-08-09", returnTo: "2027-08-09",
    hubs: ["OTP", "MXP", "FCO", "BUD", "VIE", "ATH", "LCA"], extraHubs: "", autoHubs: false, hubDirect: true, destEvent: "UNTOLD",
  };
}

export function validateMulti(t: MultiTrip): string | null {
  if (!t.groups.length) return "errNoGroup";
  for (const g of t.groups) {
    if (!codeList(g.home).length) return "errPlaces";
    if (g.adults < 0 || paxOf(g) < 1 || g.childAges.some((a) => !(a >= 0 && a < 18))) return "errPax";
    if (codeList(g.via).length && (!g.viaDate || g.viaDate >= t.meetFrom)) return "errAfterLondon";
  }
  if (!codeList(t.dest).length) return "errPlaces";
  if (!t.meetFrom || !t.meetTo || !t.destBy || !t.returnFrom || !t.returnTo) return "errMissing";
  if (t.meetTo < t.meetFrom || t.returnTo < t.returnFrom) return "errMeetOrder";
  if (t.destBy.slice(0, 10) <= t.meetFrom) return "errCljOrder";
  if (t.returnFrom <= t.destBy.slice(0, 10)) return "errReturnOrder";
  if (!hubsFor(t).length) return "errNoCity";
  return null;
}

export type LegSearch = (from: string[], to: string[], dates: string[], pax: number) => Promise<Offer[]>;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
const score = (o: Offer) => o.totalUsd + o.stops * TRIP.stopPenaltyUsd;
export function cheapest(offers: Offer[]): Offer | null {
  let best: Offer | null = null;
  for (const o of offers) if (!best || score(o) < score(best)) best = o;
  return best;
}

/** Return legs: one per distinct home, carrying everyone who lives there. */
function homeLegs(t: MultiTrip) {
  const byHome = new Map<string, Group[]>();
  for (const g of t.groups) {
    const k = codeList(g.home).join(",");
    byHome.set(k, [...(byHome.get(k) ?? []), g]);
  }
  return [...byHome].map(([home, gs]) => ({ home: home.split(","), groups: gs }));
}

export interface PlanResult {
  plans: Plan[];
  rejected: Rejection[];
}

/** How many meeting cities get the full live search after the quick Aviasales screen. */
export const SCREEN_KEEP = 6;

/**
 * A quick first look with Aviasales' recent prices (one request per route and month): each meeting
 * city's rough cost (every group to it + the shared flight on). Only the cheapest few go on to the
 * full live search; the rest are listed as skipped. Cities the person added themselves are always
 * searched, and with too little Aviasales data nothing is skipped.
 */
export async function screenHubs(t: MultiTrip, hubs: Stopover[], search: LegSearch, keep = SCREEN_KEEP): Promise<{ kept: Stopover[]; skipped: Rejection[] }> {
  if (hubs.length <= keep) return { kept: hubs, skipped: [] };
  const dest = codeList(t.dest);
  const all = totalPax(t);
  const destLast = t.destBy.slice(0, 10);
  const meet = dateRange(t.meetFrom, t.meetTo);
  const toDestDates = dateRange(addDays(t.meetFrom, t.meetDaysMin), destLast).filter((d) => d <= destLast);
  const mine = new Set([...codeList(t.extraHubs), ...codeList(t.aiHubs ?? "")].map((c) => cityOf(c).en));
  const est = await Promise.all(hubs.map(async (hub) => {
    try {
      const parts = await Promise.all([
        ...t.groups.map(async (g) => cheapest(await search(codeList(g.via).length ? codeList(g.via) : codeList(g.home), hub.airports, meet, paxOf(g)))?.totalUsd),
        (async () => cheapest(await search(hub.airports, dest, toDestDates, all))?.totalUsd)(),
      ]);
      return parts.every((x) => x != null) ? parts.reduce<number>((sum, x) => sum + (x ?? 0), 0) : null;
    } catch {
      return null;
    }
  }));
  const priced = hubs.flatMap((hub, i) => { const e = est[i]; return e == null ? [] : [{ hub, est: e }]; }).sort((a, b) => a.est - b.est);
  if (priced.length < 3) return { kept: hubs, skipped: [] }; // too little data to judge
  const keepSet = new Set([...priced.slice(0, keep).map((x) => x.hub.en), ...hubs.filter((h) => mine.has(h.en)).map((h) => h.en)]);
  const skipped = hubs.filter((h) => !keepSet.has(h.en)).map((hub): Rejection => {
    const e = est[hubs.indexOf(hub)];
    return e == null
      ? { hub, reason: "screenedNoData", vars: { hub: hub.en } }
      : { hub, reason: "screened", vars: { hub: hub.en, est: `$${Math.round(e)}`, n: String(keep) } };
  });
  return { kept: hubs.filter((h) => keepSet.has(h.en)), skipped };
}

export async function planMulti(t: MultiTrip, search: LegSearch, onHub?: (h: Stopover) => void, onHubDone?: (h: Stopover, done: number, total: number) => void, screen?: LegSearch): Promise<PlanResult> {
  const dest = codeList(t.dest);
  const all = totalPax(t);
  const destLast = t.destBy.slice(0, 10);
  const meet = dateRange(t.meetFrom, t.meetTo);
  const toDestDates = dateRange(addDays(t.meetFrom, t.meetDaysMin), destLast).filter((d) => d <= destLast);
  const direct = (o: Offer[]) => (t.hubDirect ? o.filter((x) => x.stops === 0) : o);

  // Legs that don't depend on the hub: home -> first city, and the flights home.
  const viaLegs = await Promise.all(t.groups.map(async (g) => {
    const via = codeList(g.via);
    if (!via.length) return null;
    const offer = cheapest(await search(codeList(g.home), via, [g.viaDate], paxOf(g)));
    return { key: `via-${g.id}`, kind: "via" as const, groups: [g.name], from: codeList(g.home), to: via, pax: paxOf(g), offer };
  }));
  const homes = await Promise.all(homeLegs(t).map(async (h) => {
    const pax = h.groups.reduce((s, g) => s + paxOf(g), 0);
    const offer = cheapest(await search(dest, h.home, dateRange(t.returnFrom, t.returnTo), pax));
    return { key: `home-${h.home.join("")}`, kind: "home" as const, groups: h.groups.map((g) => g.name), from: dest, to: h.home, pax, offer };
  }));

  const plans: Plan[] = [];
  const rejected: Rejection[] = [];
  let hubList = hubsFor(t);
  if (screen) {
    const s = await screenHubs(t, hubList, screen);
    hubList = s.kept;
    rejected.push(...s.skipped);
  }
  let doneHubs = 0;
  await Promise.all(hubList.map((hub) => (async () => {
    onHub?.(hub);
    const hubName = hub.en;
    // 1. The hub must have a flight to the destination landing in time.
    const toDestAll = direct(await search(hub.airports, dest, toDestDates, all));
    if (!toDestAll.length) return rejected.push({ hub, reason: "noToDest", vars: { hub: hubName, dest: dest[0] } });
    const inTime = toDestAll.filter((o) => (o.arrDate && o.arrTime ? `${o.arrDate}T${o.arrTime}` <= t.destBy : o.depDate <= destLast));
    if (!inTime.length) return rejected.push({ hub, reason: "lateToDest", vars: { hub: hubName, dest: dest[0], by: t.destBy.replace("T", " ") } });
    // 2. Every group must reach the hub.
    const toHub = await Promise.all(t.groups.map(async (g) => {
      const from = codeList(g.via).length ? codeList(g.via) : codeList(g.home);
      return { g, from, offers: direct(await search(from, hub.airports, meet, paxOf(g))) };
    }));
    const missing = toHub.find((x) => !x.offers.length);
    if (missing) return rejected.push({ hub, reason: "noToHub", vars: { hub: hubName, group: missing.g.name, from: missing.from[0] } });
    // 3. Dates must line up: everyone arrives meetDaysMin..meetDaysMax days before the shared flight.
    let best: Plan | null = null;
    for (const shared of inTime) {
      const ok = (o: Offer) => {
        const gap = daysBetween(o.depDate, shared.depDate);
        return gap >= t.meetDaysMin && gap <= t.meetDaysMax;
      };
      const picks = toHub.map((x) => ({ x, offer: cheapest(x.offers.filter(ok)) }));
      if (picks.some((p) => !p.offer)) continue;
      const legs: PlanLeg[] = [
        ...viaLegs.filter((v): v is NonNullable<typeof v> => !!v),
        ...picks.map((p) => ({ key: `hub-${p.x.g.id}`, kind: "toHub" as const, groups: [p.x.g.name], from: p.x.from, to: hub.airports, pax: paxOf(p.x.g), offer: p.offer })),
        { key: "dest", kind: "toDest", groups: t.groups.map((g) => g.name), from: hub.airports, to: dest, pax: all, offer: shared },
        ...homes,
      ];
      const present = legs.map((l) => l.offer).filter((o): o is Offer => !!o);
      const total = present.reduce((s, o) => s + o.totalUsd, 0);
      const sc = present.reduce((s, o) => s + score(o), 0);
      if (!best || sc < best.score) best = { hub, total, score: sc, complete: legs.every((l) => !!l.offer), legs };
    }
    if (!best) return rejected.push({ hub, reason: "noDates", vars: { hub: hubName, min: String(t.meetDaysMin), max: String(t.meetDaysMax) } });
    plans.push(best);
  })().finally(() => onHubDone?.(hub, ++doneHubs, hubList.length))));
  plans.sort((a, b) => Number(b.complete) - Number(a.complete) || a.score - b.score);
  return { plans, rejected };
}
