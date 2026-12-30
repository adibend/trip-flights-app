// The quick Aviasales screen of meeting cities: only the cheapest few get the full live search.
import { describe, expect, it } from "vitest";
import { defaultMulti, hubsFor, screenHubs, type LegSearch } from "../src/groups";
import type { Offer } from "../src/types";

const offer = (from: string, to: string, usd: number): Offer => ({ source: "aviasales", from, to, depDate: "2027-08-02", totalUsd: usd, pax: 1, airlines: ["X"], stops: 0, bookUrl: "a" });
// A made-up price per meeting city: the lower the number, the cheaper everything through it.
const rank: Record<string, number> = { OTP: 1, MXP: 2, FCO: 3, BUD: 4, VIE: 5, ATH: 6, LCA: 7, WAW: 8, KRK: 9, PRG: 10 };
const search = (missing: string[] = []): LegSearch => async (from, to) => {
  const hub = [...from, ...to].find((c) => rank[c] != null);
  if (!hub || missing.includes(hub)) return [];
  return [offer(from[0], to[0], 100 * rank[hub])];
};

describe("screening meeting cities with Aviasales", () => {
  const trip = { ...defaultMulti(), hubs: ["OTP", "MXP", "FCO", "BUD", "VIE", "ATH", "LCA"], extraHubs: "WAW,KRK,PRG" };
  const hubs = hubsFor(trip);
  it("keeps the 6 cheapest and the cities the person added; the rest are listed as skipped", async () => {
    const { kept, skipped } = await screenHubs({ ...trip, extraHubs: "" }, hubsFor({ ...trip, extraHubs: "" }).concat(hubs.filter((h) => ["WAW", "KRK", "PRG"].includes(h.airports[0]))), search());
    expect(kept.map((h) => h.airports[0])).toEqual(["OTP", "MXP", "FCO", "BUD", "VIE", "ATH"]);
    expect(skipped.map((r) => r.reason)).toEqual(["screened", "screened", "screened", "screened"]);
    expect(skipped[0].vars.est).toMatch(/^\$\d+/);
  });
  it("a city the person added is always searched, even if Aviasales says it's dear", async () => {
    const { kept } = await screenHubs(trip, hubs, search());
    expect(kept.map((h) => h.airports[0])).toEqual(expect.arrayContaining(["WAW", "KRK", "PRG"]));
  });
  it("a city with no Aviasales price is skipped as 'no data', unless there is too little data to judge", async () => {
    const some = await screenHubs({ ...trip, extraHubs: "" }, [...hubsFor({ ...trip, extraHubs: "" }), ...hubs.slice(-3)], search(["LCA"]));
    expect(some.skipped.find((r) => r.hub.airports[0] === "LCA")?.reason).toBe("screenedNoData");
    const little = await screenHubs(trip, hubs, search(Object.keys(rank).slice(2)));
    expect(little.skipped).toEqual([]);
    expect(little.kept).toHaveLength(hubs.length);
  });
  it("six cities or fewer: nothing to screen", async () => {
    const few = hubs.slice(0, 5);
    expect((await screenHubs(trip, few, search())).kept).toEqual(few);
  });
});
