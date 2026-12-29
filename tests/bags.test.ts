// Bags: the plan is checked three ways. (1) Every answer obeys the airline's rules. (2) A brute-force
// search over every possible purchase finds nothing cheaper. (3) Hand-checked cases ("golden"),
// worked out from the airlines' published rules in data/bags.json.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { BUNDLED, bagsContext, bagsPrompt, capacity, estimate, groundedText, newer, optionsFor, planHoliday, planLeg, policyFor, suitcaseSets, type AirlinePolicy, type BagData, type HolidayLeg, type Option, type Traveller } from "../src/bags";

const P = (code: string) => BUNDLED.airlines.find((a) => a.code === code)!;
const bags = (o: Option[]) => o.map((x) => [...x.bags].sort((a, b) => a - b));

/** Every combination of one option per traveller: the slow, obviously-correct answer. */
function bruteForce(p: AirlinePolicy, kg: number[], share: boolean): number {
  const opts = optionsFor(p);
  let best = Infinity;
  const need = kg.reduce((s, k) => s + k, 0);
  const rec = (i: number, picked: Option[]) => {
    if (i === kg.length) {
      if (picked.reduce((s, o) => s + o.booking, 0) > 1) return;
      const ok = share ? picked.reduce((s, o) => s + capacity(o), 0) >= need : picked.every((o, j) => capacity(o) >= kg[j]);
      if (ok) best = Math.min(best, picked.reduce((s, o) => s + o.est, 0));
      return;
    }
    for (const o of opts) rec(i + 1, [...picked, o]);
  };
  rec(0, []);
  return best;
}

/** The airline's rules, checked on a plan. */
function obeysRules(p: AirlinePolicy, kg: number[], share: boolean, perPax: Option[]) {
  expect(perPax).toHaveLength(kg.length);
  for (const o of perPax) {
    expect(o.bags.length).toBeLessThanOrEqual(p.maxPiecesPerPax);
    for (const t of p.tiers ?? []) if (t.perPaxMax != null) expect(o.bags.filter((k) => k === t.kg).length).toBeLessThanOrEqual(t.perPaxMax);
  }
  expect(perPax.reduce((s, o) => s + o.booking, 0)).toBeLessThanOrEqual(1);
  if (share) expect(perPax.reduce((s, o) => s + capacity(o), 0)).toBeGreaterThanOrEqual(kg.reduce((s, k) => s + k, 0));
  else perPax.forEach((o, i) => expect(capacity(o)).toBeGreaterThanOrEqual(kg[i]));
}

describe("the cheapest plan obeys the rules and nothing is cheaper (brute force)", () => {
  const cases: [string, number[]][] = [
    ["W6", [20]], ["W6", [15, 15]], ["W6", [30, 5]], ["W6", [0, 40, 12]],
    ["FR", [23, 23]], ["FR", [10, 31]], ["FR", [8, 0]],
    ["U2", [30]], ["U2", [20, 26]],
    ["LY", [23, 23]], ["LY", [40]],
    ["6H", [46, 10]], ["6H", [30, 23, 0]],
    ["IZ", [50]], ["IZ", [23, 46]],
  ];
  for (const [code, kg] of cases)
    for (const share of [true, false])
      it(`${code} ${kg.join("+")} kg, ${share ? "shared" : "each his own"}`, () => {
        const p = P(code);
        const r = planLeg(p, kg, kg.map(() => false), share);
        obeysRules(p, kg, share, r.perPax);
        if (kg.length <= 2 || optionsFor(p).length < 40) expect(r.est).toBeCloseTo(bruteForce(p, kg, share), 6);
      });
});

describe("golden cases, worked out by hand from the published rules", () => {
  it("Wizz, one traveller, 20 kg: one 20 kg bag (the 10 kg bag is one per traveller)", () => {
    const r = planLeg(P("W6"), [20], [false], true);
    expect(bags(r.perPax)).toEqual([[20]]);
    expect(r.min).toBe(13);
    expect(r.max).toBe(86.5);
  });

  it("Wizz, two travellers with 15 kg each: sharing one 32 kg bag beats two 20 kg bags", () => {
    const shared = planLeg(P("W6"), [15, 15], [false, false], true);
    const own = planLeg(P("W6"), [15, 15], [false, false], false);
    expect(bags(shared.perPax)).toEqual([[32], []]);
    expect(bags(own.perPax)).toEqual([[20], [20]]);
    expect(shared.est).toBeCloseTo((25.5 + 104) / 2);
    expect(own.est).toBeCloseTo(13 + 86.5);
    expect(shared.est).toBeLessThan(own.est);
  });

  it("easyJet, 30 kg: two 15 kg bags are cheaper than a 23 kg bag with extra weight", () => {
    const r = planLeg(P("U2"), [30], [false], true);
    expect(bags(r.perPax)).toEqual([[15, 15]]);
    expect(r.est).toBeCloseTo(6.99 + 35.49);
  });

  it("Ryanair: only one 23 kg bag per booking", () => {
    const r = planLeg(P("FR"), [23, 23], [false, false], true);
    expect(r.perPax.flatMap((o) => o.bags).filter((k) => k === 23).length).toBeLessThanOrEqual(1);
  });

  it("Israir: two 23 kg bags as a pack ($90) instead of $50 + $80", () => {
    const r = planLeg(P("6H"), [46], [false], false);
    expect(bags(r.perPax)).toEqual([[23, 23]]);
    expect(r.est).toBe(90);
  });

  it("Arkia: 50 kg needs three 23 kg bags, $60 + $80 + $100", () => {
    const r = planLeg(P("IZ"), [50], [false], false);
    expect(bags(r.perPax)).toEqual([[23, 23, 23]]);
    expect(r.est).toBe(240);
  });

  it("trolleys are added per traveller who wants one", () => {
    const r = planLeg(P("6H"), [0, 0], [true, true], true);
    expect(r.est).toBe(50);
    expect(r.trolleys).toBe(2);
  });
});

// ---------------------------------------------------------------- whole holiday
const usdOf = (p: AirlinePolicy) => BUNDLED.usdPer[p.currency];
/** Slow and obvious: cheapest allowance for these suitcases on one airline, trying every option
 * for every traveller and every way to hand the suitcases out. */
function bruteLeg(p: AirlinePolicy, bags: number[], n: number): number {
  const opts = optionsFor(p);
  let best = Infinity;
  const pick = (i: number, chosen: Option[]) => {
    if (i === n) {
      if (chosen.reduce((s, o) => s + o.booking, 0) > 1) return;
      // hand suitcase j to traveller who[j]; each traveller's suitcases must fill his slots exactly
      const who = Array(bags.length).fill(0);
      const tryAll = (j: number): boolean => {
        if (j === bags.length) {
          return chosen.every((o, t) => {
            const mine = bags.filter((_, k) => who[k] === t).sort((x, y) => y - x);
            const slots = [...o.bags].sort((x, y) => y - x);
            return mine.length === slots.length && mine.every((k, x) => k <= slots[x]);
          });
        }
        for (let t = 0; t < n; t++) { who[j] = t; if (tryAll(j + 1)) return true; }
        return false;
      };
      if (tryAll(0)) best = Math.min(best, chosen.reduce((s, o) => s + o.est, 0) * usdOf(p));
      return;
    }
    for (const o of opts) pick(i + 1, [...chosen, o]);
  };
  pick(0, []);
  return best;
}
/** Every suitcase set (not only the no-waste ones) on every flight of one unit. */
function bruteHoliday(ps: AirlinePolicy[], kg: number, n: number, maxBags: number): number {
  const weights = [...new Set(ps.flatMap((p) => optionsFor(p).flatMap((o) => o.bags)))].filter((k) => ps.every((p) => optionsFor(p).some((o) => o.bags.some((x) => x >= k))));
  let best = Infinity;
  const rec = (from: number, bags: number[]) => {
    if (bags.reduce((s, k) => s + k, 0) >= kg) {
      const c = ps.reduce((s, p) => s + bruteLeg(p, bags, n), 0);
      best = Math.min(best, c);
    }
    if (bags.length >= maxBags) return;
    for (let i = from; i < weights.length; i++) rec(i, [...bags, weights[i]]);
  };
  rec(0, []);
  return best;
}
const L = (airline: string, groups = ["*"], label = airline): HolidayLeg => ({ label, airline, date: "2027-07-29", groups });
const people = (group: string, ...kg: number[]): Traveller[] => kg.map((k) => ({ group, kg: k, trolley: false }));

describe("whole holiday: the suitcases themselves are chosen for every flight", () => {
  it("Wizz out, Ryanair back: no 26 kg suitcase, because Ryanair takes at most 23 kg", () => {
    const plan = planHoliday(BUNDLED, [L("Wizz Air"), L("Ryanair")], people("*", 26), true);
    const u = plan.units[0];
    expect(u.cap).toBe(23);
    expect(u.capBy).toBe("Ryanair");
    expect(Math.max(...u.bags)).toBeLessThanOrEqual(23);
    expect(u.bags.reduce((s, k) => s + k, 0)).toBeGreaterThanOrEqual(26);
  });

  it("an unpublished top price doesn't make a bag look cheap: a 20 kg suitcase on Ryanair is a 20 kg bag", () => {
    const plan = planHoliday(BUNDLED, [L("Ryanair")], people("*", 20), true);
    expect(plan.legs[0].buys[0].options.map((o) => o.bags)).toEqual([[20]]);
  });

  it("the same suitcases fly every flight, and each flight buys a fitting allowance for them", () => {
    const plan = planHoliday(BUNDLED, [L("Wizz Air"), L("easyJet"), L("Ryanair")], people("*", 18, 22, 9), true);
    const u = plan.units[0];
    for (const l of plan.legs) {
      const slots = l.buys[0].options.flatMap((o) => o.bags).sort((a, b) => b - a);
      const bags = [...u.bags].sort((a, b) => b - a);
      expect(slots.length).toBe(bags.length);
      bags.forEach((k, i) => expect(k).toBeLessThanOrEqual(slots[i]));
      expect(l.buys[0].options.length).toBeLessThanOrEqual(3); // at most one purchase per traveller
    }
  });

  const cases: [string[], number[]][] = [
    [["Wizz Air", "Ryanair"], [26]],
    [["Wizz Air", "Ryanair"], [15, 15]],
    [["easyJet", "Wizz Air"], [30]],
    [["Israir", "Arkia"], [40]],
    [["Ryanair", "Ryanair"], [23, 23]],
    [["El Al", "Wizz Air"], [20, 12]],
  ];
  for (const [airlines, kg] of cases)
    it(`nothing cheaper exists (brute force): ${airlines.join(" + ")}, ${kg.join("+")} kg`, () => {
      const plan = planHoliday(BUNDLED, airlines.map((a) => L(a)), people("*", ...kg), true);
      const ps = airlines.map((a) => policyFor(BUNDLED, a)!);
      const most = Math.min(...ps.map((p) => p.maxPiecesPerPax)) * kg.length;
      expect(plan.est).toBeCloseTo(bruteHoliday(ps, kg.reduce((s, k) => s + k, 0), kg.length, Math.min(most, 6)), 6);
    });

  it("groups: each group packs its own suitcases, even on the flight they share", () => {
    // The couple flies via London on Wizz; the family flies straight; everyone flies on together.
    const legs = [L("Wizz Air", ["Couple"], "Couple: TLV → LTN"), L("Wizz Air", ["Couple"], "Couple: LTN → OTP"), L("Israir", ["Family"], "Family: TLV → OTP"), L("Ryanair", ["Couple", "Family"], "Everyone: OTP → CLJ"), L("Wizz Air", ["Couple", "Family"], "Everyone: CLJ → TLV")];
    const plan = planHoliday(BUNDLED, legs, [...people("Couple", 15, 15), ...people("Family", 20, 20, 10)], true);
    expect(plan.units.map((u) => u.name)).toEqual(["Couple", "Family"]);
    const shared = plan.legs[3];
    expect(shared.buys.map((b) => b.unit)).toEqual(["Couple", "Family"]);
    // The couple's suitcases fly Wizz and Ryanair: none over 23 kg. The family's too (Ryanair, Wizz, Israir).
    for (const u of plan.units) expect(Math.max(0, ...u.bags)).toBeLessThanOrEqual(23);
    expect(plan.legs[2].buys.map((b) => b.unit)).toEqual(["Family"]);
    expect(plan.est).toBeCloseTo(plan.units.reduce((s, u) => s + u.est, 0), 6);
  });

  it("sharing a group's suitcases never costs more than each traveller packing alone", () => {
    const legs = [L("Wizz Air"), L("Ryanair")];
    for (const kg of [[15, 15], [20, 5, 5], [30, 0], [12, 12, 12]]) {
      const together = planHoliday(BUNDLED, legs, people("*", ...kg), true);
      const alone = planHoliday(BUNDLED, legs, people("*", ...kg), false);
      expect(together.est).toBeLessThanOrEqual(alone.est + 1e-9);
    }
  });

  it("an airline without data is named, not guessed; too much luggage is said", () => {
    const p = planHoliday(BUNDLED, [L("LOT"), L("Wizz Air")], people("*", 20), true);
    expect(p.unknown).toEqual(["LOT"]);
    expect(p.max).toBeNull();
    const heavy = planHoliday(BUNDLED, [L("Israir")], people("*", 80), false);
    expect(heavy.tooHeavy).toEqual(["1"]);
  });

  it("dollars: each flight in its airline's currency, converted", () => {
    const p = planHoliday(BUNDLED, [L("easyJet")], people("*", 15), true);
    expect(p.est).toBeCloseTo(((6.99 + 35.49) / 2) * BUNDLED.usdPer.GBP, 6);
  });

  it("suitcase sets: only weights the airlines sell, and no waste", () => {
    const sets = suitcaseSets(30, [10, 20, 26, 32], 3);
    expect(sets).toContainEqual([32]);
    expect(sets).toContainEqual([20, 10]);
    expect(sets).not.toContainEqual([32, 10]); // the 10 kg one is waste
    expect(suitcaseSets(0, [20], 3)).toEqual([[]]);
  });

  it("finds the airline however the results spell it", () => {
    expect(policyFor(BUNDLED, "EL AL")?.code).toBe("LY");
    expect(policyFor(BUNDLED, "easyJet Europe")?.code).toBe("U2");
    expect(policyFor(BUNDLED, "Ryanair Sun")?.code).toBe("FR");
    expect(policyFor(BUNDLED, "LOT")).toBeUndefined();
  });
});

describe("the data source", () => {
  it("every airline row is complete and sensible", () => {
    const codes = new Set<string>();
    for (const a of BUNDLED.airlines) {
      expect(codes.has(a.code)).toBe(false);
      codes.add(a.code);
      expect(a.source).toMatch(/^https:\/\//);
      expect(Number.isNaN(Date.parse(a.checkedAt))).toBe(false);
      expect(BUNDLED.usdPer[a.currency]).toBeGreaterThan(0);
      expect(a.maxPiecesPerPax).toBeGreaterThan(0);
      expect((a.tiers?.length ?? 0) + (a.packages?.length ?? 0)).toBeGreaterThan(0);
      expect(a.notes.en.length).toBe(a.notes.he.length);
      for (const t of a.tiers ?? []) {
        expect(t.min != null || t.max != null).toBe(true);
        if (t.min != null && t.max != null) expect(t.min).toBeLessThanOrEqual(t.max);
        expect(t.kg).toBeLessThanOrEqual(32);
      }
      // A heavier bag never costs less than a lighter one.
      const tiers = [...(a.tiers ?? [])].sort((x, y) => x.kg - y.kg);
      for (let i = 1; i < tiers.length; i++) {
        if (tiers[i].min != null && tiers[i - 1].min != null) expect(tiers[i].min!).toBeGreaterThanOrEqual(tiers[i - 1].min!);
        if (tiers[i].max != null && tiers[i - 1].max != null) expect(tiers[i].max!).toBeGreaterThanOrEqual(tiers[i - 1].max!);
      }
      for (const pk of a.packages ?? []) for (const k of pk.bags) expect(k).toBeLessThanOrEqual(32);
    }
  });

  it("a newer copy from the server replaces the bundled one; an older or broken one doesn't", () => {
    const later = { ...BUNDLED, version: "2099-01-01" } as BagData;
    expect(newer(BUNDLED, later)).toBe(later);
    expect(newer(BUNDLED, { ...BUNDLED, version: "2000-01-01" })).toBe(BUNDLED);
    expect(newer(BUNDLED, { version: "2099" } as unknown as BagData)).toBe(BUNDLED);
    expect(newer(BUNDLED, null)).toBe(BUNDLED);
  });

  it("estimate is the middle of the range, or its known end", () => {
    expect(estimate({ min: 10, max: 30 })).toBe(20);
    expect(estimate({ min: 10, max: null })).toBe(10);
    expect(estimate({ min: null, max: 90 })).toBe(90);
  });
});

describe("the AI explains only from the retrieved rows", () => {
  const plan = planHoliday(BUNDLED, [L("Wizz Air")], people("*", 15, 15), true);
  const ctx = bagsContext(plan, "en");

  it("retrieval gives only this holiday's airlines, the suitcases and what to buy", () => {
    const j = JSON.parse(ctx);
    expect(j.policies.map((p: { airline: string }) => p.airline)).toEqual(["Wizz Air"]);
    expect(j.suitcases[0].suitcasesKg).toEqual([32]);
    expect(j.flights[0].buy[0].bought).toEqual([[32]]);
    expect(bagsPrompt(ctx, "he").system).toMatch(/ONLY the facts/);
  });

  it("an answer whose numbers are all in the rows is shown", () => {
    expect(groundedText(JSON.stringify({ text: "Take one 32 kg suitcase on Wizz Air: about $70." }), ctx)).not.toBeNull();
  });

  it("an answer that brings its own numbers is not shown", () => {
    expect(groundedText(JSON.stringify({ text: "Take two 20 kg bags for $45." }), ctx)).toBeNull();
    expect(groundedText("", ctx)).toBeNull();
  });
});

describe("airlines without baggage data", () => {
  const data = JSON.parse(readFileSync("data/bags.json", "utf8"));
  const legs = [
    { label: "out", airline: "Ethiopian", date: "2027-01-03", groups: ["*"], stops: 1, airlines: ["Ethiopian"] },
    { label: "back", airline: "Air India", date: "2027-01-09", groups: ["*"], stops: 1, airlines: ["Air India"] },
  ];
  const tr = [{ group: "*", kg: 20, trolley: false }, { group: "*", kg: 20, trolley: false }];
  it("are not planned as \"no suitcase, $0\"", () => {
    const p = planHoliday(data, legs, tr, true);
    expect(p.units.every((u) => !u.known)).toBe(true);
    expect(p.unknown.sort()).toEqual(["Air India", "Ethiopian"]);
  });
  it("the AI gets no invented 32 kg limit and readable names", () => {
    const ctx = JSON.parse(bagsContext(planHoliday(data, legs, tr, true), "he"));
    expect(ctx.suitcases).toEqual([]);
    expect(ctx.airlinesWithoutData.sort()).toEqual(["Air India", "Ethiopian"]);
    expect(ctx.flights[0].groups).toEqual(["כל הנוסעים"]);
    expect(ctx.flights[0].stops).toBe(1);
  });
  it("an AI answer that quotes field names is not shown", () => {
    const ctx = bagsContext(planHoliday(data, legs, tr, true), "he");
    expect(groundedText(JSON.stringify({ text: "המשקל הכבד ביותר (heaviestAllowedKg) לא ידוע" }), ctx)).toBeNull();
    expect(groundedText(JSON.stringify({ text: "אין צורך לקנות כי השדה buy ריק" }), ctx)).toBeNull();
    expect(groundedText(JSON.stringify({ text: "אין לנו את כללי הכבודה של Ethiopian ו-Air India; בדקו באתר החברה." }), ctx)).not.toBeNull();
  });
});
