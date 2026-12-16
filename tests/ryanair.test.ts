import { expect, it } from "vitest";
import { faresToOffers, ryanairUrl } from "../src/ryanair";

it("turns Ryanair's per-day fares into offers for the chosen dates", () => {
  const fares = [
    { day: "2027-08-01", departureDate: "2027-08-01T06:25:00", arrivalDate: "2027-08-01T09:30:00", price: { value: 29.99, currencyCode: "GBP" } },
    { day: "2027-08-02", price: null, unavailable: true },
    { day: "2027-08-05", departureDate: "2027-08-05T10:00:00", price: { value: 15, currencyCode: "GBP" } },
  ];
  const out = faresToOffers(fares, "STN", "BGY", ["2027-08-01", "2027-08-02"], 2, 1.25, "2026-12-16", "en");
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ source: "ryanair", depTime: "06:25", arrTime: "09:30", totalUsd: 74.98, pax: 2 });
  expect(out[0].quote).toEqual({ currency: "GBP", amount: 59.98, usdRate: 1.25, rateDate: "2026-12-16" });
  expect(ryanairUrl("STN", "BGY", "2027-08-01", 2, "en")).toContain("originIata=STN&destinationIata=BGY");
});
