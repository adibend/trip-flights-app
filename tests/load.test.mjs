// Load test of the shared AI server: 20 users asking at the same moment, against a stand-in Groq
// that enforces the free plan's per-minute limits (30 requests, 8,000 tokens per model per minute).
import { beforeAll, describe, expect, it, vi } from "vitest";
import worker from "../worker/ai.js";

const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let keyPair, jwk;
beforeAll(async () => {
  keyPair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  jwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});
async function token(uid) {
  const now = Math.floor(Date.now() / 1000);
  const head = enc({ alg: "RS256", kid: "k1", typ: "JWT" });
  const body = enc({ aud: "trip-flights", iss: "https://securetoken.google.com/trip-flights", sub: uid, iat: now, exp: now + 3600, email: `${uid}@example.com`, email_verified: true });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

/** A stand-in Groq with per-model token buckets for one minute, and a stand-in profile store per user. */
function world({ tokensPerCall, tpm = 8000, rpm = 30, latencyMs = 40 }) {
  const used = {}; // model -> { tokens, requests }
  const profiles = {}; // uid -> fields
  const versions = {}; // uid -> write count, as the document's updateTime
  const counts = { groq: 0, busy: 0, byModel: {} };
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const u = String(url);
    if (u.includes("jwk")) return new Response(JSON.stringify({ keys: [jwk] }));
    if (u.endsWith(":commit")) {
      // Firestore applies the adds atomically: same here (one write at a time).
      const w = JSON.parse(init.body).writes[0];
      const uid = w.update.name.split("/users/")[1];
      const p = (profiles[uid] ??= { status: { stringValue: "active" } });
      if (w.currentDocument?.updateTime && w.currentDocument.updateTime !== String(versions[uid] ?? 0)) return new Response("{}", { status: 400 });
      versions[uid] = (versions[uid] ?? 0) + 1;
      for (const k of w.updateMask.fieldPaths) p[k] = w.update.fields[k];
      for (const tr of w.updateTransforms) p[tr.fieldPath] = { integerValue: String((Number(p[tr.fieldPath]?.integerValue) || 0) + Number(tr.increment.integerValue)) };
      return new Response("{}");
    }
    const m = u.match(/users\/([^?]+)/);
    if (m) {
      const uid = decodeURIComponent(m[1]);
      if ((init.method ?? "GET") === "GET") return new Response(JSON.stringify({ fields: profiles[uid] ?? { status: { stringValue: "active" } }, updateTime: String(versions[uid] ?? 0) }));
      Object.assign((profiles[uid] ??= { status: { stringValue: "active" } }), JSON.parse(init.body).fields);
      return new Response("{}");
    }
    if (u.includes("api.groq.com")) {
      counts.groq++;
      const { model } = JSON.parse(init.body);
      const b = (used[model] ??= { tokens: 0, requests: 0 });
      await new Promise((r) => setTimeout(r, latencyMs));
      if (b.requests + 1 > rpm || b.tokens + tokensPerCall > tpm) {
        counts.busy++;
        return new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429, headers: { "retry-after": "17" } });
      }
      b.requests++;
      b.tokens += tokensPerCall;
      counts.byModel[model] = (counts.byModel[model] ?? 0) + 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }], usage: { total_tokens: tokensPerCall } }), { headers: { "x-ratelimit-remaining-tokens": String(tpm - b.tokens) } });
    }
    return new Response("?", { status: 404 });
  });
  return { counts, profiles };
}

const ask = async (uid) => {
  const t0 = performance.now();
  const r = await worker.fetch(new Request("https://ai.example/chat", {
    method: "POST", headers: { authorization: `Bearer ${await token(uid)}` },
    body: JSON.stringify({ messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }] }),
  }), { GROQ_API_KEY: "k" });
  return { uid, status: r.status, body: await r.json(), ms: performance.now() - t0 };
};

describe("AI server under load (20 users at once)", () => {
  it("serves as many as the free plan allows, hands the rest a clear 'busy, wait N seconds', and mixes up nobody", async () => {
    const { counts, profiles } = world({ tokensPerCall: 2000 });
    const users = Array.from({ length: 20 }, (_, i) => `user${i + 1}`);
    const res = await Promise.all(users.map(ask));
    const ok = res.filter((r) => r.status === 200);
    const busy = res.filter((r) => r.status === 429);
    console.log(`20 users at once, 2,000 tokens each: ${ok.length} answered (${JSON.stringify(counts.byModel)}), ${busy.length} told to wait; slowest ${Math.round(Math.max(...res.map((r) => r.ms)))} ms`);
    // 8,000 tokens per minute per model = 4 answers from the main model + 4 from the fallback.
    expect(ok.length).toBe(8);
    expect(counts.byModel).toEqual({ "openai/gpt-oss-120b": 4, "openai/gpt-oss-20b": 4 });
    expect(busy.length).toBe(12);
    for (const b of busy) expect(b.body).toEqual({ error: "provider_busy", retryAfter: 17 });
    expect(res.every((r) => r.status === 200 || r.status === 429)).toBe(true);
    // Each answered user is counted once, in their own profile only.
    for (const r of ok) expect(profiles[r.uid].aiToday.integerValue).toBe("1");
    for (const r of busy) expect(profiles[r.uid]?.aiToday).toBeUndefined();
  });

  it("with smaller requests (900 tokens) the same burst mostly fits", async () => {
    world({ tokensPerCall: 900 });
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => ask(`u${i}`)));
    const ok = res.filter((r) => r.status === 200).length;
    console.log(`20 users at once, 900 tokens each: ${ok} answered`);
    expect(ok).toBe(16); // 8 per model per minute
  });

  it("one user firing 10 requests at once: every one is counted, so the next is refused", async () => {
    const { profiles } = world({ tokensPerCall: 100, tpm: 1e6, rpm: 1e6 });
    profiles.solo = { status: { stringValue: "active" }, aiDailyLimit: { integerValue: "5" } };
    const res = await Promise.all(Array.from({ length: 10 }, () => ask("solo")));
    const ok = res.filter((r) => r.status === 200).length;
    console.log(`one user, limit 5, 10 requests at once: ${ok} answered`);
    // The ten checks all ran before any answer came back, so one burst can go past the limit once,
    // but every request is counted (atomic adds), so the limit then holds.
    expect(Number(profiles.solo.aiToday.integerValue)).toBe(ok);
    const after = await ask("solo");
    expect(after.status).toBe(429);
    expect(after.body.error).toBe("daily_limit");
  });
});
