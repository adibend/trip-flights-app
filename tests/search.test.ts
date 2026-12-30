import { describe, expect, it } from "vitest";
import { createSearcher, mergeSources, passesRules, DEFAULT_RULES, priceKey } from "../src/search";
import type { Http } from "../src/http";
import type { Offer } from "../src/types";

const o = (extra: Partial<Offer>): Offer => ({
  source: "google", from: "TLV", to: "WAW", depDate: "2027-03-10", depTime: "06:10", totalUsd: 100, pax: 1,
  airlines: ["Wizz Air"], stops: 0, bookUrl: "g", ...extra,
});

describe("rules", () => {
  it("filters by direct-only, max stops and departure window", () => {
    expect(passesRules(o({ stops: 1 }), { ...DEFAULT_RULES, directOnly: true })).toBe(false);
    expect(passesRules(o({ stops: 2 }), { ...DEFAULT_RULES, maxStops: 1 })).toBe(false);
    expect(passesRules(o({ depTime: "05:30" }), { ...DEFAULT_RULES, earliest: "06:00" })).toBe(false);
    expect(passesRules(o({ depTime: "22:30" }), { ...DEFAULT_RULES, latest: "22:00" })).toBe(false);
    expect(passesRules(o({}), DEFAULT_RULES)).toBe(true);
  });
});

describe("mergeSources", () => {
  it("the airline's own price leads for its flight, even when a search engine shows less", () => {
    const merged = mergeSources([o({ totalUsd: 918, airlines: ["Wizz Air"] }), o({ source: "wizz", totalUsd: 1117, bookUrl: "w", airlines: ["Wizz Air"] })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ source: "wizz", totalUsd: 1117 });
    expect(merged[0].alsoAt).toEqual([{ source: "google", totalUsd: 918, bookUrl: "g" }]);
  });
  it("keeps one copy of the same flight, cheapest first, and lists the other sources", () => {
    const merged = mergeSources([o({ totalUsd: 110 }), o({ source: "wizz", totalUsd: 95, bookUrl: "w", airlines: ["WIZZ AIR"] }), o({ depTime: "18:00" })]);
    expect(merged).toHaveLength(2);
    const m = merged.find((x) => x.depTime === "06:10")!;
    expect(m).toMatchObject({ source: "wizz", totalUsd: 95 });
    expect(m.alsoAt).toEqual([{ source: "google", totalUsd: 110, bookUrl: "g" }]);
  });
});

describe("price re-check", () => {
  // Wizz endpoint stub whose price we can change between calls.
  const make = (prices: number[]) => {
    let call = 0;
    const http: Http = {
      async getText() { return { status: 200, text: "" }; },
      async postJson() {
        const p = prices[Math.min(call++, prices.length - 1)];
        return { status: 200, json: { outboundFlights: [{ departureStation: "TLV", arrivalStation: "WAW", departureDate: "2027-03-10T00:00:00", price: { amount: p, currencyCode: "USD" }, departureDates: [{ date: "2027-03-10T06:10:00" }] }] } };
      },
      async getJson() { return { rates: { USD: 1 }, date: "2026-12-16" }; },
      async cookie() { return undefined; },
    };
    return { http, calls: () => call };
  };
  const key = priceKey("wizz", "TLV", "WAW", "2027-03-10", 1);
  const run = async (prices: number[], previous: number) => {
    const { http, calls } = make(prices);
    const events: string[] = [];
    const s = createSearcher(http, "en", { google: false, wizz: true, ryanair: false, aviasales: false },
      { blocked: () => {}, failed: () => {}, rechecked: (_k, b, a, ok) => events.push(`${b}->${a}:${ok}`) },
      { previous: { [key]: previous }, sleep: async () => {} });
    const offers = await s.legs(["TLV"], ["WAW"], ["2027-03-10"], 1);
    return { offers, events, calls: calls(), observed: s.observed()[key] };
  };

  it("does not re-check small moves", async () => {
    const r = await run([102], 100);
    expect(r.calls).toBe(1);
    expect(r.offers[0].unverified).toBeUndefined();
    expect(r.observed).toBe(102);
  });
  it("re-checks a jump and keeps it when the second check agrees", async () => {
    const r = await run([80, 80.5], 100);
    expect(r.calls).toBe(2);
    expect(r.events).toEqual(["100->80.5:true"]);
    expect(r.offers[0].totalUsd).toBe(80.5);
    expect(r.observed).toBe(80.5);
  });
  it("flags a jump the second check doesn't confirm and keeps the last verified value", async () => {
    const r = await run([60, 99], 100);
    expect(r.offers[0].unverified).toBe(true);
    expect(r.observed).toBe(100);
  });
});

describe("a source that is down", () => {
  it("is switched off after a few tries and reported once, not once per route and day", async () => {
    let calls = 0;
    const http: Http = {
      async getText() { return { status: 200, text: "" }; },
      async postJson() { calls++; return { status: 503, json: null }; },
      async getJson() { return { rates: { USD: 1 }, date: "2026-12-16" }; },
      async cookie() { return undefined; },
    };
    const said: string[] = [];
    const s = createSearcher(http, "en", { google: false, wizz: true, ryanair: false, aviasales: false },
      { blocked: (src, why) => said.push(`blocked ${src} ${why}`), failed: (src, why) => said.push(`failed ${src} ${why}`) },
      { sleep: async () => {} });
    const dates = ["2027-03-10", "2027-03-11", "2027-03-12", "2027-03-13", "2027-03-14", "2027-03-15", "2027-03-16"];
    await s.legs(["TLV", "SDV"], ["WAW", "KRK", "BUD"], dates, 1);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^blocked Wizz .*503/);
    expect(calls).toBeLessThan(15);
  }, 60000);
});

describe("one more pass for what didn't answer", () => {
  it("asks again only the requests that got no answer, and the result fills in", async () => {
    let down = true;
    const asked: string[] = [];
    const answer = { success: true, data: [{ origin_airport: "TLV", destination_airport: "WAW", price: 99, airline: "W6", departure_at: "2027-03-10T06:00:00+02:00", transfers: 0 }] };
    const avia = {
      async getJson(u: string) {
        asked.push(u);
        if (down && u.includes("WAW")) throw new Error("HTTP 503");
        return u.includes("WAW") ? answer : { success: true, data: [] };
      },
    } as unknown as Http;
    const none: Http = { getText: async () => ({ status: 200, text: "" }), postJson: async () => ({ status: 200, json: {} }), getJson: async () => ({}), cookie: async () => undefined };
    const s = createSearcher(none, "en", { google: false, wizz: false, ryanair: false, aviasales: true }, { blocked() {}, failed() {} }, { avia, sleep: async () => {} });
    const first = await s.legs(["TLV"], ["WAW", "KRK"], ["2027-03-10"], 1);
    expect(first).toEqual([]);
    expect(s.missing()).toEqual(["Aviasales"]);
    const before = asked.length;
    down = false;
    expect(s.retryUnanswered()).toBe(1);
    const second = await s.legs(["TLV"], ["WAW", "KRK"], ["2027-03-10"], 1);
    expect(second.map((o) => o.totalUsd)).toEqual([99]);
    expect(asked.slice(before).every((u) => u.includes("WAW"))).toBe(true); // Krakow came from the cache
    expect(s.missing()).toEqual([]);
  }, 30_000);
});
