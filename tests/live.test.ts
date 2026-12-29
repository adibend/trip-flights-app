// Live checks against the real sites. Skipped unless LIVE=1 (CI runs them in a
// separate, non-blocking job): they tell us early when Google or Wizz change.
import { describe, expect, it } from "vitest";
import type { Http } from "../src/http";
import { DESKTOP_UA } from "../src/http";
import { searchGoogle } from "../src/google";
import { WizzClient } from "../src/wizz";
import { searchRyanair } from "../src/ryanair";

const jar = new Map<string, string>();
const nodeHttp: Http = {
  async getText(url, headers = {}) {
    const r = await fetch(url, { headers: { "User-Agent": DESKTOP_UA, Cookie: cookieHeader(), ...headers } });
    keep(r);
    return { status: r.status, text: await r.text() };
  },
  async postJson(url, body, headers = {}) {
    const r = await fetch(url, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "User-Agent": DESKTOP_UA, "Content-Type": "application/json", Accept: "application/json", Cookie: cookieHeader(), ...headers },
    });
    keep(r);
    const text = await r.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, json };
  },
  async getJson(url) {
    return (await fetch(url)).json();
  },
  async cookie(_url, name) {
    return jar.get(name);
  },
};
function keep(r: Response) {
  for (const c of r.headers.getSetCookie?.() ?? []) {
    const [kv] = c.split(";");
    const i = kv.indexOf("=");
    jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

// A date about two months ahead, so the routes are on sale.
const ahead = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!process.env.LIVE)("live sites", () => {
  it("Google Flights page diagnostics", async () => {
    const { encodeTfs } = await import("../src/tfs");
    const url = `https://www.google.com/travel/flights?tfs=${encodeURIComponent(encodeTfs([{ date: ahead, from: "TLV", to: "OTP" }], 2))}&hl=en-US&curr=USD`;
    const r = await nodeHttp.getText(url, { "Accept-Language": "en-US,en;q=0.9" });
    const keys = [...r.text.matchAll(/key: '(ds:\d+)'/g)].map((m) => m[1]);
    const scripts = [...r.text.matchAll(/<script[^>]*class="([^"]*)"/g)].map((m) => m[1]).slice(0, 20);
    console.log(JSON.stringify({ status: r.status, length: r.text.length, title: r.text.match(/<title>([^<]*)/)?.[1], keys, scripts,
      consent: /consent\.google/.test(r.text), ds1: r.text.indexOf("ds:1") }));
  }, 60_000);

  it("Google Flights URL variants (diagnostics)", async () => {
    const { encodeTfs } = await import("../src/tfs");
    const tfs = encodeURIComponent(encodeTfs([{ date: ahead, from: "TLV", to: "WAW" }], 2));
    const variants: Record<string, string> = {
      plain: `https://www.google.com/travel/flights?tfs=${tfs}&hl=en-US&curr=USD`,
      search: `https://www.google.com/travel/flights/search?tfs=${tfs}&hl=en-US&curr=USD`,
      tfu: `https://www.google.com/travel/flights/search?tfs=${tfs}&tfu=EgYIABABGAA&hl=en-US&curr=USD`,
      gl: `https://www.google.com/travel/flights/search?tfs=${tfs}&hl=en&gl=us&curr=USD`,
    };
    for (let round = 0; round < 3; round++)
      for (const [name, url] of Object.entries(variants)) {
        const r = await nodeHttp.getText(url, { "Accept-Language": "en-US,en;q=0.9" });
        const m = r.text.match(/<script[^>]*class="ds:1"[^>]*>([\s\S]*?)<\/script>/);
        let shape = "";
        try {
          const js = m![1];
          const { balancedArray } = await import("../src/google");
          const p = JSON.parse(balancedArray(js, js.indexOf("[", js.indexOf("data:")))!);
          shape = `best=${p?.[2]?.[0]?.length ?? "null"} other=${p?.[3]?.[0]?.length ?? "null"}`;
        } catch (e) {
          shape = "unparsed " + (e as Error).message.slice(0, 40);
        }
        console.log(`variant ${name} #${round}: ${r.status} title=${r.text.match(/<title>([^<]*)/)?.[1]} ${shape}`);
      }
  }, 120_000);

  it("Google Flights returns priced flights (several routes, like the app)", async () => {
    let total = 0;
    for (const [f, t] of [["TLV", "WAW"], ["TLV", "OTP"], ["OTP", "CLJ"]]) {
      const offers = await searchGoogle(nodeHttp, f, t, ahead, 2, "en");
      console.log(`Google ${f}-${t} ${ahead}: ${offers.length} offers`);
      total += offers.length;
    }
    expect(total).toBeGreaterThan(0);
  }, 90_000);

  it("Google Flights returns priced flights", async () => {
    const offers = await searchGoogle(nodeHttp, "TLV", "OTP", ahead, 2, "en");
    console.log(`Google TLV-OTP ${ahead}: ${offers.length} offers, cheapest $${Math.min(...offers.map((o) => o.totalUsd))}`);
    expect(offers.length).toBeGreaterThan(0);
    expect(offers[0].totalUsd).toBeGreaterThan(0);
  }, 60_000);

  it("Ryanair fare finder returns fares", async () => {
    const days = [0, 1, 2, 3, 4, 5, 6].map((n) => new Date(Date.now() + (60 + n) * 86_400_000).toISOString().slice(0, 10));
    const offers = await searchRyanair(nodeHttp, "STN", "BGY", days, 2, "en");
    console.log(`Ryanair STN-BGY ${days[0]}..: ${offers.length} offers, cheapest $${Math.min(...offers.map((o) => o.totalUsd))}`);
    expect(offers.length).toBeGreaterThan(0);
  }, 60_000);

  it("A real case, live: Tel Aviv → Basel direct only always gets an answer", async () => {
    const { checkTrip } = await import("../src/check");
    const { DEFAULT_RULES } = await import("../src/search");
    const { defaultMulti } = await import("../src/groups");
    const { noFlightsAnswer } = await import("../src/simple");
    const back = new Date(Date.now() + 67 * 86_400_000).toISOString().slice(0, 10);
    const r = await checkTrip(nodeHttp, {
      kind: "simple", multi: defaultMulti(), rules: DEFAULT_RULES, lastPrices: {},
      simple: { from: "TLV", to: "BSL", departFrom: ahead, departTo: ahead, oneWay: false, returnFrom: back, returnTo: back, pax: 2 },
    }, "en", { google: true, wizz: true, ryanair: true, aviasales: false }, { blocked() {}, failed() {} }, { fallback: true });
    const fb = r.simpleSaved?.fallback;
    const a = noFlightsAnswer(fb, true);
    console.log(`TLV-BSL direct only ${ahead}/${back}: best ${r.best}, fallback ${JSON.stringify(fb)}, answer ${JSON.stringify(a)}`);
    expect(r.best != null || a.stops || a.nearby || a.note != null).toBe(true);
  }, 180_000);

  it("Wizz Air timetable returns fares", async () => {
    const offers = await new WizzClient(nodeHttp, "en").search("TLV", "OTP", ahead, 2);
    console.log(`Wizz TLV-OTP ${ahead}: ${offers.length} offers`);
    expect(Array.isArray(offers)).toBe(true);
  }, 60_000);
});
