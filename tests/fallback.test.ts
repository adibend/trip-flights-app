// A search with no price always gets an answer: flights with a stop, airports nearby, sources that
// didn't answer, or "nothing on these dates", and always the links to check the sites by hand.
// Started from a real case: TLV → Basel, direct only, came back as a bare "no flights found".
// The Google search itself is faked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Offer } from "../src/types";

type Row = { usd: number; stops: number };
let table: Record<string, Row> = {};
let refuse = false;
const calls: string[] = [];
vi.mock("../src/google", () => {
  class GoogleBlocked extends Error {}
  return {
    GoogleBlocked,
    searchGoogle: vi.fn(async (_h: unknown, from: string, to: string, date: string, pax: number): Promise<Offer[]> => {
      calls.push(`${from}-${to}`);
      if (refuse) throw new GoogleBlocked("Google refused the requests");
      const row = table[`${from}-${to}`];
      return row ? [{ source: "google", from, to, depDate: date, depTime: "10:00", totalUsd: row.usd, pax, airlines: ["Swiss"], stops: row.stops, bookUrl: "g" }] : [];
    }),
  };
});
const { checkTrip } = await import("../src/check");
const { DEFAULT_RULES } = await import("../src/search");
const { defaultMulti } = await import("../src/groups");
const { noFlightsAnswer } = await import("../src/simple");
const { parsePlaces, regionOf } = await import("../src/airports");
const { nearbyAirports, kmBetween } = await import("../src/coords");

// Basel has only flights with a stop; Zurich (close by) has direct ones.
const BASEL: Record<string, Row> = {
  "TLV-BSL": { usd: 300, stops: 1 }, "BSL-TLV": { usd: 350, stops: 1 },
  "TLV-ZRH": { usd: 200, stops: 0 }, "ZRH-TLV": { usd: 210, stops: 0 },
};
const only = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, BASEL[k]]));

const http = { async getText() { return { status: 200, text: "" }; }, async postJson() { return { status: 200, json: {} }; }, async getJson() { return {}; }, async cookie() { return undefined; } };
const run = (to: string, o: { fallback?: boolean; directOnly?: boolean; oneWay?: boolean } = {}) => {
  const directOnly = o.directOnly ?? true;
  return checkTrip(http, {
    kind: "simple",
    simple: { from: "TLV", to, departFrom: "2027-08-01", departTo: "2027-08-01", oneWay: !!o.oneWay, returnFrom: "2027-08-08", returnTo: "2027-08-08", pax: 2 },
    multi: defaultMulti(), rules: { ...DEFAULT_RULES, directOnly, maxStops: directOnly ? 0 : 1 }, lastPrices: {},
  }, "en", { google: true, wizz: false, ryanair: false, aviasales: false }, { blocked() {}, failed() {} }, { fallback: o.fallback ?? true, sleep: async () => {} });
};
/** The answer the trip screen shows for a search, and a check that it is never empty. */
const answer = async (to: string, o: Parameters<typeof run>[1] = {}) => {
  const r = await run(to, o);
  expect(r.best).toBeNull();
  const a = noFlightsAnswer(r.simpleSaved!.fallback, o.directOnly ?? true);
  expect(a.title).toBeTruthy();
  expect(a.stops || a.nearby || a.note != null, "the screen would have nothing to say").toBe(true);
  expect(a.sites).toBe(true);
  return { r, a, fb: r.simpleSaved!.fallback };
};

beforeEach(() => { table = { ...BASEL }; refuse = false; calls.length = 0; });

describe("a search with no price always gets an answer", () => {
  it("Basel, direct only (a real case): flights with a stop and a direct flight to Zurich", async () => {
    const { a, fb } = await answer("BSL");
    expect(a).toMatchObject({ title: "fbNoDirect", stops: true, nearby: true, note: null });
    expect(fb!.stops).toEqual({ best: 650, count: 2 });
    expect(fb!.nearby[0]).toMatchObject({ code: "ZRH", best: 410 });
    expect(fb!.nearby[0].km).toBeLessThan(100);
  });

  it("only flights with a stop", async () => {
    table = only("TLV-BSL", "BSL-TLV");
    const { a } = await answer("BSL");
    expect(a).toMatchObject({ title: "fbNoDirect", stops: true, nearby: false, note: null });
  });

  it("only airports nearby", async () => {
    table = only("TLV-ZRH", "ZRH-TLV");
    const { a } = await answer("BSL");
    expect(a).toMatchObject({ title: "fbNoDirect", stops: false, nearby: true, note: null });
  });

  it("nothing at all: says so and suggests other dates", async () => {
    table = {};
    const { a } = await answer("BSL");
    expect(a).toMatchObject({ title: "fbNoDirect", stops: false, nearby: false, note: "fbNothing" });
  });

  it("sources that didn't answer: says which, not 'no flights'", async () => {
    refuse = true;
    const { a, fb } = await answer("BSL");
    expect(fb!.refused).toEqual(["Google"]);
    expect(a).toMatchObject({ title: "fbRefused", note: "fbRefusedNote" });
  }, 30_000); // a refusing source is asked once more at the end

  it("stops allowed and still nothing: no 'direct' wording", async () => {
    table = {};
    const { a } = await answer("BSL", { directOnly: false });
    expect(a).toMatchObject({ title: "fbNoFlights", note: "fbNothing" });
  });

  it("one way", async () => {
    const { a, fb } = await answer("BSL", { oneWay: true });
    expect(a.stops && a.nearby).toBe(true);
    expect(fb!.stops.best).toBe(300);
    expect(fb!.nearby[0]).toMatchObject({ code: "ZRH", best: 200 });
  });

  it("a background check (no alternatives looked for) asks for a new search", async () => {
    const { a, fb } = await answer("BSL", { fallback: false });
    expect(fb).toBeUndefined();
    expect(a.note).toBe("fbSearchAgain");
    expect(calls.some((c) => c.includes("ZRH"))).toBe(false); // no extra searches in the background
  });

  it("direct flights found: no extra searches", async () => {
    const r = await run("ZRH");
    expect(r.best).toBe(410);
    expect(r.simpleSaved!.fallback).toBeUndefined();
    expect(calls.every((c) => c.includes("ZRH"))).toBe(true);
  });

  it("with stops allowed, the trip simply finds them", async () => {
    expect((await run("BSL", { directOnly: false })).best).toBe(650);
  });
});

describe("regions and nearby airports", () => {
  it("turns a region typed by name into its airports", () => {
    expect(parsePlaces("Black Forest")).toEqual(["BSL", "ZRH", "STR", "SXB", "FKB"]);
    expect(parsePlaces("היער השחור")).toEqual(["BSL", "ZRH", "STR", "SXB", "FKB"]);
    expect(parsePlaces("Dolomites · region (VCE,TSF,VRN,INN,BZO)")).toEqual(["VCE", "TSF", "VRN", "INN", "BZO"]);
    expect(regionOf("טוסקנה")?.codes).toContain("FLR");
    expect(parsePlaces("FKB")).toEqual(["FKB"]);
  });

  it("finds the airports within about two hours, nearest first", () => {
    expect(nearbyAirports(["BSL"]).map((a) => a.code)).toEqual(["ZRH", "SXB", "FKB"]);
    expect(kmBetween("BSL", "ZRH")).toBeGreaterThan(50);
    expect(nearbyAirports(["TLV"])[0]).toMatchObject({ code: "HFA" });
  });
});
