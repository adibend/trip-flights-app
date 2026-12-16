import { describe, expect, it } from "vitest";
import { GoogleBlocked, balancedArray, parseGoogleOffers } from "../src/google";
import { OTP_CLJ, googlePage } from "./fixtures";

describe("parseGoogleOffers", () => {
  it("reads price, times, airlines and stops", () => {
    const [a, b] = parseGoogleOffers(OTP_CLJ, 5, "https://book");
    expect(a).toMatchObject({ from: "OTP", to: "CLJ", depDate: "2027-08-04", depTime: "07:10", arrTime: "08:15", price: 190, stops: 0, airlines: ["TAROM"], pax: 5 });
    expect(b).toMatchObject({ from: "OTP", to: "CLJ", stops: 1, depTime: "06:00", arrDate: "2027-08-05", arrTime: "00:50" });
  });
  it("reads Google's best-flights list as well as the other flights", () => {
    const page = googlePage(null, JSON.parse(OTP_CLJ.match(/data:(.*), sideChannel/)![1])[3][0]);
    expect(parseGoogleOffers(page, 5, "x").map((o) => o.price)).toEqual([190, 240]);
  });
  it("copes with extra text after the data (the cause of the 'blocked' errors)", () => {
    const page = OTP_CLJ.replace("sideChannel: {}", 'sideChannel: {}, extra: "a, b]", more: [1, 2]');
    expect(parseGoogleOffers(page, 5, "x")).toHaveLength(2);
    expect(balancedArray('x [1, "a]b", [2, {"c": "]"}]], tail', 2)).toBe('[1, "a]b", [2, {"c": "]"}]]');
  });
  it("returns nothing when Google has no flights", () => {
    expect(parseGoogleOffers(googlePage(null), 2, "x")).toEqual([]);
  });
  it("flags a consent or block page", () => {
    expect(() => parseGoogleOffers("<html>Before you continue</html>", 2, "x")).toThrow(GoogleBlocked);
  });
});
