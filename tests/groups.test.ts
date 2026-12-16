import { describe, expect, it } from "vitest";
import { defaultMulti, hubsFor, newGroup, planMulti, totalPax, validateMulti, type MultiTrip } from "../src/groups";
import type { Offer } from "../src/types";

const o = (from: string, to: string, depDate: string, totalUsd: number, extra: Partial<Offer> = {}): Offer => ({
  source: "google", from, to, depDate, totalUsd, pax: 1, airlines: ["X"], stops: 0, bookUrl: "u", ...extra,
});

/** A fake flight world: routes[from-to] = list of [date, price, arrTime?, stops?]. */
function world(routes: Record<string, [string, number, string?, number?][]>) {
  const calls: string[] = [];
  const search = async (from: string[], to: string[], dates: string[], pax: number) => {
    const out: Offer[] = [];
    for (const f of from) for (const t of to) {
      calls.push(`${f}-${t}`);
      for (const [d, p, arr, stops] of routes[`${f}-${t}`] ?? [])
        if (dates.includes(d)) out.push(o(f, t, d, p * pax, { pax, arrDate: arr ? d : undefined, arrTime: arr, stops: stops ?? 0 }));
    }
    return out;
  };
  return { search, calls };
}

const trip = (): MultiTrip => ({ ...defaultMulti(), hubs: ["OTP", "FCO", "BUD"] });

describe("multi-group trips", () => {
  it("counts children as travellers and validates", () => {
    const t = trip();
    expect(totalPax(t)).toBe(5); // 2 + (2 adults + child of 17)
    expect(validateMulti(t)).toBeNull();
    expect(validateMulti({ ...t, groups: [] })).toBe("errNoGroup");
    expect(validateMulti({ ...t, groups: [newGroup(1, { childAges: [18] })] })).toBe("errPax");
  });

  it("recreates the reference trip and explains rejected hubs", async () => {
    const w = world({
      "TLV-LTN": [["2027-07-29", 150]],
      "LTN-OTP": [["2027-08-02", 120]],
      "TLV-OTP": [["2027-08-02", 140], ["2027-08-03", 90]],
      "OTP-CLJ": [["2027-08-04", 38, "08:15"]],
      "CLJ-TLV": [["2027-08-09", 170]],
      // Rome: everyone can get there, but the flight to Cluj lands too late
      "LTN-FCO": [["2027-08-02", 60]], "TLV-FCO": [["2027-08-02", 100]], "FCO-CLJ": [["2027-08-05", 70, "15:30"]],
      // Budapest: no flight to Cluj at all
      "LTN-BUD": [["2027-08-02", 50]], "TLV-BUD": [["2027-08-02", 90]],
    });
    const r = await planMulti(trip(), w.search);
    expect(r.plans).toHaveLength(1);
    const p = r.plans[0];
    expect(p.hub.en).toBe("Bucharest");
    expect(p.complete).toBe(true);
    // couple: TLV-LTN 150x2 + LTN-OTP 120x2; family arrives 03.08 (1 day before) 90x3; OTP-CLJ 38x5; CLJ-TLV 170x5
    expect(p.total).toBe(300 + 240 + 270 + 190 + 850);
    expect(p.legs.map((l) => l.kind)).toEqual(["via", "toHub", "toHub", "toDest", "home"]);
    expect(Object.fromEntries(r.rejected.map((x) => [x.hub.en, x.reason]))).toEqual({ Rome: "lateToDest", Budapest: "noToDest" });
    // a hub that can't reach the destination is rejected before searching the groups' legs
    expect(w.calls.filter((c) => c.endsWith("-BUD"))).toEqual([]);
  });

  it("adds a wider list of hubs when asked, never the homes or the destination", () => {
    const t = { ...trip(), autoHubs: true };
    const names = hubsFor(t).map((h) => h.en);
    expect(names).toContain("Warsaw");
    expect(names).not.toContain("Cluj");
    expect(hubsFor(t).flatMap((h) => h.airports)).not.toContain("TLV");
  });

  it("respects direct-only hub legs", async () => {
    const w = world({
      "TLV-LTN": [["2027-07-29", 150]], "LTN-OTP": [["2027-08-02", 120, undefined, 1]], "TLV-OTP": [["2027-08-03", 90]],
      "OTP-CLJ": [["2027-08-04", 38, "08:15"]], "CLJ-TLV": [["2027-08-09", 170]],
    });
    const r = await planMulti({ ...trip(), hubs: ["OTP"], hubDirect: true }, w.search);
    expect(r.rejected[0]).toMatchObject({ reason: "noToHub", vars: { group: "Couple" } });
  });
});
