// Trip Flights AI server (Cloudflare Worker, free plan).
// Holds the shared Groq key (secret GROQ_API_KEY) so nobody can read it from the app.
// Every request must carry the caller's Firebase ID token; the user must be approved in the admin
// screen and under their daily limit. Usage is counted in their Firestore profile, written with
// their own token, so firestore.rules still apply.
const PROJECT = "trip-flights";
// Resend's shared sender, usable without a domain of our own (it delivers to the account owner only).
const RESEND_FROM = ["onboarding", "resend.dev"].join("@");
const ADMIN_EMAIL = "adibend@gmail.com";
const MODEL = "openai/gpt-oss-120b";
const GROQ = "https://api.groq.com/openai/v1/chat/completions";
const FALLBACK_MODEL = "openai/gpt-oss-20b";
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

/** True when the visitor's IP is in the comma-separated list (exact, or a prefix ending in "*"). */
export function ipAllowed(ip, list) {
  if (!ip || !list) return false;
  return String(list).split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)
    .some((e) => (e.endsWith("*") ? ip.toLowerCase().startsWith(e.slice(0, -1)) : ip.toLowerCase() === e));
}
const deniedPage = (ip) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not available</title>
<body style="font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#131a33"><h1 style="font-size:22px">Not available from this network</h1>
<p>The admin page only opens from the admin's home network.</p><p style="color:#5a6482;font-size:13px">Your address: ${ip.replace(/[^0-9a-fA-F:.]/g, "")}</p></body>`;

const fsUrl = (uid) => `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${uid}`;
const val = (f) => (f ? f.stringValue ?? (f.integerValue != null ? Number(f.integerValue) : f.booleanValue ?? f.doubleValue) : undefined);

// ---------------------------------------------------------------- search relay (web app)
// A browser may not read Google Flights, Wizz Air or Ryanair pages itself (CORS), so the web app sends
// each search request here and this passes it on unchanged. Only signed-in users (or the scheduled
// probe with RELAY_TEST_KEY), only the three flight sites, and a per-user cap per minute.
// Aviasales (Travelpayouts Data API) also goes through here: the token is added on the server and
// never reaches the app.
export const RELAY_HOSTS = { "www.google.com": "/travel/flights", "www.wizzair.com": "/", "be.wizzair.com": "/", "www.ryanair.com": "/api/", "api.travelpayouts.com": "/aviasales/v3/prices_for_dates" };
// A search across many meeting cities sends a few hundred requests in a couple of minutes (the app
// paces each site itself); the cap only stops runaway use.
const RELAY_PER_MINUTE = 240;
const relayUse = new Map(); // uid -> [minute, count]; best effort, per server instance
export function relayAllowed(target) {
  let u;
  try {
    u = new URL(target);
  } catch {
    return false;
  }
  const prefix = RELAY_HOSTS[u.hostname];
  return u.protocol === "https:" && prefix != null && u.pathname.startsWith(prefix);
}
const PASS_HEADERS = ["user-agent", "accept", "accept-language", "content-type", "cookie", "origin", "referer", "x-requestverificationtoken"];
async function relay(request, env) {
  const testKey = request.headers.get("x-relay-test");
  let who = "";
  if (env.RELAY_TEST_KEY && testKey && testKey === env.RELAY_TEST_KEY) who = "probe";
  else {
    const claims = await verifyToken((request.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!claims) return json({ error: "signed_out" }, 401);
    who = claims.sub;
  }
  const minute = Math.floor(Date.now() / 60000);
  const [m, n] = relayUse.get(who) ?? [minute, 0];
  const count = m === minute ? n + 1 : 1;
  relayUse.set(who, [minute, count]);
  if (who !== "probe" && count > RELAY_PER_MINUTE) return json({ error: "slow_down", retryAfter: 60 - (Math.floor(Date.now() / 1000) % 60) }, 429);
  let req;
  try {
    req = await request.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (!relayAllowed(req.url)) return json({ error: "host_not_allowed" }, 403);
  const headers = {};
  for (const [k, v] of Object.entries(req.headers || {})) if (PASS_HEADERS.includes(k.toLowerCase())) headers[k] = String(v);
  if (new URL(req.url).hostname === "api.travelpayouts.com") {
    if (!env.TRAVELPAYOUTS_TOKEN) return json({ status: 503, text: JSON.stringify({ error: "aviasales_not_configured" }), setCookie: [] });
    headers["X-Access-Token"] = env.TRAVELPAYOUTS_TOKEN;
  }
  const method = req.method === "POST" ? "POST" : "GET";
  const t0 = Date.now();
  let r, text;
  try {
    r = await fetch(req.url, { method, headers, body: method === "POST" ? String(req.body ?? "") : undefined, redirect: "follow" });
    text = await r.text();
  } catch (e) {
    // The site couldn't be reached: say so as an answer (a thrown error reaches the browser as
    // "Failed to fetch", with no reason).
    console.log(JSON.stringify({ event: "relay", who: who === "probe" ? "probe" : "user", host: new URL(req.url).hostname, status: 0, error: String(e).slice(0, 120) }));
    return json({ status: 502, text: JSON.stringify({ error: "unreachable" }), setCookie: [] });
  }
  console.log(JSON.stringify({ event: "relay", who: who === "probe" ? "probe" : "user", host: new URL(req.url).hostname, status: r.status, ms: Date.now() - t0, bytes: text.length }));
  return json({ status: r.status, text, setCookie: r.headers.getSetCookie?.() ?? [] });
}

// ---------------------------------------------------------------- new user waiting for approval
// The app calls this when a signed-in user's account is still waiting; the server checks that with
// the user's own token and emails the admin through Resend (its free plan sends only to the
// account owner, who is the admin). At most one email per user a day.
const noticed = new Map(); // uid -> day; best effort, per server instance
export async function signupNotice(request, env, fetchFn = fetch) {
  if (!env.RESEND_API_KEY) return json({ sent: false, reason: "not_configured" });
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const claims = await verifyToken(token);
  if (!claims) return json({ error: "signed_out" }, 401);
  const pr = await fetchFn(fsUrl(claims.sub), { headers: { authorization: `Bearer ${token}` } });
  if (!pr.ok) return json({ error: "no_profile" }, 403);
  const f = (await pr.json()).fields || {};
  if (val(f.status) !== "pending") return json({ sent: false, reason: "not_waiting" });
  const day = new Date().toISOString().slice(0, 10);
  if (noticed.get(claims.sub) === day) return json({ sent: false, reason: "already_sent" });
  noticed.set(claims.sub, day);
  const who = String(val(f.name) || "").slice(0, 80);
  const address = String(claims.email || val(f.email) || "").slice(0, 120);
  const esc = (t) => t.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
  const adminPage = new URL("/admin/", request.url).toString();
  const r = await fetchFn("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: `Trip Flights <${RESEND_FROM}>`,
      to: [ADMIN_EMAIL],
      subject: `Trip Flights: ${who || address} is waiting for approval`,
      html: `<p><b>${esc(who)}</b> (${esc(address)}) signed up and is waiting for your approval.</p>` +
        `<p dir="rtl">${esc(who)} נרשם/ה ומחכה לאישור שלך.</p>` +
        `<p>Approve in the app (Admin) or at <a href="${adminPage}">${adminPage}</a> (home network only).</p>`,
    }),
  });
  console.log(JSON.stringify({ event: "signup_notice", status: r.status }));
  return json({ sent: r.ok });
}

// ---------------------------------------------------------------- feedback from the app
// Any signed-in user (also one still waiting for approval) can send feedback; it is emailed to the
// admin. Up to 10 messages per user a day, 2,000 characters each.
const fbCount = new Map(); // uid -> [day, count]; best effort, per server instance
const escHtml = (t) => String(t).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
export async function feedback(request, env) {
  const claims = await verifyToken((request.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  if (!claims) return json({ error: "signed_out" }, 401);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const text = String(body.text ?? "").trim().slice(0, 2000);
  if (!text) return json({ error: "bad_request" }, 400);
  const day = new Date().toISOString().slice(0, 10);
  const [d, n] = fbCount.get(claims.sub) ?? [day, 0];
  const count = d === day ? n + 1 : 1;
  fbCount.set(claims.sub, [day, count]);
  if (count > 10) return json({ error: "slow_down" }, 429);
  const from = String(claims.email || claims.sub).slice(0, 120);
  const meta = [body.version, body.build && `build ${body.build}`, body.where, body.platform].filter(Boolean).map((x) => String(x).slice(0, 160)).join(" · ");
  console.log(JSON.stringify({ event: "feedback", chars: text.length }));
  if (!env.RESEND_API_KEY) return json({ sent: false, reason: "not_configured" });
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: `Trip Flights <${RESEND_FROM}>`,
      to: [ADMIN_EMAIL],
      subject: `Trip Flights feedback from ${from}`,
      html: `<p dir="auto" style="white-space:pre-wrap;font-size:15px">${escHtml(text)}</p><hr><p style="color:#667;font-size:12px">${escHtml(from)} · ${escHtml(meta)}</p>`,
    }),
  });
  return json({ sent: r.ok });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    // Web admin page: only from the admin's home IP (repository secret ADMIN_IPS, comma separated;
    // an entry ending in "*" matches a prefix, e.g. an IPv6 network "2a02:14f:1:2:*").
    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
      const ip = request.headers.get("cf-connecting-ip") || "";
      if (!ipAllowed(ip, env.ADMIN_IPS)) return new Response(deniedPage(ip), { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      if (url.pathname === "/admin") return Response.redirect(new URL("/admin/", url).toString(), 302);
      const r = await env.ASSETS.fetch(request);
      const h = new Headers(r.headers);
      h.set("cache-control", "no-store");
      h.set("x-robots-tag", "noindex");
      return new Response(r.body, { status: r.status, headers: h });
    }
    // Shows the caller their own public IP, to put into ADMIN_IPS.
    if (request.method === "GET" && url.pathname === "/my-ip") return json({ ip: request.headers.get("cf-connecting-ip") || "" });
    // The download page and APK are static files published with each version; before the first one,
    // send visitors to the GitHub download instead of a bare "not found".
    // Published files (download page, APK, version.json, the web app under /app). Normally served before
    // this code runs; requests from the two short-address workers (service binding) may arrive here.
    if (request.method === "GET" && env.ASSETS && (url.pathname === "/" || url.pathname === "/trip-flights.apk" || url.pathname === "/version.json" || url.pathname === "/index.html" || url.pathname.startsWith("/app"))) {
      const a = await env.ASSETS.fetch(request);
      if (a.status !== 404) return a;
    }
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/trip-flights.apk"))
      return Response.redirect("https://github.com/adibend/trip-flights-app/releases/latest/download/trip-flights.apk", 302);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, model: MODEL, key: Boolean(env.GROQ_API_KEY), relay: true, mailTest: true });
    if (request.method === "POST" && url.pathname === "/relay") return relay(request, env);
    if (request.method === "POST" && url.pathname === "/signup-notice") return signupNotice(request, env);
    if (request.method === "POST" && url.pathname === "/feedback") return feedback(request, env);
    // Email check for CI: sends one test email to the admin and reports Resend's answer (probe key only).
    if (request.method === "POST" && url.pathname === "/mail-test") {
      const k = request.headers.get("x-relay-test");
      if (!env.RELAY_TEST_KEY || k !== env.RELAY_TEST_KEY) return json({ error: "not_allowed" }, 403);
      if (!env.RESEND_API_KEY) return json({ key: false });
      // The CI run says which version and build it tests (short, plain values only).
      const info = await request.json().catch(() => ({}));
      const clean = (v) => String(v ?? "").replace(/[^\w.\-#: ]/g, "").slice(0, 40);
      const version = clean(info.version), build = clean(info.build), sha = clean(info.sha).slice(0, 7);
      const tag = [version, build && `build ${build}`, sha].filter(Boolean).join(" · ");
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({
          from: `Trip Flights <${RESEND_FROM}>`, to: [ADMIN_EMAIL],
          subject: `Trip Flights: email test${tag ? ` · ${tag}` : ""}`,
          html: `<p>The app's server can email you. Feedback and new sign-ups will arrive like this.</p>${tag ? `<p>Version ${version || "?"} · build ${build || "?"} · commit ${sha || "?"}</p>` : ""}`,
        }),
      });
      return json({ key: true, keyStart: env.RESEND_API_KEY.slice(0, 3), status: r.status, answer: (await r.text()).slice(0, 300) });
    }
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
    const doc = await pr.json();
    const f = doc.fields || {};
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
    console.log(JSON.stringify({ event: "ai", uid, email: claims.email, usedToday, limit }));
    // Low reasoning and a cap on the answer keep each request near 2,000 tokens, so the shared free
    // allowance (per minute and per day) lasts; when the main model is busy, the smaller one answers.
    const ask = (model, jsonMode) => fetch(GROQ, {
      method: "POST",
      headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model, temperature: 0.4, reasoning_effort: "low", max_completion_tokens: 1500, messages, ...(jsonMode ? { response_format: { type: "json_object" } } : {}) }),
    });
    const tryModel = async (model) => {
      let res = await ask(model, body.json !== false);
      if (res.status === 400) res = await ask(model, false);
      return res;
    };
    let model = MODEL;
    let r = await tryModel(model);
    if (r.status === 429) {
      console.log(JSON.stringify({ event: "ai_busy", uid, model, retryAfter: r.headers.get("retry-after") }));
      model = FALLBACK_MODEL;
      r = await tryModel(model);
    }
    if (r.status === 429) {
      const wait = Math.min(120, Math.ceil(Number(r.headers.get("retry-after")) || 30));
      return json({ error: "provider_busy", retryAfter: wait }, 429);
    }
    if (!r.ok) {
      console.error(JSON.stringify({ event: "ai_error", uid, status: r.status, body: (await r.text()).slice(0, 300) }));
      return json({ error: "provider_error", status: r.status }, 502);
    }
    const out = await r.json();
    const tokens = Number(out.usage?.total_tokens) || 0;

    // Count the request in the caller's profile with the database's own atomic "add", so requests
    // sent at the same moment are all counted (status and limit are left untouched).
    const add = (fieldPath, n) => ({ fieldPath, increment: { integerValue: String(n) } });
    const name = `projects/${PROJECT}/databases/(default)/documents/users/${uid}`;
    const commit = (write) => fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:commit`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ writes: [write] }) });
    const addOne = { update: { name, fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: [add("aiToday", 1), add("aiCalls", 1), add("aiTokens", tokens)], currentDocument: { exists: true } };
    if (val(f.aiDay) === day) await commit(addOne);
    else {
      // First request of the day restarts the count, but only if nothing else wrote in between;
      // otherwise another request already started the day, so just add one.
      const restart = await commit({ update: { name, fields: { aiDay: { stringValue: day }, aiToday: { integerValue: "1" } } }, updateMask: { fieldPaths: ["aiDay", "aiToday"] }, updateTransforms: [add("aiCalls", 1), add("aiTokens", tokens)], currentDocument: doc.updateTime ? { updateTime: doc.updateTime } : { exists: true } });
      if (!restart.ok) await commit(addOne);
    }

    console.log(JSON.stringify({ event: "ai_ok", uid, model, tokens, left: r.headers.get("x-ratelimit-remaining-tokens") }));
    return json({ choices: out.choices, usage: out.usage, model, remaining: limit - usedToday - 1, limit });
  },
};
