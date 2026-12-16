import { describe, expect, it } from "vitest";
import { timetableToOffers, WizzClient } from "../src/wizz";
import type { Http } from "../src/http";

const rows = [
  {
    departureStation: "TLV", arrivalStation: "OTP", departureDate: "2027-08-02T00:00:00",
    price: { amount: 400, currencyCode: "ILS" }, priceType: "price",
    departureDates: [{ date: "2027-08-02T06:05:00" }, { date: "2027-08-02T19:40:00" }],
  },
  { departureStation: "TLV", arrivalStation: "OTP", departureDate: "2027-08-03T00:00:00", price: { amount: 0, currencyCode: "ILS" }, priceType: "checkPrice" },
];

describe("timetableToOffers", () => {
  it("prices per person times travellers, one offer per departure", () => {
    const out = timetableToOffers(rows, 3, 0.25, (f, t, d) => `${f}/${t}/${d}`);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ from: "TLV", to: "OTP", depDate: "2027-08-02", depTime: "06:05", totalUsd: 300, pax: 3, bookUrl: "TLV/OTP/2027-08-02" });
  });
});

describe("WizzClient", () => {
  it("discovers the API version, sends the token and converts currency", async () => {
    const calls: string[] = [];
    const http: Http = {
      async getText(url) {
        calls.push("GET " + url);
        return { status: 200, text: url.includes("wizzair.com/en-gb") ? 'apiUrl:"https://be.wizzair.com/30.1.0/Api"' : "" };
      },
      async postJson(url, body, headers) {
        calls.push("POST " + url + " " + headers?.["X-RequestVerificationToken"]);
        expect(body).toMatchObject({ adultCount: 3, flightList: [{ departureStation: "TLV", arrivalStation: "OTP", from: "2027-08-02" }] });
        return { status: 200, json: { outboundFlights: rows } };
      },
      async getJson() {
        return { rates: { USD: 0.25 } };
      },
      async cookie() {
        return "tok";
      },
    };
    const out = await new WizzClient(http, "he").search("TLV", "OTP", "2027-08-02", 3);
    expect(calls).toContain("POST https://be.wizzair.com/30.1.0/Api/search/timetableV2 tok");
    expect(out[0].totalUsd).toBe(300);
    expect(out[0].bookUrl).toBe("https://www.wizzair.com/he-il/booking/select-flight/TLV/OTP/2027-08-02/null/3/0/0/null");
  });
});
