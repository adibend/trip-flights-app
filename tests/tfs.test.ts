import { describe, expect, it } from "vitest";
import { encodeTfs } from "../src/tfs";

// Reference strings produced by fast-flights 3.1.0 (Python).
describe("encodeTfs", () => {
  it("matches fast-flights for OTP-CLJ, 5 adults", () => {
    expect(encodeTfs([{ date: "2027-08-04", from: "OTP", to: "CLJ" }], 5)).toBe(
      "GhoSCjIwMjctMDgtMDRqBRIDT1RQcgUSA0NMSkIFAQEBAQFIAZgBAg==",
    );
  });
  it("matches fast-flights for TLV-LTN, 2 adults", () => {
    expect(encodeTfs([{ date: "2027-07-29", from: "TLV", to: "LTN" }], 2)).toBe(
      "GhoSCjIwMjctMDctMjlqBRIDVExWcgUSA0xUTkICAQFIAZgBAg==",
    );
  });
});
