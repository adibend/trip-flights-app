import { expect, it } from "vitest";
import { googleFlightsUrl, wizzUrl } from "../src/links";

it("builds booking links", () => {
  expect(googleFlightsUrl("OTP", "CLJ", "2027-08-04", 5, "he")).toBe(
    "https://www.google.com/travel/flights/search?tfs=GhoSCjIwMjctMDgtMDRqBRIDT1RQcgUSA0NMSkIFAQEBAQFIAZgBAg%3D%3D&hl=iw&curr=USD",
  );
  expect(wizzUrl("TLV", "LTN", "2027-07-29", 2, "en")).toBe(
    "https://www.wizzair.com/en-gb/booking/select-flight/TLV/LTN/2027-07-29/null/2/0/0/null",
  );
});
