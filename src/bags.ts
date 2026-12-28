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
export function optionsFor(p: AirlinePolicy): Option[] {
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
      out.push({ bags: picked.map((u) => u.kg), min, max, est: picked.reduce((s, u) => s + estimate(u) + u.extra, 0), booking: picked.filter((u) => u.perBookingMax).length, label: picked.map((u) => u.label) });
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

// ---------------------------------------------------------------- trip
export interface BagPeople { kg: number[]; trolley: boolean[]; share: boolean }
export interface TripBags { legs: LegPlan[]; min: number; max: number | null; est: number; unknown: string[]; tooHeavy: string[] }

/** Plans every flight of the trip; amounts in USD. Airlines with no data are listed, not guessed. */
export function planTrip(data: BagData, legs: { airline: string }[], people: BagPeople): TripBags {
  const usd = (cur: string) => data.usdPer[cur] ?? 1;
  const out: LegPlan[] = [];
  const unknown: string[] = [], tooHeavy: string[] = [];
  for (const l of legs) {
    const p = policyFor(data, l.airline);
    if (!p) {
      unknown.push(l.airline);
      out.push({ airline: l.airline, policy: null, perPax: [], min: 0, max: null, est: 0, trolleys: 0, trolleyRange: null, included: false });
      continue;
    }
    const most = maxKgPerPax(p);
    const over = people.share ? people.kg.reduce((s, k) => s + k, 0) > most * people.kg.length : people.kg.some((k) => k > most);
    if (over) {
      tooHeavy.push(p.name);
      out.push({ airline: l.airline, policy: p, perPax: [], min: 0, max: null, est: 0, trolleys: 0, trolleyRange: null, included: false });
      continue;
    }
    const r = planLeg(p, people.kg, people.trolley, people.share);
    const f = usd(p.currency);
    const conv = (o: Option): Option => ({ ...o, min: o.min * f, max: o.max == null ? null : o.max * f, est: o.est * f });
    out.push({ ...r, airline: l.airline, perPax: r.perPax.map(conv), min: r.min * f, max: r.max == null ? null : r.max * f, est: r.est * f, trolleyRange: r.trolleyRange ? { min: (r.trolleyRange.min ?? 0) * f, max: r.trolleyRange.max == null ? null : r.trolleyRange.max * f } : null });
  }
  const ok = out.filter((l) => l.policy && !tooHeavy.includes(l.policy.name));
  return {
    legs: out,
    min: ok.reduce((s, l) => s + l.min, 0),
    max: out.some((l) => !l.policy || tooHeavy.includes(l.policy.name)) ? null : ok.reduce<number | null>((s, l) => add(s, l.max), 0),
    est: ok.reduce((s, l) => s + l.est, 0),
    unknown: [...new Set(unknown)],
    tooHeavy: [...new Set(tooHeavy)],
  };
}

// ---------------------------------------------------------------- AI: retrieval and grounding
/** The rows the AI may use (retrieval for the explanation): only the airlines of this trip. */
export function bagsContext(data: BagData, plan: TripBags, people: BagPeople, lang: "he" | "en"): string {
  const used = [...new Map(plan.legs.filter((l) => l.policy).map((l) => [l.policy!.code, l.policy!])).values()];
  const rows = used.map((p) => ({
    airline: p.name, currency: p.currency, dynamicPrices: p.dynamic, checkedAt: p.checkedAt, source: p.source,
    free: p.free[lang], trolley: p.trolley, tiers: p.tiers, packages: p.packages, extraWeight: p.extraWeight, includedByFare: p.includedByFare, notes: p.notes[lang],
  }));
  const result = plan.legs.map((l) => ({ airline: l.airline, perTraveller: l.perPax.map((o) => o.bags), usdLow: round(l.min), usdHigh: l.max == null ? null : round(l.max), usdEstimate: round(l.est), trolleys: l.trolleys }));
  return JSON.stringify({ travellersKg: people.kg, sharing: people.share, policies: rows, computedPlan: result, totalUsd: { low: round(plan.min), high: plan.max == null ? null : round(plan.max), estimate: round(plan.est) } });
}
const round = (v: number) => Math.round(v);

export function bagsPrompt(context: string, lang: "he" | "en"): { system: string; user: string } {
  return {
    system: [
      "You are an experienced travel agent explaining a luggage plan to a traveller.",
      "Use ONLY the facts in the JSON you are given (the airlines' rules and the computed plan). Do not add prices, weights or rules that are not in it, and do not change the plan.",
      "Explain in 3–5 short sentences: what to buy on each flight, why it is the cheapest way, one money-saving tip from the notes, and that low-cost prices are a range and the price at booking is final.",
      `Write in ${lang === "he" ? "Hebrew" : "English"}. Answer with JSON only: {"text":"..."}`,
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
