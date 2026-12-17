// Trip Flights AI server (Cloudflare Worker, free plan).
// Holds the shared Groq key (secret GROQ_API_KEY) so nobody can read it from the app.
// Every request must carry the caller's Firebase ID token; the user must be approved in the admin
// screen and under their daily limit. Usage is counted in their Firestore profile, written with
// their own token, so firestore.rules still apply.
const PROJECT = "trip-flights";
const ADMIN_EMAIL = "adibend@gmail.com";
const MODEL = "openai/gpt-oss-120b";
const GROQ = "https://api.groq.com/openai/v1/chat/completions";
const JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const DEFAULT_LIMIT = 30;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

let keys = null;
let keysUntil = 0;
async function googleKeys() {
  if (keys && Date.now() < keysUntil) return keys;
  const r = await fetch(JWKS);
  keys = (await r.json()).keys;
  keysUntil = Date.now() + 3600_000;
  return keys;
}

/** Verifies a Firebase ID token (RS256) and returns its claims, or null. */
export async function verifyToken(token, now = Date.now() / 1000, getKeys = googleKeys) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
  } catch {
    return null;
  }
  if (header.alg !== "RS256") return null;
  const jwk = (await getKeys()).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) return null;
  if (claims.aud !== PROJECT || claims.iss !== `https://securetoken.google.com/${PROJECT}`) return null;
  if (!claims.sub || claims.exp < now || claims.iat > now + 300) return null;
  return claims;
}

const fsUrl = (uid) => `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${uid}`;
const val = (f) => (f ? f.stringValue ?? (f.integerValue != null ? Number(f.integerValue) : f.booleanValue ?? f.doubleValue) : undefined);

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    // The download page and APK are static files published with each version; before the first one,
    // send visitors to the GitHub download instead of a bare "not found".
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/trip-flights.apk"))
      return Response.redirect("https://github.com/adibend/trip-flights-app/releases/latest/download/trip-flights.apk", 302);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, model: MODEL, key: Boolean(env.GROQ_API_KEY) });
    if (request.method !== "POST" || url.pathname !== "/chat") return json({ error: "not_found" }, 404);
    if (!env.GROQ_API_KEY) return json({ error: "not_configured" }, 503);

    const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const claims = await verifyToken(token);
    if (!claims) return json({ error: "signed_out" }, 401);
    const uid = claims.sub;
    const admin = String(claims.email || "").toLowerCase() === ADMIN_EMAIL && claims.email_verified === true;

    // The caller's profile, read with their own token.
    const pr = await fetch(fsUrl(uid), { headers: { authorization: `Bearer ${token}` } });
    if (!pr.ok) return json({ error: "no_profile" }, 403);
    const f = (await pr.json()).fields || {};
    const status = val(f.status);
    if (!admin && status !== "active") return json({ error: status === "blocked" ? "blocked" : "not_approved" }, 403);
    const day = new Date().toISOString().slice(0, 10);
    const limit = Math.min(200, Math.max(5, Number(val(f.aiDailyLimit)) || DEFAULT_LIMIT));
    const usedToday = val(f.aiDay) === day ? Number(val(f.aiToday)) || 0 : 0;
    if (usedToday >= limit) return json({ error: "daily_limit", limit }, 429);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "bad_request" }, 400);
    }
    const messages = Array.isArray(body.messages) ? body.messages.slice(0, 4).map((m) => ({ role: m.role === "system" ? "system" : "user", content: String(m.content).slice(0, 20000) })) : null;
    if (!messages?.length) return json({ error: "bad_request" }, 400);
    const ask = (jsonMode) => fetch(GROQ, {
      method: "POST",
      headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, temperature: 0.4, messages, ...(jsonMode ? { response_format: { type: "json_object" } } : {}) }),
    });
    let r = await ask(body.json !== false);
    if (r.status === 400) r = await ask(false);
    if (r.status === 429) return json({ error: "provider_busy" }, 429);
    if (!r.ok) return json({ error: "provider_error", status: r.status }, 502);
    const out = await r.json();
    const tokens = Number(out.usage?.total_tokens) || 0;

    // Count the request in the caller's profile (status and limit are left untouched).
    const fields = {
      aiDay: { stringValue: day },
      aiToday: { integerValue: String(usedToday + 1) },
      aiCalls: { integerValue: String((Number(val(f.aiCalls)) || 0) + 1) },
      aiTokens: { integerValue: String((Number(val(f.aiTokens)) || 0) + tokens) },
    };
    const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
    await fetch(`${fsUrl(uid)}?${mask}`, { method: "PATCH", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ fields }) });

    return json({ choices: out.choices, usage: out.usage, model: MODEL, remaining: limit - usedToday - 1, limit });
  },
};
