// The web app's relay client: wraps requests for /relay, keeps cookies, reports refusals.
import { describe, expect, it } from "vitest";
import { relayHttp } from "../src/relay-http";

describe("relayHttp", () => {
  it("sends each request to /relay with the sign-in token and keeps cookies", async () => {
    const sent: any[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      sent.push({ url, auth: (init.headers as any).authorization, body: JSON.parse(init.body as string) });
      return new Response(JSON.stringify({ status: 200, text: '{"x":1}', setCookie: ["RequestVerificationToken=abc; Path=/"] }));
    }) as unknown as typeof fetch;
    const http = relayHttp("https://srv/", async () => ({ authorization: "Bearer T" }), fake);
    expect((await http.getText("https://www.wizzair.com/en-gb")).status).toBe(200);
    expect(await http.cookie("https://be.wizzair.com", "RequestVerificationToken")).toBe("abc");
    const p = await http.postJson("https://be.wizzair.com/api", { a: 1 });
    expect(p.json).toEqual({ x: 1 });
    expect(sent[0].url).toBe("https://srv/relay");
    expect(sent[0].auth).toBe("Bearer T");
    expect(sent[1].body.method).toBe("POST");
    expect(sent[1].body.body).toBe('{"a":1}');
    expect(sent[1].body.headers.Cookie).toBe("RequestVerificationToken=abc");
  });

  it("waits and sends again when the server says slow down, then reports it if it stays", async () => {
    let calls = 0;
    const waited: number[] = [];
    const fake = (async () => (calls++, new Response(JSON.stringify({ error: "slow_down", retryAfter: 7 }), { status: 429 }))) as unknown as typeof fetch;
    const r = await relayHttp("https://srv", async () => ({}), fake, async (ms) => void waited.push(ms)).getText("https://www.google.com/travel/flights");
    expect(r.status).toBe(429);
    expect(calls).toBe(4);
    expect(waited).toEqual([7000, 7000, 7000]);
  });
  it("a slow-down that clears gets the site's answer", async () => {
    let calls = 0;
    const fake = (async () => (++calls === 1 ? new Response(JSON.stringify({ error: "slow_down", retryAfter: 1 }), { status: 429 }) : new Response(JSON.stringify({ status: 200, text: "ok" })))) as unknown as typeof fetch;
    const r = await relayHttp("https://srv", async () => ({}), fake, async () => {}).getText("https://www.google.com/travel/flights");
    expect(r).toEqual({ status: 200, text: "ok" });
  });
  it("a moment when the server can't be reached is tried again once", async () => {
    let calls = 0;
    const fake = (async () => {
      if (++calls === 1) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ status: 200, text: "ok" }));
    }) as unknown as typeof fetch;
    const r = await relayHttp("https://srv", async () => ({}), fake, async () => {}).getText("https://www.google.com/travel/flights");
    expect(r.status).toBe(200);
  });
});

describe("relayHttp open APIs", () => {
  it("reads currency rates directly, not through the relay", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ rates: { USD: 1.1 } }));
    }) as unknown as typeof fetch;
    const j = await relayHttp("https://srv", async () => ({}), fake).getJson("https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD");
    expect(j.rates.USD).toBe(1.1);
    expect(urls).toEqual(["https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD"]);
  });
});
