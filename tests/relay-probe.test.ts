// Phase 0 of the web app plan: real searches on Google Flights, Wizz Air and Ryanair through the
// server's /relay, the way the web app will search. Skipped unless RELAY_URL and RELAY_KEY are set
// (.github/workflows/relay-probe.yml runs it every 2 hours and keeps the results in probe-results/).
import { appendFileSync } from "node:fs";
import { describe, it } from "vitest";
import type { Http } from "../src/http";
import { relayHttp } from "../src/relay-http";
import { searchGoogle } from "../src/google";
import { WizzClient } from "../src/wizz";
import { searchRyanair } from "../src/ryanair";

const URL_ = process.env.RELAY_URL ?? "";
const KEY = process.env.RELAY_KEY ?? "";
const OUT = process.env.PROBE_OUT ?? "probe.jsonl";
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Wraps the relay so a probe also sees every HTTP status the site answered. */
function watched(): { http: Http; statuses: number[] } {
  const statuses: number[] = [];
  const inner = relayHttp(URL_, async () => ({ "x-relay-test": KEY }));
  const http: Http = {
    async getText(u, h) {
      const r = await inner.getText(u, h);
      statuses.push(r.status);
      return r;
    },
    async postJson(u, b, h) {
      const r = await inner.postJson(u, b, h);
      statuses.push(r.status);
      return r;
    },
    getJson: (u) => inner.getJson(u),
    cookie: (u, n) => inner.cookie(u, n),
  };
  return { http, statuses };
}

async function probe(site: string, route: string, run: (http: Http) => Promise<unknown[]>, needOffers: boolean) {
  const { http, statuses } = watched();
  const t0 = Date.now();
  let offers = 0;
  let error = "";
  try {
    offers = (await run(http)).length;
  } catch (e) {
    error = String((e as Error).message ?? e).slice(0, 120);
  }
  const blocked = statuses.some((s) => s === 403 || s === 429 || s >= 500);
  const ok = !error && !blocked && (!needOffers || offers > 0);
  const row = { time: new Date().toISOString(), site, route, ok, offers, statuses, ms: Date.now() - t0, error };
  console.log(JSON.stringify(row));
  appendFileSync(OUT, JSON.stringify(row) + "\n");
}

describe.skipIf(!URL_ || !KEY)("search relay probe", () => {
  // Not part of the gate: what Google's page looks like through the relay, for each URL form.
  it("Google page diagnostics", async () => {
    const { encodeTfs } = await import("../src/tfs");
    const tfs = encodeURIComponent(encodeTfs([{ date: day(45), from: "TLV", to: "OTP" }], 2));
    const forms: Record<string, string> = {
      plain: `https://www.google.com/travel/flights?tfs=${tfs}&hl=en-US&curr=USD`,
      search: `https://www.google.com/travel/flights/search?tfs=${tfs}&hl=en-US&curr=USD`,
      gl: `https://www.google.com/travel/flights/search?tfs=${tfs}&hl=en&gl=us&curr=USD`,
    };
    for (const [form, url] of Object.entries(forms)) {
      const { http } = watched();
      const r = await http.getText(url, { "Accept-Language": "en-US,en;q=0.9" });
      const keys = [...r.text.matchAll(/key: '(ds:\d+)'/g)].map((m) => m[1]).join(",");
      const title = r.text.match(/<title>([^<]*)/)?.[1] ?? "-";
      const row = { time: new Date().toISOString(), site: "google-diag", route: form, ok: r.text.includes('class="ds:1"'), offers: 0, statuses: [r.status], ms: 0,
        error: `len=${r.text.length} title=${title} consent=${/consent\.google/.test(r.text)} keys=${keys}` };
      console.log(JSON.stringify(row));
      appendFileSync(OUT, JSON.stringify(row) + "\n");
    }
  }, 60_000);

  it("Google Flights", async () => {
    for (const [f, t, n] of [["TLV", "OTP", 45], ["TLV", "WAW", 60], ["LTN", "CLJ", 75]] as const)
      await probe("google", `${f}-${t}`, (h) => searchGoogle(h, f, t, day(n), 2, "en"), true);
  }, 180_000);

  it("Ryanair", async () => {
    for (const [f, t, n] of [["STN", "BGY", 45], ["TLV", "BUD", 60], ["DUB", "STN", 75]] as const) {
      const days = [0, 1, 2, 3, 4, 5, 6].map((k) => day(n + k));
      await probe("ryanair", `${f}-${t}`, (h) => searchRyanair(h, f, t, days, 2, "en"), false);
    }
  }, 180_000);

  it("Wizz Air", async () => {
    for (const [f, t, n] of [["TLV", "OTP", 45], ["LTN", "CLJ", 60], ["TLV", "BUD", 75]] as const)
      await probe("wizz", `${f}-${t}`, (h) => new WizzClient(h, "en").search(f, t, day(n), 2), false);
  }, 180_000);
});
