import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, enabledStopovers, legsFor, placeName, recordedFor, validate } from "../src/trip";
import { isNewer } from "../src/update";
import { hotelLinks, daysUntil } from "../src/extras";

describe("generic trips", () => {
  it("uses the user's own places and year", () => {
    const s = { ...DEFAULT_SETTINGS, home: "TLV", hub: "CDG, ORY", dest: "BUD", hubOutDate: "2029-05-01", meetFrom: "2029-05-04",
      meetTo: "2029-05-05", destBy: "2029-05-07T12:00", returnDate: "2029-05-12", stopovers: [], extraStopovers: "VIE prg" };
    expect(validate(s)).toBeNull();
    const L = legsFor(s);
    expect(L.coupleOut).toMatchObject({ from: ["TLV"], to: ["CDG", "ORY"], dates: ["2029-05-01"] });
    expect(L.stopToClj.to).toEqual(["BUD"]);
    expect(enabledStopovers(s).map((x) => x.en)).toEqual(["Vienna", "Prague"]);
    expect(recordedFor(s)).toEqual([]);
  });
  it("shows recorded totals only for the default trip", () => {
    expect(recordedFor(DEFAULT_SETTINGS).length).toBe(4);
  });
  it("rejects bad airport codes", () => {
    expect(validate({ ...DEFAULT_SETTINGS, dest: "CLUJ" })).toBe("errPlaces");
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
