// Bags: the plan is checked three ways. (1) Every answer obeys the airline's rules. (2) A brute-force
// search over every possible purchase finds nothing cheaper. (3) Hand-checked cases ("golden"),
// worked out from the airlines' published rules in data/bags.json.
import { describe, expect, it } from "vitest";
import { BUNDLED, bagsContext, bagsPrompt, capacity, estimate, groundedText, newer, optionsFor, planLeg, planTrip, policyFor, type AirlinePolicy, type BagData, type Option } from "../src/bags";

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

describe("a whole trip", () => {
  const people = { kg: [20, 20], trolley: [false, false], share: true };
  it("plans each flight with its airline and converts to dollars", () => {
    const t = planTrip(BUNDLED, [{ airline: "Wizz Air" }, { airline: "WIZZ AIR UK" }], people);
    expect(t.legs.map((l) => l.policy?.code)).toEqual(["W6", "W6"]);
    expect(t.min).toBeCloseTo(t.legs[0].min * 2);
    expect(t.legs[0].min).toBeCloseTo(t.legs[0].perPax.reduce((s, o) => s + o.min, 0));
    expect(t.unknown).toEqual([]);
  });

  it("an airline without data is named, not guessed", () => {
    const t = planTrip(BUNDLED, [{ airline: "LOT" }, { airline: "Wizz Air" }], people);
    expect(t.unknown).toEqual(["LOT"]);
    expect(t.max).toBeNull();
  });

  it("too much luggage for the airline's limits is said, not hidden", () => {
    const t = planTrip(BUNDLED, [{ airline: "Israir" }], { kg: [80], trolley: [false], share: false });
    expect(t.tooHeavy).toEqual(["Israir"]);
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
  const people = { kg: [15, 15], trolley: [false, false], share: true };
  const plan = planTrip(BUNDLED, [{ airline: "Wizz Air" }], people);
  const ctx = bagsContext(BUNDLED, plan, people, "en");

  it("retrieval gives only this trip's airlines and the computed plan", () => {
    const j = JSON.parse(ctx);
    expect(j.policies.map((p: { airline: string }) => p.airline)).toEqual(["Wizz Air"]);
    expect(j.computedPlan[0].perTraveller).toEqual([[32], []]);
    expect(bagsPrompt(ctx, "he").system).toMatch(/ONLY the facts/);
  });

  it("an answer whose numbers are all in the rows is shown", () => {
    expect(groundedText(JSON.stringify({ text: "Share one 32 kg bag on Wizz Air: about $70, between $28 and $112." }), ctx)).not.toBeNull();
  });

  it("an answer that brings its own numbers is not shown", () => {
    expect(groundedText(JSON.stringify({ text: "Take two 20 kg bags for $45." }), ctx)).toBeNull();
    expect(groundedText("", ctx)).toBeNull();
  });
});
