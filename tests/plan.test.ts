import { describe, expect, it } from "vitest";
import { buildItineraries, combine } from "../src/plan";
import { DEFAULT_SETTINGS, legsFor, validate } from "../src/trip";
import type { Offer } from "../src/types";

const o = (from: string, to: string, depDate: string, totalUsd: number, extra: Partial<Offer> = {}): Offer => ({
  source: "google", from, to, depDate, totalUsd, pax: 2, airlines: ["X"], stops: 0, bookUrl: "u", ...extra,
});
const BUC = { he: "בוקרשט", en: "Bucharest", airports: ["OTP"] };

describe("legsFor", () => {
  it("turns chosen dates into searched dates", () => {
    const L = legsFor(DEFAULT_SETTINGS);
    expect(L.coupleToStop.dates).toEqual(["2027-08-01", "2027-08-02", "2027-08-03", "2027-08-04"]);
    expect(L.stopToClj.dates).toEqual(["2027-08-02", "2027-08-03", "2027-08-04", "2027-08-05"]);
    expect(L.stopToClj.pax).toBe(5);
  });
  it("follows the user's own dates", () => {
    const L = legsFor({ ...DEFAULT_SETTINGS, coupleOutDate: "2027-07-20", meetFrom: "2027-07-25", meetTo: "2027-07-26", cljBy: "2027-07-28T12:00", returnDate: "2027-08-01" });
    expect(L.coupleOut.dates).toEqual(["2027-07-20"]);
    expect(L.familyToStop.dates).toEqual(["2027-07-25", "2027-07-26"]);
    expect(L.stopToClj.dates).toEqual(["2027-07-26", "2027-07-27", "2027-07-28"]);
    expect(L.return.dates).toEqual(["2027-08-01"]);
  });
  it("rejects impossible dates", () => {
    expect(validate(DEFAULT_SETTINGS)).toBeNull();
    expect(validate({ ...DEFAULT_SETTINGS, returnDate: "2027-08-01" })).toBe("errReturnOrder");
    expect(validate({ ...DEFAULT_SETTINGS, meetTo: "2027-07-30" })).toBe("errMeetOrder");
  });
});

describe("combine", () => {
  const out = o("TLV", "LTN", "2027-07-29", 300);
  const ret = o("CLJ", "TLV", "2027-08-09", 900);
  it("meets 1-2 days before the shared flight and respects the arrival deadline", () => {
    const it = combine(DEFAULT_SETTINGS, BUC, out, ret,
      [o("LTN", "OTP", "2027-08-02", 150), o("LTN", "OTP", "2027-07-30", 10)],
      [o("TLV", "OTP", "2027-08-03", 250), o("TLV", "OTP", "2027-08-02", 260)],
      [o("OTP", "CLJ", "2027-08-04", 190, { arrDate: "2027-08-04", arrTime: "08:15" }),
       o("OTP", "CLJ", "2027-08-05", 50, { arrDate: "2027-08-05", arrTime: "18:00" })])!;
    expect(it.legs.stopToClj!.totalUsd).toBe(190); // the 18:00 arrival misses the deadline
    expect(it.legs.coupleToStop!.depDate).toBe("2027-08-02");
    expect(it.legs.familyToStop!.totalUsd).toBe(250);
    expect(it.total).toBe(300 + 150 + 250 + 190 + 900);
    expect(it.complete).toBe(true);
  });
  it("penalises stops in the score, not the total", () => {
    const it = combine(DEFAULT_SETTINGS, BUC, null, null,
      [o("LTN", "OTP", "2027-08-02", 100, { stops: 2 }), o("LTN", "OTP", "2027-08-02", 150)],
      [o("TLV", "OTP", "2027-08-02", 200)],
      [o("OTP", "CLJ", "2027-08-04", 100)])!;
    expect(it.legs.coupleToStop!.totalUsd).toBe(150);
    expect(it.complete).toBe(false);
  });
});

describe("buildItineraries", () => {
  it("searches only the chosen cities and sorts by score", async () => {
    const seen = new Set<string>();
    const res = await buildItineraries({ ...DEFAULT_SETTINGS, stopovers: ["Bucharest", "Rome"] }, async (from, to, dates, pax) => {
      to.forEach((t) => seen.add(t));
      const price = to.includes("FCO") || from.includes("FCO") ? 200 : 100;
      return from.flatMap((f) => to.map((t) => o(f, t, dates[dates.length - 1] === "2027-08-05" ? "2027-08-04" : "2027-08-02", price, { pax })));
    });
    expect(res.map((r) => r.stopover.en)).toEqual(["Bucharest", "Rome"]);
    expect(seen.has("BUD")).toBe(false);
  });
});
