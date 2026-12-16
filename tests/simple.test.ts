import { describe, expect, it } from "vitest";
import { bestCombos, cheapestByDate, simpleLegs, topOffers, validateSimple, type SimpleTrip } from "../src/simple";
import type { Offer } from "../src/types";

const o = (from: string, to: string, depDate: string, totalUsd: number, extra: Partial<Offer> = {}): Offer => ({
  source: "google", from, to, depDate, totalUsd, pax: 1, airlines: ["W6"], stops: 0, bookUrl: "u", ...extra,
});
const sister: SimpleTrip = { from: "TLV", to: "WAW,WMI", departFrom: "2027-03-10", departTo: "2027-03-12", oneWay: false, returnFrom: "2027-03-17", returnTo: "2027-03-18", pax: 1 };

describe("simple trips", () => {
  it("searches every airport pair over the chosen dates", () => {
    const L = simpleLegs(sister);
    expect(L.out).toEqual({ from: ["TLV"], to: ["WAW", "WMI"], dates: ["2027-03-10", "2027-03-11", "2027-03-12"], pax: 1 });
    expect(L.back).toEqual({ from: ["WAW", "WMI"], to: ["TLV"], dates: ["2027-03-17", "2027-03-18"], pax: 1 });
    expect(simpleLegs({ ...sister, oneWay: true }).back).toBeNull();
  });
  it("validates", () => {
    expect(validateSimple(sister)).toBeNull();
    expect(validateSimple({ ...sister, to: "" })).toBe("errPlaces");
    expect(validateSimple({ ...sister, to: "TLV" })).toBe("errSamePlace");
    expect(validateSimple({ ...sister, returnFrom: "2027-03-01", returnTo: "2027-03-02" })).toBe("errReturnOrder");
  });
  it("finds the cheapest round trips", () => {
    const out = [o("TLV", "WAW", "2027-03-10", 120), o("TLV", "WMI", "2027-03-10", 90), o("TLV", "WAW", "2027-03-11", 60, { stops: 1 }), o("TLV", "WAW", "2027-03-11", 95)];
    const back = [o("WAW", "TLV", "2027-03-17", 110), o("WMI", "TLV", "2027-03-18", 70)];
    expect(cheapestByDate(out).map((x) => x.totalUsd)).toEqual([90, 95]);
    const best = bestCombos(out, back, false);
    expect(best[0]).toMatchObject({ total: 160 });
    expect(best[0].out.to).toBe("WMI");
    expect(bestCombos(out, [], true)[0].total).toBe(90);
    expect(topOffers(out, 2).map((x) => x.totalUsd)).toEqual([90, 95]);
  });
});

import { threeChoices } from "../src/simple";
describe("three options", () => {
  it("offers the cheapest, a direct one and other dates", () => {
    const out = [o("TLV", "WAW", "2027-03-10", 60, { stops: 1 }), o("TLV", "WAW", "2027-03-10", 110), o("TLV", "WAW", "2027-03-11", 95)];
    const back = [o("WAW", "TLV", "2027-03-17", 70), o("WAW", "TLV", "2027-03-18", 90)];
    const c = threeChoices(out, back, false);
    expect(c.map((x) => x.tag)).toEqual(["cheapest", "direct", "alt"]);
    expect(c[0].combo.total).toBe(130);
    expect(c[1].combo).toMatchObject({ total: 165 });
    expect(c[2].combo.out.depDate + c[2].combo.back!.depDate).not.toBe("2027-03-102027-03-17");
  });
  it("works one way and with few results", () => {
    expect(threeChoices([o("TLV", "WAW", "2027-03-10", 80)], [], true)).toHaveLength(1);
    expect(threeChoices([], [], false)).toEqual([]);
  });
});
