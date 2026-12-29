// Bags: the cheapest way to take the luggage each traveller needs, per flight, from each airline's
// rules and prices (data/bags.json, refreshed weekly and approved by the admin).
// The arithmetic is plain code so it can be checked; the AI only explains the result, from the
// same rows (see bagsContext and groundedText).
import bundled from "../data/bags.json";

export interface Range { min: number | null; max: number | null }
export interface Tier extends Range { kg: number; perPaxMax?: number; perBookingMax?: number }
export interface Package extends Range { bags: number[]; en?: string; he?: string }
export interface AirlinePolicy {
  code: string;
  name: string;
  aliases: string[];
  currency: "USD" | "EUR" | "GBP";
  dynamic: boolean;
  source: string;
  priceSource?: string;
  checkedAt: string;
  status: "reviewed" | "secondary" | "press" | "auto";
  free: { en: string; he: string };
  trolley: ({ en: string; he: string; priceSource?: string } & Range) | null;
  includedByFare?: Record<string, number[]>;
  maxPiecesPerPax: number;
  tiers?: Tier[];
  packages?: Package[];
  extraWeight?: { stepKg: number; price: number; maxKg: Record<string, number> };
  excessPerKg?: number;
  notes: { en: string[]; he: string[] };
}
export interface BagData { version: string; usdPer: Record<string, number>; ratesDate: string; airlines: AirlinePolicy[] }

export const BUNDLED = bundled as unknown as BagData;

/** The newer of the bundled data and the copy on the server (the server copy is refreshed weekly). */
export const newer = (a: BagData, b: BagData | null | undefined) => (b && Array.isArray(b.airlines) && b.version > a.version ? b : a);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]+/g, " ").trim();
/** The policy for an airline as the flight results name it ("Wizz Air", "WIZZ AIR UK", "El Al"). */
export function policyFor(data: BagData, airline: string): AirlinePolicy | undefined {
  const n = norm(airline);
  return data.airlines.find((a) => a.code.toLowerCase() === n || a.aliases.some((x) => norm(x) === n))
    ?? data.airlines.find((a) => a.aliases.some((x) => n.startsWith(norm(x) + " ")));
}

// ---------------------------------------------------------------- prices
/** One number to compare options by: the middle of the range, or its only known end. */
export const estimate = (r: Range) => (r.min != null && r.max != null ? (r.min + r.max) / 2 : r.min ?? r.max ?? 0);

/** One way a single traveller can buy bags on one flight. */
export interface Option {
  bags: number[]; // kg per bag
  min: number; // sum of known lows (an unknown low counts as the high)
  max: number | null; // null when some high is unknown
  est: number;
  booking: number; // pieces limited per booking (Ryanair 23 kg)
  label: string[];
}

const add = (a: number | null, b: number | null) => (a == null || b == null ? null : a + b);

/** Every way one traveller can buy bags (none included), up to the airline's limits. */
const optCache = new WeakMap<AirlinePolicy, Option[]>();
export function optionsFor(p: AirlinePolicy): Option[] {
  const hit = optCache.get(p);
  if (hit) return hit;
  const out = allOptions(p);
  optCache.set(p, out);
  return out;
}
/**
 * A heavier bag never costs less than a lighter one: an unknown high price is taken as at least the
 * highest known price of a lighter bag, so a bag with an unpublished top doesn't look cheaper.
 */
export function tierEstimate(p: AirlinePolicy, t: Tier): number {
  if (t.max != null || t.min == null) return estimate(t);
  const floor = Math.max(0, ...(p.tiers ?? []).filter((x) => x.kg < t.kg && x.max != null).map((x) => x.max!));
  return floor > t.min ? (t.min + floor) / 2 : t.min;
}

function allOptions(p: AirlinePolicy): Option[] {
  const out: Option[] = [{ bags: [], min: 0, max: 0, est: 0, booking: 0, label: [] }];
  for (const pk of p.packages ?? [])
    out.push({ bags: [...pk.bags], min: pk.min ?? pk.max ?? 0, max: pk.max, est: estimate(pk), booking: 0, label: [pk.en ?? pk.bags.map((k) => `${k} kg`).join(" + ")] });
  // À la carte: every multiset of tiers (with extra weight where sold) up to the piece limit.
  const units: (Tier & { tier: number; extra: number; label: string })[] = [];
  (p.tiers ?? []).forEach((t, tier) => {
    units.push({ ...t, tier, extra: 0, label: `${t.kg} kg` });
    const top = p.extraWeight?.maxKg[String(t.kg)];
    if (p.extraWeight && top)
      for (let kg = t.kg + p.extraWeight.stepKg, k = 1; kg <= top; kg += p.extraWeight.stepKg, k++)
        units.push({ ...t, tier, kg, extra: k * p.extraWeight.price, label: `${t.kg} kg + ${kg - t.kg} kg` });
  });
  const walk = (from: number, picked: typeof units) => {
    if (picked.length) {
      const min = picked.reduce((s, u) => s + (u.min ?? u.max ?? 0) + u.extra, 0);
      const max = picked.reduce<number | null>((s, u) => add(s, u.max == null ? null : u.max + u.extra), 0);
      out.push({ bags: picked.map((u) => u.kg), min, max, est: picked.reduce((s, u) => s + tierEstimate(p, p.tiers![u.tier]) + u.extra, 0), booking: picked.filter((u) => u.perBookingMax).length, label: picked.map((u) => u.label) });
    }
    if (picked.length >= p.maxPiecesPerPax) return;
    for (let i = from; i < units.length; i++) {
      const u = units[i];
      if (u.perPaxMax != null && picked.filter((x) => x.tier === u.tier).length >= u.perPaxMax) continue;
      if (u.perBookingMax != null && picked.some((x) => x.tier === u.tier)) continue;
      walk(i, [...picked, u]);
    }
  };
  walk(0, []);
  return out;
}

export const capacity = (o: Option) => o.bags.reduce((s, k) => s + k, 0);
/** Can these bags hold these travellers' luggage? Each traveller's luggage may be split across bags. */
export const holds = (bags: number[], kg: number) => bags.reduce((s, k) => s + k, 0) >= kg;

export interface LegPlan {
  airline: string;
  policy: AirlinePolicy | null;
  perPax: Option[]; // what each traveller buys, in traveller order
  min: number;
  max: number | null;
  est: number;
  trolleys: number;
  trolleyRange: Range | null;
  included: boolean; // the fare may include bags (El Al Classic/Flex)
}

/**
 * The cheapest bags for one flight. kg[i] = checked luggage of traveller i.
 * share = travellers may pack into each other's bags (one family pool); otherwise each needs his own.
 */
export function planLeg(p: AirlinePolicy, kg: number[], trolley: boolean[], share: boolean): Omit<LegPlan, "airline"> {
  const opts = optionsFor(p);
  const n = kg.length;
  const need = kg.reduce((s, k) => s + Math.max(0, k), 0);
  const pick = share && n > 1 ? pool(opts, n, need) : own(opts, kg);
  const trolleys = trolley.filter(Boolean).length;
  const tr = p.trolley;
  const tMin = tr ? (tr.min ?? tr.max ?? 0) * trolleys : 0, tMax = tr ? (tr.max == null ? null : tr.max * trolleys) : 0;
  const tEst = tr ? estimate(tr) * trolleys : 0;
  return {
    policy: p,
    perPax: pick,
    min: pick.reduce((s, o) => s + o.min, 0) + tMin,
    max: pick.reduce<number | null>((s, o) => add(s, o.max), tMax),
    est: pick.reduce((s, o) => s + o.est, 0) + tEst,
    trolleys,
    trolleyRange: tr && trolleys ? { min: tMin, max: tMax } : null,
    included: !!p.includedByFare,
  };
}


/** Exact: one option per traveller, together holding `need` kg, at most one per-booking piece, cheapest. */
function pool(opts: Option[], n: number, need: number): Option[] {
  type Cell = { est: number; pick: Option[] } | null;
  const cap = Math.max(need, 0);
  const clamp = (c: number) => Math.min(c, cap);
  // dp[booking][kg] after i travellers
  let dp: Cell[][] = [Array(cap + 1).fill(null), Array(cap + 1).fill(null)];
  dp[0][0] = { est: 0, pick: [] };
  for (let i = 0; i < n; i++) {
    const next: Cell[][] = [Array(cap + 1).fill(null), Array(cap + 1).fill(null)];
    for (let b = 0; b < 2; b++)
      for (let k = 0; k <= cap; k++) {
        const cur = dp[b][k];
        if (!cur) continue;
        for (const o of opts) {
          const nb = b + o.booking;
          if (nb > 1) continue;
          const nk = clamp(k + capacity(o));
          const est = cur.est + o.est;
          const c = next[nb][nk];
          if (!c || est < c.est - 1e-9 || (Math.abs(est - c.est) < 1e-9 && pieces(cur.pick) + o.bags.length < pieces(c.pick))) next[nb][nk] = { est, pick: [...cur.pick, o] };
        }
      }
    dp = next;
  }
  const a = dp[0][cap], b = dp[1][cap];
  const best = !a ? b : !b ? a : b.est < a.est ? b : a;
  if (!best) throw new Error("bags: no way to carry this weight");
  // Who carries what is up to the family; list the bigger purchases first.
  return [...best.pick].sort((x, y) => capacity(y) - capacity(x));
}
/** Exact: each traveller's own bags hold his own luggage, at most one per-booking piece, cheapest. */
function own(opts: Option[], kg: number[]): Option[] {
  type Cell = { est: number; pick: Option[] } | null;
  let dp: Cell[] = [{ est: 0, pick: [] }, null];
  for (const k of kg) {
    const next: Cell[] = [null, null];
    for (let b = 0; b < 2; b++) {
      const cur = dp[b];
      if (!cur) continue;
      for (const o of opts) {
        if (capacity(o) < k || b + o.booking > 1) continue;
        const nb = b + o.booking, est = cur.est + o.est, c = next[nb];
        if (!c || est < c.est - 1e-9 || (Math.abs(est - c.est) < 1e-9 && pieces(cur.pick) + o.bags.length < pieces(c.pick))) next[nb] = { est, pick: [...cur.pick, o] };
      }
    }
    dp = next;
  }
  const best = !dp[0] ? dp[1] : !dp[1] ? dp[0] : dp[1].est < dp[0].est ? dp[1] : dp[0];
  if (!best) throw new Error("bags: no way to carry this weight");
  return best.pick;
}
const pieces = (l: Option[]) => l.reduce((s, o) => s + o.bags.length, 0);

/** The most one traveller can check on this airline (so the screen can say when it's too much). */
export const maxKgPerPax = (p: AirlinePolicy) => Math.max(0, ...optionsFor(p).map(capacity));

// ---------------------------------------------------------------- whole holiday
// A suitcase is a physical thing: it flies on every flight of whoever carries it, and each flight
// has its own airline and rules. So the plan chooses the suitcases themselves (how many, how heavy)
// for each "unit" of travellers who fly the same flights, then buys the cheapest allowance for those
// suitcases on every flight. Different groups can't share a suitcase, even on a flight they share.

export interface HolidayLeg { label: string; airline: string; date: string; groups: string[]; stops?: number; airlines?: string[] }
export interface Traveller { group: string; kg: number; trolley: boolean }
export interface UnitPlan {
  name: string; // the group, or "group · traveller n" when each packs alone
  group: string;
  travellers: number[]; // indexes into the traveller list
  kg: number;
  bags: number[]; // the suitcases to take, heaviest first (max weight of each)
  cap: number; // the heaviest suitcase that every one of its flights takes
  capBy: string | null; // the airline that sets that limit (when under 32 kg)
  est: number; min: number; max: number | null; // USD, all its flights
  ok: boolean; // false: no way to take this much on its flights
  known: boolean; // false: none of its flights is an airline we have rules for (nothing was worked out)
}
export interface LegBuy { unit: string; options: Option[]; est: number; min: number; max: number | null }
export interface HolidayLegPlan {
  leg: HolidayLeg;
  policy: AirlinePolicy | null;
  buys: LegBuy[];
  trolleys: number;
  trolleyRange: Range | null;
  est: number; min: number; max: number | null; // USD
  included: boolean;
}
export interface HolidayPlan { units: UnitPlan[]; legs: HolidayLegPlan[]; est: number; min: number; max: number | null; unknown: string[]; tooHeavy: string[] }

const INF = Number.POSITIVE_INFINITY;
type Priced = { est: number; min: number; max: number | null; buys: Option[] };
const NONE: Priced = { est: INF, min: INF, max: null, buys: [] };

/** Every weight the airline sells a bag at (tiers, extra-weight steps, packs). */
function soldKg(p: AirlinePolicy): number[] {
  const kg = new Set<number>();
  for (const o of optionsFor(p)) for (const k of o.bags) kg.add(k);
  return [...kg].sort((a, b) => a - b);
}

/** Do these suitcases fit these bought slots (each suitcase into a slot at least as heavy)? */
const fits = (bags: number[], slots: number[]) => {
  const b = [...bags].sort((x, y) => y - x), s = [...slots].sort((x, y) => y - x);
  return b.length === s.length && b.every((k, i) => k <= s[i]);
};

/** Distinct sub-multisets of size k of a sorted (desc) list. */
function subsets(list: number[], k: number): number[][] {
  const out: number[][] = [];
  const rec = (from: number, pick: number[]) => {
    if (pick.length === k) return void out.push(pick);
    for (let i = from; i < list.length; i++) {
      if (i > from && list[i] === list[i - 1]) continue;
      rec(i + 1, [...pick, list[i]]);
    }
  };
  rec(0, []);
  return out;
}
const minus = (list: number[], take: number[]) => {
  const r = [...list];
  for (const k of take) r.splice(r.indexOf(k), 1);
  return r;
};

/**
 * Cheapest allowance for these suitcases on one airline, carried by n travellers (each buys his own
 * pieces, within the airline's per-traveller and per-booking limits). Prices in USD.
 */
function legCost(p: AirlinePolicy, usd: number, bags: number[], n: number, memo: Map<string, Priced>): Priced {
  if (!p.packages?.length) return tierCost(p, usd, bags, n, memo);
  const opts = new Map<string, Option>();
  for (const o of optionsFor(p)) {
    if (!o.bags.length) continue;
    const key = `${[...o.bags].sort((a, b) => b - a).join(",")}|${o.booking}`;
    const was = opts.get(key);
    if (!was || o.est < was.est) opts.set(key, o);
  }
  const list = [...opts.values()];
  const go = (rem: number[], left: number, booking: number): Priced => {
    if (!rem.length) return { est: 0, min: 0, max: 0, buys: [] };
    if (!left) return NONE;
    const key = `${p.code}|${rem.join(",")}|${left}|${booking}`;
    const hit = memo.get(key);
    if (hit) return hit;
    let best: Priced = NONE;
    const skip = go(rem, left - 1, booking); // this traveller carries none of these
    if (skip.est < best.est) best = skip;
    for (const o of list) {
      if (booking + o.booking > 1 || o.bags.length > rem.length) continue;
      for (const take of subsets(rem, o.bags.length)) {
        if (!fits(take, o.bags)) continue;
        const rest = go(minus(rem, take), left - 1, booking + o.booking);
        const est = rest.est + o.est * usd;
        if (est < best.est - 1e-9 || (Math.abs(est - best.est) < 1e-9 && rest.buys.length + 1 < best.buys.length))
          best = { est, min: rest.min + o.min * usd, max: rest.max == null || o.max == null ? null : rest.max + o.max * usd, buys: [{ ...o, min: o.min * usd, max: o.max == null ? null : o.max * usd, est: o.est * usd }, ...rest.buys] };
      }
    }
    memo.set(key, best);
    return best;
  };
  return go([...bags].sort((a, b) => b - a), n, 0);
}

/** A bag bought à la carte: one tier (with any extra weight), priced per piece. */
interface Unit1 { kg: number; tier: number; est: number; min: number; max: number | null; perPaxMax?: number; perBookingMax?: number; label: string }
const unitCache = new WeakMap<AirlinePolicy, Unit1[]>();
function unitsOf(p: AirlinePolicy): Unit1[] {
  const hit = unitCache.get(p);
  if (hit) return hit;
  const out: Unit1[] = [];
  (p.tiers ?? []).forEach((t, tier) => {
    const base = { tier, perPaxMax: t.perPaxMax, perBookingMax: t.perBookingMax };
    const e = tierEstimate(p, t);
    out.push({ ...base, kg: t.kg, est: e, min: t.min ?? t.max ?? 0, max: t.max, label: `${t.kg} kg` });
    const top = p.extraWeight?.maxKg[String(t.kg)];
    if (p.extraWeight && top)
      for (let kg = t.kg + p.extraWeight.stepKg, k = 1; kg <= top; kg += p.extraWeight.stepKg, k++) {
        const x = k * p.extraWeight.price;
        out.push({ ...base, kg, est: e + x, min: (t.min ?? t.max ?? 0) + x, max: t.max == null ? null : t.max + x, label: `${t.kg} kg + ${kg - t.kg} kg` });
      }
  });
  unitCache.set(p, out);
  return out;
}

/**
 * À-la-carte airlines (no packs): each suitcase gets the cheapest piece that takes its weight,
 * within the limits: pieces per traveller, pieces of a tier per traveller (Wizz 10 kg) and per
 * booking (Ryanair 23 kg). With only those limits, any counts within n × limit can be handed out
 * to the travellers, so the pieces are chosen first and handed out after.
 */
function tierCost(p: AirlinePolicy, usd: number, bags: number[], n: number, memo: Map<string, Priced>): Priced {
  const sorted = [...bags].sort((a, b) => b - a);
  const key = `t|${p.code}|${sorted.join(",")}|${n}`;
  const hit = memo.get(key);
  if (hit) return hit;
  if (!sorted.length) return { est: 0, min: 0, max: 0, buys: [] };
  if (sorted.length > n * p.maxPiecesPerPax) return NONE;
  const units = unitsOf(p);
  const capped = [...new Set(units.filter((u) => u.perPaxMax != null || u.perBookingMax != null).map((u) => u.tier))];
  const limit = (tier: number) => {
    const u = units.find((x) => x.tier === tier)!;
    return Math.min(u.perPaxMax != null ? u.perPaxMax * n : Infinity, u.perBookingMax ?? Infinity);
  };
  // dp over suitcases; state = pieces used of each capped tier
  type Cell = { est: number; pick: Unit1[] };
  let dp = new Map<string, Cell>([[capped.map(() => 0).join(","), { est: 0, pick: [] }]]);
  for (const w of sorted) {
    const next = new Map<string, Cell>();
    for (const [st, cell] of dp) {
      const used = st.split(",").filter(Boolean).map(Number);
      for (const u of units) {
        if (u.kg < w) continue;
        const ci = capped.indexOf(u.tier);
        const nu = [...used];
        if (ci >= 0) { nu[ci]++; if (nu[ci] > limit(u.tier)) continue; }
        const k = nu.join(","), est = cell.est + u.est;
        const was = next.get(k);
        if (!was || est < was.est - 1e-9) next.set(k, { est, pick: [...cell.pick, u] });
      }
    }
    dp = next;
  }
  let best: Cell | null = null;
  for (const c of dp.values()) if (!best || c.est < best.est - 1e-9) best = c;
  if (!best) { memo.set(key, NONE); return NONE; }
  // Hand the pieces out: capped ones first, one per traveller, then the rest up to the limit.
  const per: Unit1[][] = Array.from({ length: n }, () => []);
  const order = [...best.pick].sort((a, b) => Number(capped.includes(b.tier)) - Number(capped.includes(a.tier)));
  for (const u of order) {
    const i = per.findIndex((l) => l.length < p.maxPiecesPerPax && (u.perPaxMax == null || l.filter((x) => x.tier === u.tier).length < u.perPaxMax));
    per[i < 0 ? 0 : i].push(u);
  }
  const buys: Option[] = per.filter((l) => l.length).map((l) => ({
    bags: l.map((u) => u.kg), label: l.map((u) => u.label), booking: l.filter((u) => u.perBookingMax != null).length,
    est: l.reduce((s, u) => s + u.est, 0) * usd, min: l.reduce((s, u) => s + u.min, 0) * usd,
    max: l.reduce<number | null>((s, u) => (s == null || u.max == null ? null : s + u.max), 0) == null ? null : l.reduce((s, u) => s + (u.max ?? 0), 0) * usd,
  }));
  const r: Priced = { est: best.est * usd, min: buys.reduce((s, o) => s + o.min, 0), max: buys.some((o) => o.max == null) ? null : buys.reduce((s, o) => s + o.max!, 0), buys };
  memo.set(key, r);
  return r;
}

/**
 * Suitcase sets worth checking for `kg` of luggage: weights only at the airlines' limits (a suitcase
 * costs the same up to its limit), at most `most` suitcases, and no waste (dropping or shrinking any
 * suitcase would leave luggage behind).
 */
export function suitcaseSets(kg: number, weights: number[], most: number): number[][] {
  if (kg <= 0) return [[]];
  const w = [...new Set(weights)].sort((a, b) => b - a);
  const out: number[][] = [];
  const rec = (from: number, pick: number[], sum: number) => {
    if (sum >= kg) {
      const lowest = pick[pick.length - 1];
      const smaller = w.find((x) => x < lowest) ?? 0; // shrink the lightest one step: still enough?
      if (sum - lowest + smaller < kg) out.push(pick);
      return;
    }
    if (pick.length >= most) return;
    for (let i = from; i < w.length; i++) rec(i, [...pick, w[i]], sum + w[i]);
  };
  rec(0, [], 0);
  return out;
}

/** The whole holiday: suitcases per unit and what to buy on every flight; amounts in USD. */
export function planHoliday(data: BagData, legs: HolidayLeg[], travellers: Traveller[], share: boolean): HolidayPlan {
  const pol = legs.map((l) => policyFor(data, l.airline) ?? null);
  const usd = (p: AirlinePolicy) => data.usdPer[p.currency] ?? 1;
  const groups = [...new Set(travellers.map((t) => t.group))];
  const units = groups.flatMap((g) => {
    const idx = travellers.map((t, i) => (t.group === g ? i : -1)).filter((i) => i >= 0);
    return share ? [{ name: g, group: g, travellers: idx }] : idx.map((i, j) => ({ name: groups.length > 1 ? `${g} · ${j + 1}` : String(j + 1), group: g, travellers: [i] }));
  });
  const memo = new Map<string, Priced>();
  const unitPlans: UnitPlan[] = [];
  const buysByLeg: LegBuy[][] = legs.map(() => []);
  for (const u of units) {
    const kg = u.travellers.reduce((s, i) => s + Math.max(0, travellers[i].kg), 0);
    const mine = legs.map((l, i) => (l.groups.includes(u.group) ? i : -1)).filter((i) => i >= 0 && pol[i]);
    const n = u.travellers.length;
    // The heaviest suitcase every flight takes, and the weights worth checking.
    let cap = 32, capBy: string | null = null;
    for (const i of mine) {
      const top = Math.max(0, ...soldKg(pol[i]!));
      if (top < cap) { cap = top; capBy = pol[i]!.name; }
    }
    const weights = [...new Set(mine.flatMap((i) => soldKg(pol[i]!)))].filter((k) => k <= cap);
    const most = Math.min(...mine.map((i) => pol[i]!.maxPiecesPerPax * n), 30);
    let best: { bags: number[]; est: number; min: number; max: number | null; per: Priced[] } | null = null;
    const sets = mine.length ? suitcaseSets(kg, weights, Number.isFinite(most) ? most : 0) : [[]];
    for (const bags of sets) {
      let est = 0, min = 0, max: number | null = 0;
      const per: Priced[] = [];
      for (const i of mine) {
        const c = legCost(pol[i]!, usd(pol[i]!), bags, n, memo);
        if (!Number.isFinite(c.est)) { est = INF; break; }
        est += c.est; min += c.min; max = max == null || c.max == null ? null : max + c.max;
        per.push(c);
      }
      if (!Number.isFinite(est)) continue;
      if (!best || est < best.est - 1e-9 || (Math.abs(est - best.est) < 1e-9 && bags.length < best.bags.length)) best = { bags, est, min, max, per };
    }
    unitPlans.push({ name: u.name, group: u.group, travellers: u.travellers, kg, bags: best?.bags ?? [], cap, capBy: cap < 32 ? capBy : null, est: best?.est ?? 0, min: best?.min ?? 0, max: best ? best.max : null, ok: !!best, known: mine.length > 0 });
    if (best) mine.forEach((legIdx, j) => buysByLeg[legIdx].push({ unit: u.name, options: best!.per[j].buys, est: best!.per[j].est, min: best!.per[j].min, max: best!.per[j].max }));
  }
  const legPlans: HolidayLegPlan[] = legs.map((l, i) => {
    const p = pol[i];
    const on = travellers.filter((t) => l.groups.includes(t.group));
    const trolleys = p ? on.filter((t) => t.trolley).length : 0;
    const tr = p?.trolley, f = p ? usd(p) : 1;
    const trolleyRange = tr && trolleys ? { min: (tr.min ?? tr.max ?? 0) * trolleys * f, max: tr.max == null ? null : tr.max * trolleys * f } : null;
    const tEst = tr && trolleys ? estimate(tr) * trolleys * f : 0;
    const buys = buysByLeg[i];
    return {
      leg: l, policy: p, buys, trolleys, trolleyRange, included: !!p?.includedByFare,
      est: buys.reduce((s, b) => s + b.est, 0) + tEst,
      min: buys.reduce((s, b) => s + b.min, 0) + (trolleyRange?.min ?? 0),
      max: !p ? null : buys.reduce<number | null>((s, b) => add(s, b.max), trolleyRange ? trolleyRange.max : 0),
    };
  });
  const tooHeavy = unitPlans.filter((u) => !u.ok).map((u) => u.name);
  return {
    units: unitPlans,
    legs: legPlans,
    est: legPlans.reduce((s, l) => s + l.est, 0),
    min: legPlans.reduce((s, l) => s + l.min, 0),
    max: legPlans.some((l) => !l.policy) || tooHeavy.length ? null : legPlans.reduce<number | null>((s, l) => add(s, l.max), 0),
    unknown: [...new Set(legs.filter((_, i) => !pol[i]).map((l) => l.airline))],
    tooHeavy,
  };
}

// ---------------------------------------------------------------- AI: retrieval and grounding
/** The rows the AI may use (retrieval for the explanation): only the airlines of this holiday. */
export function bagsContext(plan: HolidayPlan, lang: "he" | "en"): string {
  const used = [...new Map(plan.legs.filter((l) => l.policy).map((l) => [l.policy!.code, l.policy!])).values()];
  const rows = used.map((p) => ({
    airline: p.name, currency: p.currency, dynamicPrices: p.dynamic, checkedAt: p.checkedAt, source: p.source,
    free: p.free[lang], trolley: p.trolley, tiers: p.tiers, packages: p.packages, extraWeight: p.extraWeight, includedByFare: p.includedByFare, notes: p.notes[lang],
  }));
  // "*" is the one group of a plain trip: say "all travellers", so the AI doesn't write "group *".
  const who = (name: string) => name === "*" ? (lang === "he" ? "כל הנוסעים" : "all travellers") : name.replace(/^\* · /, lang === "he" ? "נוסע " : "traveller ");
  const suitcases = plan.units.filter((u) => u.known).map((u) => ({ who: who(u.name), luggageKg: u.kg, suitcasesKg: u.bags, heaviestAllowedKg: u.cap, limitedBy: u.capBy, usdEstimate: round(u.est) }));
  const flights = plan.legs.map((l) => ({
    flight: l.leg.label, airline: l.leg.airline, rulesKnown: !!l.policy, stops: l.leg.stops ?? 0, groups: l.leg.groups.map(who),
    buy: l.buys.map((b) => ({ who: who(b.unit), bought: b.options.map((o) => o.bags) })), usdLow: round(l.min), usdHigh: l.max == null ? null : round(l.max), usdEstimate: round(l.est), trolleys: l.trolleys,
  }));
  return JSON.stringify({ policies: rows, suitcases, flights, airlinesWithoutData: plan.unknown, totalUsd: { low: round(plan.min), high: plan.max == null ? null : round(plan.max), estimate: round(plan.est) } });
}
const round = (v: number) => Math.round(v);

export function bagsPrompt(context: string, lang: "he" | "en"): { system: string; user: string } {
  return {
    system: [
      "You are an experienced travel agent explaining a luggage plan for a whole holiday to a traveller.",
      "Use ONLY the facts in the JSON you are given (the airlines' rules and the computed plan). Do not add prices, weights or rules that are not in it, and do not change the plan.",
      "Explain in 3–6 short sentences: which suitcases each group takes and why (the heaviest suitcase every flight allows), what to buy on each flight, one money-saving tip from the notes, and that low-cost prices are a range and the price at booking is final.",
      "Write for a traveller: never write the JSON's field names or code words (such as heaviestAllowedKg, buy, rulesKnown, usdEstimate). For airlines listed in airlinesWithoutData, say plainly that their baggage rules aren't known here and to check the airline's site; never invent a plan or a price for them. For a flight with stops, the bag is bought once for the whole ticket.",
      `Write in ${lang === "he" ? "Hebrew" : "English"}. Answer with JSON only: {"text":"..."}`,
      ...(lang === "he" ? ["Correct Hebrew grammar: numbers agree with the noun's gender (שתי מזוודות, שני נוסעים, מזוודה אחת, שלוש טיסות, שלושה תיקים)."] : []),
    ].join(" "),
    user: context,
  };
}

/**
 * Grounding check: every number in the AI's text must appear in the rows it was given (or be a
 * small count). An answer that brings its own numbers is not shown.
 */
export function groundedText(answer: string, context: string): string | null {
  let text = answer;
  // An answer that quotes the data's field names (heaviestAllowedKg, buy…) read the JSON aloud
  // instead of explaining it: not shown.
  try {
    const keys = new Set<string>(["heaviestAllowedKg", "suitcasesKg", "luggageKg", "limitedBy", "usdEstimate", "usdLow", "usdHigh", "rulesKnown", "airlinesWithoutData", "totalUsd", "dynamicPrices", "includedByFare", "extraWeight", "maxPiecesPerPax", "perPaxMax", "perBookingMax"]);
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); }
    };
    walk(JSON.parse(context));
    const raw = (() => { try { return String(JSON.parse(answer).text ?? answer); } catch { return answer; } })();
    // camelCase names in any answer; plain English names (buy, stops…) only inside a Hebrew answer.
    const hebrew = /[\u05D0-\u05EA]/.test(raw);
    for (const k of keys)
      if (k.length >= 3 && (/[a-z][A-Z]/.test(k) || hebrew) && new RegExp(`(^|[^A-Za-z])${k}([^A-Za-z]|$)`).test(raw)) return null;
  } catch {
    /* context is not JSON: only the number check applies */
  }
  try {
    const j = JSON.parse(answer);
    if (typeof j.text === "string") text = j.text;
  } catch {
    /* plain text */
  }
  const allowed = new Set((context.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  const nums = (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));
  const bad = nums.filter((n) => n > 9 && !allowed.has(n) && !allowed.has(Math.round(n)));
  return text.trim() && !bad.length ? text.trim() : null;
}

/** Days since the airline's row was checked (the screen marks rows older than 30 days). */
export const ageDays = (p: AirlinePolicy, today: string) => Math.round((Date.parse(today) - Date.parse(p.checkedAt)) / 86_400_000);
