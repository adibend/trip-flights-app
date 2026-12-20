// The search relay on the server: who may use it, which sites it reaches, and what it passes on.
import { describe, expect, it, vi, afterEach } from "vitest";
import worker, { relayAllowed } from "../worker/ai.js";

afterEach(() => vi.unstubAllGlobals());
const env = { GROQ_API_KEY: "k", RELAY_TEST_KEY: "probe-key" };
const call = (body, headers = {}) =>
  worker.fetch(new Request("https://x.workers.dev/relay", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), env);

describe("search relay", () => {
  it("allows only the three flight sites", () => {
    expect(relayAllowed("https://www.google.com/travel/flights/search?tfs=x")).toBe(true);
    expect(relayAllowed("https://be.wizzair.com/27.1.0/Api/search/timetable")).toBe(true);
    expect(relayAllowed("https://www.ryanair.com/api/farfnd/v4/oneWayFares/STN/BGY/cheapestPerDay")).toBe(true);
    expect(relayAllowed("https://www.google.com/search?q=x")).toBe(false);
    expect(relayAllowed("http://www.google.com/travel/flights")).toBe(false);
    expect(relayAllowed("https://www.google.com.evil.com/travel/flights")).toBe(false);
    expect(relayAllowed("https://169.254.169.254/")).toBe(false);
    expect(relayAllowed("not a url")).toBe(false);
  });

  it("refuses callers who are not signed in", async () => {
    const r = await call({ url: "https://www.google.com/travel/flights" });
    expect(r.status).toBe(401);
    const w = await call({ url: "https://www.google.com/travel/flights" }, { "x-relay-test": "wrong" });
    expect(w.status).toBe(401);
  });

  it("refuses other sites even with a valid key", async () => {
    const r = await call({ url: "https://example.com/" }, { "x-relay-test": "probe-key" });
    expect(r.status).toBe(403);
  });

  it("passes the request on with only safe headers, and returns status, text and cookies", async () => {
    const seen = [];
    vi.stubGlobal("fetch", async (url, init) => {
      seen.push({ url, init });
      return new Response("<html>ok</html>", { status: 200, headers: { "set-cookie": "a=1; Path=/" } });
    });
    const r = await call(
      { url: "https://www.wizzair.com/en-gb", method: "GET", headers: { "User-Agent": "UA", Cookie: "b=2", Authorization: "steal", "X-Forwarded-For": "1.2.3.4" } },
      { "x-relay-test": "probe-key" },
    );
    const out = await r.json();
    expect(out.status).toBe(200);
    expect(out.text).toContain("ok");
    expect(out.setCookie[0]).toContain("a=1");
    expect(seen[0].url).toBe("https://www.wizzair.com/en-gb");
    expect(Object.keys(seen[0].init.headers).sort()).toEqual(["Cookie", "User-Agent"]);
  });
});
