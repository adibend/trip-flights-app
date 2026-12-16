import { describe, expect, it } from "vitest";
import { placeName } from "../src/trip";
import { defaultMulti, hubsFor, newGroup, validateMulti } from "../src/groups";
import { isNewer } from "../src/update";
import { hotelLinks, daysUntil } from "../src/extras";

describe("generic trips", () => {
  it("uses the user's own places, groups and year", () => {
    const m = { ...defaultMulti(), dest: "BUD", meetFrom: "2029-05-04", meetTo: "2029-05-05", destBy: "2029-05-07T12:00",
      returnFrom: "2029-05-12", returnTo: "2029-05-13", hubs: [], extraHubs: "VIE,PRG",
      groups: [newGroup(1, { home: "TLV", via: "CDG,ORY", viaDate: "2029-05-01" }), newGroup(2, { home: "ETM", adults: 1, childAges: [9] })] };
    expect(validateMulti(m)).toBeNull();
    expect(hubsFor(m).map((x) => x.en)).toEqual(["Vienna", "Prague"]);
    expect(validateMulti({ ...m, dest: "" })).toBe("errPlaces");
    expect(validateMulti({ ...m, returnFrom: "2029-05-06" })).toBe("errReturnOrder");
  });
  it("names places in both languages", () => {
    expect(placeName("CLJ", "he")).toBe("קלוז'");
    expect(placeName("xyz", "en")).toBe("XYZ");
  });
});

describe("extras", () => {
  it("builds hotel links for the destination and dates", () => {
    const h = hotelLinks({ dest: "CLJ", checkin: "2027-08-05", checkout: "2027-08-09", adults: 5 }, "en");
    expect(h.rooms).toBe(2);
    expect(h.booking).toContain("ss=Cluj&checkin=2027-08-05&checkout=2027-08-09&group_adults=5&no_rooms=2");
  });
  it("counts days to departure", () => {
    expect(daysUntil("2027-07-29", new Date(2026, 11, 16))).toBe(225);
  });
  it("detects a newer build", () => {
    expect(isNewer({ build: 12 }, 11)).toBe(true);
    expect(isNewer({ build: 11 }, 11)).toBe(false);
    expect(isNewer(null, 1)).toBe(false);
  });
});

import { money } from "../src/currency";
describe("currency", () => {
  const r = { date: "2026-12-16", EUR: 0.9, ILS: 3.6 };
  it("shows dollars by default and converts at the given rate", () => {
    expect(money(2059, "USD", r)).toBe("$2,059");
    expect(money(2059, "EUR", r)).toBe("€1,853");
    expect(money(2059, "ILS", r)).toBe("₪7,412");
  });
  it("falls back to dollars without rates", () => {
    expect(money(100, "ILS", null)).toBe("$100");
  });
});
