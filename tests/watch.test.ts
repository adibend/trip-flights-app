// Server price watch: who gets an email and when (checkTrip is faked; the search itself is tested elsewhere).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "../src/alerts";

let next: { best: number | null; snapshot: Snapshot } = { best: 300, snapshot: { legs: {}, alts: {}, destFlights: [] } };
vi.mock("../src/check", () => ({ checkTrip: vi.fn(async () => ({ time: "", byCity: {}, legs: {}, observed: {}, dropped: [], ...next })) }));
const { watchTrip, wantsEmail, firstDay } = await import("../src/watch");
const { defaultSimple } = await import("../src/simple");
const { DEFAULT_RULES } = await import("../src/search");

const leg = (usd: number): Snapshot => ({ legs: { "TLV→LTN": { usd, source: "google", airline: "Wizz Air" } }, alts: {}, destFlights: [] });
const user = { uid: "u1", email: "sis@example.com", name: "Sis", lang: "he" as const };
const trip = (over: Record<string, unknown> = {}) => ({
  id: "t1", name: "לונדון", kind: "simple" as const, simple: { ...defaultSimple(), from: "TLV", to: "LTN", departFrom: "2027-07-29", departTo: "2027-07-29" },
  multi: {} as never, rules: DEFAULT_RULES, lastPrices: {}, x: { emailAlerts: true }, ...over,
});
const now = new Date("2027-01-10T08:00:00Z");

describe("price watch", () => {
  beforeEach(() => { next = { best: 300, snapshot: leg(300) }; });

  it("watches only trips with email alerts on that haven't flown yet", () => {
    expect(wantsEmail(trip(), "2027-01-10")).toBe(true);
    expect(wantsEmail(trip({ x: { emailAlerts: false } }), "2027-01-10")).toBe(false);
    expect(wantsEmail(trip({ x: {} }), "2027-01-10")).toBe(false);
    expect(wantsEmail(trip(), "2027-07-29")).toBe(false); // flies today: stop
    expect(firstDay(trip())).toBe("2027-07-29");
  });

  it("first check: a 'now watching' email in the user's language with the price", async () => {
    const o = await watchTrip({} as never, user, trip(), null, now, "https://app");
    expect(o.email?.to).toBe("sis@example.com");
    expect(o.email?.subject).toBe("מתחילים לעקוב: לונדון · $300");
    expect(o.email?.html).toContain('dir="rtl"');
    expect(o.email?.html).toContain("https://app");
    expect(o.state).toMatchObject({ best: 300, lastEmail: now.toISOString() });
  });

  it("no change: no email; a real drop: an email with the drop", async () => {
    const prev = { snapshot: leg(300), best: 300, lastRun: "x", lastEmail: "x" };
    next = { best: 295, snapshot: leg(295) };
    expect((await watchTrip({} as never, user, trip(), prev, now, "https://app")).email).toBeNull();
    next = { best: 250, snapshot: leg(250) };
    const o = await watchTrip({} as never, { ...user, lang: "en" }, trip(), prev, now, "https://app");
    expect(o.email?.subject).toBe("Price drop: לונדון · $250 (−$50)");
    expect(o.email?.text).toContain("TLV→LTN");
    expect(o.state.best).toBe(250);
  });

  it("the whole trip dropping enough counts even when no single leg does", async () => {
    const prev = { snapshot: { legs: {}, alts: {}, destFlights: [] }, best: 1000, lastRun: "x", lastEmail: null };
    next = { best: 900, snapshot: { legs: {}, alts: {}, destFlights: [] } };
    const o = await watchTrip({} as never, user, trip(), prev, now, "https://app");
    expect(o.email?.text).toContain("הטיול כולו ירד ב-$100");
  });

  it("escapes trip names in the email", async () => {
    const o = await watchTrip({} as never, user, trip({ name: "<b>x</b>" }), null, now, "https://app");
    expect(o.email?.html).not.toContain("<b>x</b>");
  });
});

describe("how often", () => {
  it("1, 2 or 3 times a day map to the morning, midday and evening runs (Israel time)", async () => {
    const { dueNow, slotOf } = await import("../src/watch");
    expect(slotOf(new Date("2027-01-10T05:41:00Z"))).toBe(0); // 07:41 in Israel
    expect(slotOf(new Date("2027-01-10T11:41:00Z"))).toBe(1); // 13:41
    expect(slotOf(new Date("2027-01-10T17:41:00Z"))).toBe(2); // 19:41
    expect(slotOf(new Date("2027-07-10T16:41:00Z"))).toBe(2); // 19:41 in summer time
    const at = (n: number) => [0, 1, 2].filter((s) => dueNow(trip({ x: { emailAlerts: true, emailPerDay: n } }), s));
    expect(at(1)).toEqual([0]);
    expect(at(2)).toEqual([0, 2]);
    expect(at(3)).toEqual([0, 1, 2]);
    expect([0, 1, 2].filter((s) => dueNow(trip({ x: { emailAlerts: true } }), s))).toEqual([0, 2]); // default: twice
  });
});
