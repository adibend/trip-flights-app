// Daily rescue: who gets an email (a made-up day), and what the two emails say.
import { describe, expect, it } from "vitest";
import type { CheckResult } from "../src/check";
import type { LogEntry } from "../src/cloud";
import { defaultMulti } from "../src/groups";
import { failedSearches, fixMail, noticeMail, tripFromDoc, whatWeFound } from "../src/rescue";
import { DEFAULT_RULES } from "../src/search";
import type { Offer } from "../src/types";

const log = (time: string, email: string, message: string, kind: LogEntry["kind"] = "search"): LogEntry => ({ time, uid: email.split("@")[0], email, build: 84, kind, message });
// A made-up activity log.
const LOGS: LogEntry[] = [
  log("2027-03-02T08:33:00Z", "dana@example.com", "Tel Aviv → Basel: no flights (2s)"),
  log("2027-03-02T08:34:00Z", "dana@example.com", "Tel Aviv → Basel: no flights (4s)"),
  log("2027-03-02T08:36:00Z", "dana@example.com", "Tel Aviv → FKB: no flights (2s)"),
  log("2027-03-02T08:39:00Z", "dana@example.com", "Plan with AI: a family trip to Switzerland → simple trip Zurich family trip", "ai"),
  log("2027-03-02T08:40:00Z", "dana@example.com", "Zurich family trip: cheapest $980 (7s)"),
  log("2027-02-24T09:05:00Z", "admin@example.com", "Trip to warsaw: cheapest $263 (3s)"),
  log("2027-03-02T10:00:00Z", "admin@example.com", "Test: no flights (1s)"),
  log("2027-03-02T11:00:00Z", "yoav@example.com", "Couple + Family → Cluj: 0 itineraries (40s)"),
  log("2027-03-02T11:05:00Z", "yoav@example.com", "Couple + Family → Cluj: 3 itineraries (35s)"),
];

describe("who needs rescuing", () => {
  const found = failedSearches(LOGS, "2027-03-01T00:00:00Z", (e) => e === "admin@example.com");

  it("Basel and FKB, once each, the latest search", () => {
    expect(found.map((f) => [f.email, f.tripName, f.time])).toEqual([
      ["dana@example.com", "Tel Aviv → Basel", "2027-03-02T08:34:00Z"],
      ["dana@example.com", "Tel Aviv → FKB", "2027-03-02T08:36:00Z"],
    ]);
  });

  it("not someone who found a price for the same trip afterwards, not the admin, not older searches", () => {
    expect(found.some((f) => f.email === "yoav@example.com")).toBe(false);
    expect(found.some((f) => f.email === "admin@example.com")).toBe(false);
    expect(failedSearches(LOGS, "2027-03-03T00:00:00Z")).toEqual([]);
  });
});

const trip = {
  id: "t1", name: "Tel Aviv → Basel", kind: "simple" as const, multi: defaultMulti(), rules: { ...DEFAULT_RULES }, lastPrices: {},
  simple: { from: "TLV", to: "BSL", departFrom: "2027-08-01", departTo: "2027-08-03", oneWay: false, returnFrom: "2027-08-12", returnTo: "2027-08-14", pax: 4 },
};
const result = (over: Partial<CheckResult>): CheckResult => ({ time: "", best: null, byCity: {}, legs: {}, observed: {}, snapshot: { legs: {}, alts: {}, destFlights: [] }, dropped: [], missing: [], ...over });
const offer = (from: string, to: string, d: string, usd: number, stops = 0): Offer => ({ source: "google", from, to, depDate: d, depTime: "10:00", totalUsd: usd, pax: 4, airlines: ["Swiss"], stops, bookUrl: "g" });

describe("the trip saved to the account", () => {
  it("is read back from its JSON", () => {
    const t = tripFromDoc("t1", { name: "Tel Aviv → Basel", data: JSON.stringify(trip) });
    expect(t?.simple.to).toBe("BSL");
    expect(t?.name).toBe("Tel Aviv → Basel");
    expect(tripFromDoc("x", { data: "not json" })).toBeNull();
  });
});

describe("what the new search found", () => {
  it("no direct flight: flights with a stop and an airport nearby", () => {
    const f = whatWeFound(trip, result({ simpleSaved: { time: "", outbound: [], inbound: [], fallback: { stops: { best: 1480, count: 14 }, nearby: [{ code: "ZRH", km: 79, best: 1210 }] } } }));
    expect(f.kind).toBe("alternatives");
    expect(f.lines.map((l) => l.he)).toEqual(["14 טיסות עם עצירה אחת, החל מ-$1,480 לכל הטיול (אין טיסה ישירה בתאריכים האלה)", "טיסה ישירה לציריך (ZRH), 79 ק״מ משם: החל מ-$1,210"]);
  });

  it("a price this time: the flights", () => {
    const f = whatWeFound(trip, result({ best: 1300, simpleSaved: { time: "", outbound: [offer("TLV", "BSL", "2027-08-02", 600)], inbound: [offer("BSL", "TLV", "2027-08-13", 700)] } }));
    expect(f.kind).toBe("price");
    expect(f.lines[0].en).toBe("02/08 Tel Aviv → Basel, Swiss, direct, $600");
  });

  it("nothing, or sources that didn't answer: says so honestly", () => {
    expect(whatWeFound(trip, result({ simpleSaved: { time: "", outbound: [], inbound: [], fallback: { stops: { best: null, count: 0 }, nearby: [] } } })).kind).toBe("nothing");
    const refused = whatWeFound(trip, result({ simpleSaved: { time: "", outbound: [], inbound: [], fallback: { stops: { best: null, count: 0 }, nearby: [], refused: ["Google"] } } }));
    expect(refused.lines[0].he).toMatch(/Google לא ענו/);
  });
});

describe("the two emails", () => {
  it("first: I noticed you searched for a flight to Basel", () => {
    const m = noticeMail("dana@example.com", "דנה כהן", trip, "he", "https://app/");
    expect(m.to).toBe("dana@example.com");
    expect(m.subject).toBe("ראיתי שחיפשת טיסה לבאזל");
    expect(m.text).toContain("שלום דנה,");
    expect(m.text).toContain("זה היה באג אצלנו");
    expect(m.html).toContain('dir="rtl"');
  });

  it("then: what I found, with the prices and a link to the trip", () => {
    const f = whatWeFound(trip, result({ simpleSaved: { time: "", outbound: [], inbound: [], fallback: { stops: { best: 1480, count: 14 }, nearby: [{ code: "ZRH", km: 79, best: 1210 }] } } }));
    const m = fixMail("dana@example.com", "דנה כהן", trip, f, "he", "https://app/");
    expect(m.subject).toBe("בדקתי את החיפוש לבאזל: יש אפשרויות");
    expect(m.text).toContain("ציריך");
    expect(m.text).toContain("$1,210");
    expect(m.html).toContain("https://app/");
    expect(m.text).not.toMatch(/undefined|NaN/);
    const en = fixMail("x@y.z", "", trip, { kind: "price", usd: 1300, lines: [] }, "en", "https://app/");
    expect(en.subject).toBe("Found: flights to Basel from $1,300");
  });
});
