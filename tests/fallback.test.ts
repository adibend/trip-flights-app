// "No direct flights" is never a bare "no flights": flights with a stop and nearby airports,
// regions typed by name, and nearby-airport distances. The Google search itself is faked.
import { describe, expect, it, vi } from "vitest";
import type { Offer } from "../src/types";

// Basel has only flights with a stop; Zurich (close by) has direct ones.
const table: Record<string, { usd: number; stops: number }> = {
  "TLV-BSL": { usd: 300, stops: 1 }, "BSL-TLV": { usd: 350, stops: 1 },
  "TLV-ZRH": { usd: 200, stops: 0 }, "ZRH-TLV": { usd: 210, stops: 0 },
};
const calls: string[] = [];
vi.mock("../src/google", () => ({
  GoogleBlocked: class extends Error {},
  searchGoogle: vi.fn(async (_h: unknown, from: string, to: string, date: string, pax: number): Promise<Offer[]> => {
    calls.push(`${from}-${to}`);
    const row = table[`${from}-${to}`];
    return row ? [{ source: "google", from, to, depDate: date, depTime: "10:00", totalUsd: row.usd, pax, airlines: ["Swiss"], stops: row.stops, bookUrl: "g" }] : [];
  }),
}));
const { checkTrip } = await import("../src/check");
const { DEFAULT_RULES } = await import("../src/search");
const { defaultMulti } = await import("../src/groups");
const { parsePlaces, regionOf } = await import("../src/airports");
const { nearbyAirports, kmBetween } = await import("../src/coords");

const input = (to: string, directOnly = true) => ({
  kind: "simple" as const,
  simple: { from: "TLV", to, departFrom: "2027-08-01", departTo: "2027-08-01", oneWay: false, returnFrom: "2027-08-08", returnTo: "2027-08-08", pax: 2 },
  multi: defaultMulti(), rules: { ...DEFAULT_RULES, directOnly, maxStops: directOnly ? 0 : 1 }, lastPrices: {},
});
const run = (to: string, fallback: boolean, directOnly = true) =>
  checkTrip({ async getText() { return { status: 200, text: "" }; }, async postJson() { return { status: 200, json: {} }; }, async getJson() { return {}; }, async cookie() { return undefined; } },
    input(to, directOnly), "en", { google: true, wizz: false, ryanair: false }, { blocked() {}, failed() {} }, { fallback });

describe("no direct flights", () => {
  it("reports the flights with a stop it left out and a direct flight to an airport nearby", async () => {
    const r = await run("BSL", true);
    expect(r.best).toBeNull();
    const fb = r.simpleSaved!.fallback!;
    expect(fb.stops).toEqual({ best: 650, count: 2 });
    expect(fb.nearby[0]).toMatchObject({ code: "ZRH", best: 410 });
    expect(fb.nearby[0].km).toBeLessThan(100);
  });

  it("does nothing extra when direct flights exist or when not asked (background checks)", async () => {
    calls.length = 0;
    const ok = await run("ZRH", true);
    expect(ok.best).toBe(410);
    expect(ok.simpleSaved!.fallback).toBeUndefined();
    const quiet = await run("BSL", false);
    expect(quiet.simpleSaved!.fallback).toBeUndefined();
    expect(calls.filter((c) => c.includes("ZRH")).length).toBe(2); // only the ZRH trip itself
  });

  it("with stops allowed, the trip simply finds them", async () => {
    const r = await run("BSL", true, false);
    expect(r.best).toBe(650);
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
    const n = nearbyAirports(["BSL"]);
    expect(n.map((a) => a.code)).toEqual(["ZRH", "SXB", "FKB"]);
    expect(kmBetween("BSL", "ZRH")).toBeGreaterThan(50);
    expect(nearbyAirports(["TLV"])[0]).toMatchObject({ code: "HFA" });
  });
});
