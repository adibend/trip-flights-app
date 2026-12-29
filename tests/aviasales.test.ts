// Aviasales as a second source: the answer read into offers, the search wiring, and the server
// adding the token (it never travels from the app). Made-up routes and prices only.
import { describe, expect, it, vi, afterEach } from "vitest";
import { parseAviasales, searchAviasales, airlineName } from "../src/aviasales";
import { createSearcher } from "../src/search";
import type { Http } from "../src/http";
// @ts-expect-error plain JS worker
import worker from "../worker/ai.js";

const answer = {
  success: true,
  currency: "usd",
  data: [
    { origin_airport: "TLV", destination_airport: "BSL", price: 77, airline: "W4", flight_number: "6170", departure_at: "2027-02-10T05:40:00+02:00", transfers: 1, link: "/search/TLV1002BSL1?t=x" },
    { origin_airport: "TLV", destination_airport: "BSL", price: 120, airline: "LY", flight_number: 351, departure_at: "2027-02-10T09:15:00+02:00", transfers: 0 },
    { origin_airport: "TLV", destination_airport: "BSL", price: 60, airline: "FR", departure_at: "2027-02-11T09:15:00+02:00", transfers: 0 },
  ],
};

describe("Aviasales answer", () => {
  it("reads each price into an offer for that day only, total for all travellers", () => {
    const offers = parseAviasales(answer, "2027-02-10", 2);
    expect(offers).toHaveLength(2);
    expect(offers[0]).toMatchObject({ source: "aviasales", from: "TLV", to: "BSL", depDate: "2027-02-10", depTime: "05:40", totalUsd: 154, pax: 2, stops: 1, airlines: ["Wizz Air"], flightNo: "W46170" });
    expect(offers[0].bookUrl).toBe("https://www.aviasales.com/search/TLV1002BSL1?t=x");
    expect(offers[1]).toMatchObject({ stops: 0, airlines: ["El Al"], flightNo: "LY351" });
    expect(offers[1].bookUrl).toContain("aviasales.com/search/TLV1002BSL2");
  });
  it("an empty answer is no flights; a refused one is an error", () => {
    expect(parseAviasales({ success: true, data: [] }, "2027-02-10", 1)).toEqual([]);
    expect(() => parseAviasales({ success: false, error: "Unauthorized" }, "2027-02-10", 1)).toThrow(/Unauthorized/);
    expect(parseAviasales({ success: false, error: "invalid origin" }, "2027-02-10", 1)).toEqual([]);
    expect(() => parseAviasales(null, "2027-02-10", 1)).toThrow();
  });
  it("names airlines by code, unknown codes as they are", () => {
    expect(airlineName("6H")).toBe("Israir");
    expect(airlineName("ZZ")).toBe("ZZ");
  });
  it("asks once per month of the dates, keeps only the asked days, with no token in the request", async () => {
    const asked: string[] = [];
    const http = { getJson: async (u: string) => (asked.push(u), answer) } as unknown as Http;
    const offers = await searchAviasales(http, "TLV", "BSL", ["2027-02-10", "2027-02-11", "2027-03-01"], 1);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("api.travelpayouts.com/aviasales/v3/prices_for_dates?");
    expect(asked[0]).toContain("origin=TLV&destination=BSL&departure_at=2027-02&");
    expect(asked[1]).toContain("departure_at=2027-03&");
    expect(asked.join()).not.toMatch(/token/i);
    expect(offers.map((o) => o.depDate).sort()).toEqual(["2027-02-10", "2027-02-10", "2027-02-11"]);
  });
});

describe("Aviasales in the search", () => {
  const none: Http = { getText: async () => ({ status: 200, text: "" }), postJson: async () => ({ status: 200, json: {} }), getJson: async () => ({}), cookie: async () => undefined };
  const avia = { ...none, getJson: async () => answer } as Http;
  const ev = { blocked: () => {}, failed: () => {} };
  it("adds its flights, and keeps flights with a stop aside for the no-direct answer", async () => {
    const s = createSearcher(none, "en", { google: false, wizz: false, ryanair: false, aviasales: true }, ev, { avia, sleep: async () => {} });
    const offers = await s.legs(["TLV"], ["BSL"], ["2027-02-10"], 1);
    expect(offers.map((o) => o.totalUsd)).toEqual([120]); // direct only by default
    expect(s.stopped(["TLV"], ["BSL"]).map((o) => o.totalUsd)).toEqual([77]);
  });
  it("is skipped when there is no way to the server", async () => {
    const s = createSearcher(none, "en", { google: false, wizz: false, ryanair: false, aviasales: true }, ev, { sleep: async () => {} });
    expect(await s.legs(["TLV"], ["BSL"], ["2027-02-10"], 1)).toEqual([]);
  });
});

describe("server adds the Aviasales token", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://api.travelpayouts.com/aviasales/v3/prices_for_dates?origin=TLV&destination=BSL&departure_at=2027-02-10";
  const call = (env: Record<string, string>, body: unknown) =>
    worker.fetch(new Request("https://x.workers.dev/relay", { method: "POST", headers: { "content-type": "application/json", "x-relay-test": "probe-key" }, body: JSON.stringify(body) }), env);
  it("sends the token from the server's own secret, never one from the caller", async () => {
    const seen: Record<string, string>[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => ((seen.push(init.headers as Record<string, string>)), new Response(JSON.stringify(answer), { status: 200 })));
    const r = await call({ RELAY_TEST_KEY: "probe-key", TRAVELPAYOUTS_TOKEN: "server-secret" }, { url, headers: { "X-Access-Token": "from-caller" } });
    expect((await r.json()).status).toBe(200);
    expect(seen[0]["X-Access-Token"]).toBe("server-secret");
  });
  it("answers 'not set up' when the server has no token, without calling out", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await (await call({ RELAY_TEST_KEY: "probe-key" }, { url })).json();
    expect(r.status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
  it("reaches only the prices endpoint on that host", async () => {
    const r = await call({ RELAY_TEST_KEY: "probe-key", TRAVELPAYOUTS_TOKEN: "t" }, { url: "https://api.travelpayouts.com/v1/other" });
    expect(r.status).toBe(403);
  });
});
