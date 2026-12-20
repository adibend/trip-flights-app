// The shared AI server: token check, approval, daily limit, key never sent to the app.
import { beforeAll, describe, expect, it, vi } from "vitest";
import worker, { verifyToken } from "../worker/ai.js";

const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let keyPair, jwk;
beforeAll(async () => {
  keyPair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  jwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});
async function token(claims, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const head = enc({ alg: "RS256", kid, typ: "JWT" });
  const body = enc({ aud: "trip-flights", iss: "https://securetoken.google.com/trip-flights", sub: "uid1", iat: now, exp: now + 3600, email: "sister@example.com", email_verified: true, ...claims });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

describe("Firebase token check", () => {
  it("accepts a valid token and rejects tampered, foreign or expired ones", async () => {
    const keys = async () => [jwk];
    expect((await verifyToken(await token({}), undefined, keys))?.sub).toBe("uid1");
    expect(await verifyToken(await token({ aud: "other-project" }), undefined, keys)).toBeNull();
    expect(await verifyToken(await token({ exp: 1 }), undefined, keys)).toBeNull();
    expect(await verifyToken(await token({}, "unknown"), undefined, keys)).toBeNull();
    const t = await token({});
    const forged = t.split(".");
    forged[1] = enc({ aud: "trip-flights", iss: "https://securetoken.google.com/trip-flights", sub: "someone-else", iat: 1, exp: 9e9 });
    expect(await verifyToken(forged.join("."), undefined, keys)).toBeNull();
  });
});

describe("AI server", () => {
  function setup(profile) {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("jwk")) return new Response(JSON.stringify({ keys: [jwk] }));
      if (String(url).includes("firestore") && (init.method ?? "GET") === "GET") return new Response(JSON.stringify({ fields: profile }), { status: profile ? 200 : 403 });
      if (String(url).includes("firestore")) return new Response("{}");
      if (String(url).includes("api.groq.com")) return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }], usage: { total_tokens: 900 } }));
      return new Response("?", { status: 404 });
    });
    return calls;
  }
  const req = async (tok, body = { messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }] }) =>
    new Request("https://ai.example/chat", { method: "POST", headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify(body) });
  const env = { GROQ_API_KEY: "gsk_secret" };
  const day = new Date().toISOString().slice(0, 10);

  it("answers an approved user, counts the request and never returns the key", async () => {
    const calls = setup({ status: { stringValue: "active" }, aiDailyLimit: { integerValue: "30" }, aiDay: { stringValue: day }, aiToday: { integerValue: "4" }, aiCalls: { integerValue: "10" } });
    const r = await worker.fetch(await req(await token({})), env);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body).toMatchObject({ choices: [{ message: { content: '{"ok":1}' } }], remaining: 25, limit: 30, model: "openai/gpt-oss-120b" });
    expect(JSON.stringify(body)).not.toContain("gsk_secret");
    const groq = calls.find((c) => c.url.includes("groq"));
    expect(groq.init.headers.authorization).toBe("Bearer gsk_secret");
    expect(JSON.parse(groq.init.body).model).toBe("openai/gpt-oss-120b");
    const commit = calls.find((c) => c.url.endsWith(":commit"));
    const w = JSON.parse(commit.init.body).writes[0];
    expect(w.update.name).toContain("/users/uid1");
    expect(w.updateTransforms).toEqual([
      { fieldPath: "aiToday", increment: { integerValue: "1" } },
      { fieldPath: "aiCalls", increment: { integerValue: "1" } },
      { fieldPath: "aiTokens", increment: { integerValue: "900" } },
    ]);
    expect(w.updateMask.fieldPaths).toEqual([]); // same day: only the atomic adds, never status or limit
    expect(JSON.stringify(w)).not.toContain("status");
  });
  it("refuses signed-out, waiting and blocked users", async () => {
    setup({ status: { stringValue: "pending" } });
    expect((await worker.fetch(await req("not-a-token"), env)).status).toBe(401);
    let r = await worker.fetch(await req(await token({})), env);
    expect([r.status, (await r.json()).error]).toEqual([403, "not_approved"]);
    setup({ status: { stringValue: "blocked" } });
    r = await worker.fetch(await req(await token({})), env);
    expect([r.status, (await r.json()).error]).toEqual([403, "blocked"]);
  });
  it("stops at the daily limit and starts again on a new day", async () => {
    setup({ status: { stringValue: "active" }, aiDailyLimit: { integerValue: "5" }, aiDay: { stringValue: day }, aiToday: { integerValue: "5" } });
    const r = await worker.fetch(await req(await token({})), env);
    expect([r.status, (await r.json()).error]).toEqual([429, "daily_limit"]);
    setup({ status: { stringValue: "active" }, aiDailyLimit: { integerValue: "5" }, aiDay: { stringValue: "2020-01-01" }, aiToday: { integerValue: "5" } });
    expect((await worker.fetch(await req(await token({})), env)).status).toBe(200);
  });
  it("lets the admin in before approval and says when the key is missing", async () => {
    setup({ status: { stringValue: "pending" } });
    expect((await worker.fetch(await req(await token({ email: "adibend@gmail.com" })), env)).status).toBe(200);
    expect((await worker.fetch(await req(await token({})), {})).status).toBe(503);
  });
});

describe("admin page IP lock", () => {
  it("lets in only listed IPs or prefixes", async () => {
    const { ipAllowed } = await import("../worker/ai.js");
    expect(ipAllowed("84.229.10.20", "84.229.10.20")).toBe(true);
    expect(ipAllowed("84.229.10.21", "84.229.10.20")).toBe(false);
    expect(ipAllowed("2a02:14f:1:2:aaaa::1", "84.229.10.20, 2a02:14f:1:2:*")).toBe(true);
    expect(ipAllowed("2a02:14f:1:3::1", "2a02:14f:1:2:*")).toBe(false);
    expect(ipAllowed("84.229.10.20", "")).toBe(false);
    expect(ipAllowed("", "84.229.10.20")).toBe(false);
  });
  it("refuses /admin from other networks and serves it from home", async () => {
    const assets = { fetch: vi.fn(async () => new Response("<html>admin</html>", { headers: { "content-type": "text/html" } })) };
    const req = (ip) => new Request("https://x.workers.dev/admin/", { headers: { "cf-connecting-ip": ip } });
    const away = await worker.fetch(req("1.2.3.4"), { ADMIN_IPS: "84.229.10.20", ASSETS: assets });
    expect(away.status).toBe(403);
    expect(await away.text()).toContain("Not available from this network");
    expect(assets.fetch).not.toHaveBeenCalled();
    const home = await worker.fetch(req("84.229.10.20"), { ADMIN_IPS: "84.229.10.20", ASSETS: assets });
    expect(home.status).toBe(200);
    expect(home.headers.get("cache-control")).toBe("no-store");
    expect((await worker.fetch(req("84.229.10.20"), { ASSETS: assets })).status).toBe(403); // no list: nobody
  });
});

describe("new user waiting for approval", () => {
  function setup(status) {
    const sent = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (String(url).includes("jwk")) return new Response(JSON.stringify({ keys: [jwk] }));
      if (String(url).includes("firestore")) return new Response(JSON.stringify({ fields: { status: { stringValue: status }, name: { stringValue: "Sis <b>" } } }));
      if (String(url).includes("resend")) {
        sent.push(JSON.parse(init.body));
        return new Response("{}");
      }
      return new Response("{}", { status: 404 });
    });
    return sent;
  }
  const ask = async (uid, env = { RESEND_API_KEY: "re_x" }) =>
    (await worker.fetch(new Request("https://srv.dev/signup-notice", { method: "POST", headers: { authorization: `Bearer ${await token({ sub: uid })}` } }), env)).json();

  it("emails the admin once a day for a waiting user, escaping the name", async () => {
    const sent = setup("pending");
    expect((await ask("wait1")).sent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain("waiting for approval");
    expect(sent[0].html).toContain("Sis &lt;b&gt;");
    expect(sent[0].html).toContain("https://srv.dev/admin/");
    expect((await ask("wait1")).reason).toBe("already_sent");
    expect(sent).toHaveLength(1);
  });

  it("sends nothing for approved users, without the key, or when signed out", async () => {
    const sent = setup("active");
    expect((await ask("ok1")).reason).toBe("not_waiting");
    expect((await ask("wait2", {})).reason).toBe("not_configured");
    const r = await worker.fetch(new Request("https://srv.dev/signup-notice", { method: "POST" }), { RESEND_API_KEY: "re_x" });
    expect(r.status).toBe(401);
    expect(sent).toHaveLength(0);
  });
});

describe("feedback", () => {
  const send = async (body, env = { RESEND_API_KEY: "re_x" }, uid = "fb1") =>
    worker.fetch(new Request("https://srv.dev/feedback", { method: "POST", headers: { authorization: `Bearer ${await token({ sub: uid })}`, "content-type": "application/json" }, body: JSON.stringify(body) }), env);
  it("emails the feedback to the admin, escaped, with where it came from", async () => {
    const mails = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (String(url).includes("jwk")) return new Response(JSON.stringify({ keys: [jwk] }));
      if (String(url).includes("resend")) mails.push(JSON.parse(init.body));
      return new Response("{}");
    });
    const r = await send({ text: "Search <is> slow", where: "trip/flights", version: "v3.0.0", build: 71 });
    expect((await r.json()).sent).toBe(true);
    expect(mails[0].html).toContain("Search &lt;is&gt; slow");
    expect(mails[0].html).toContain("trip/flights");
    expect((await send({ text: "  " })).status).toBe(400);
    for (let i = 0; i < 10; i++) await send({ text: "x" }, undefined, "fb2");
    expect((await send({ text: "x" }, undefined, "fb2")).status).toBe(429);
  });
  it("refuses callers who are not signed in", async () => {
    const r = await worker.fetch(new Request("https://srv.dev/feedback", { method: "POST", body: "{}" }), { RESEND_API_KEY: "re_x" });
    expect(r.status).toBe(401);
  });
});
