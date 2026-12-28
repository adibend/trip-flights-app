// Test server: can a real browser on Cloudflare (Browser Run, free plan) read flight prices
// from Kayak, Skyscanner and Google Flights? Used only by .github/workflows/browse-probe.yml.
// One request = one try: POST /run {site, how, from, to, out, back} with the x-probe-key header.
//   how = "fetch"   plain request from the server, no browser (baseline)
//         "browser" a browser with its default settings
//         "stealth" a browser that looks like an ordinary Chrome (real user agent, Hebrew first, no images/fonts)
import puppeteer from "@cloudflare/puppeteer";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const BLOCKED =
  /captcha|are you a (person|robot)|not a robot|access denied|unusual traffic|verify (you are|that you)|just a moment|verifying|px-captcha|blocked|security check|ייתכן שאתה רובוט/i;
const PRICE = /(?:[$€£₪]\s?\d[\d,.]{1,7})|(?:\d[\d,.]{1,7}\s?(?:₪|\$|€|£|ILS|USD))/g;

const ymd = (d) => d.replaceAll("-", "").slice(2); // 2027-02-26 → 270226

function url(site, how, q) {
  const il = how === "stealth";
  if (site === "kayak")
    return `https://www.kayak.com/flights/${q.from}-${q.to}/${q.out}/${q.back}?sort=price_a`;
  if (site === "sky")
    return `https://www.${il ? "skyscanner.co.il" : "skyscanner.net"}/transport/flights/${q.from.toLowerCase()}/${q.skyTo}/${ymd(q.out)}/${ymd(q.back)}/?adultsv2=1&cabinclass=economy`;
  if (site === "google")
    return `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${q.from} to ${q.to} on ${q.out} through ${q.back}`)}&hl=en&gl=il&curr=USD`;
  throw new Error("unknown site");
}

function prices(text) {
  text = text.replace(/[\u200e\u200f\u202a-\u202e\u00a0]/g, " ");
  const nums = (text.match(PRICE) || [])
    .map((p) => Number(p.replace(/[^\d.,]/g, "").replace(/,/g, "")))
    .filter((n) => n >= 20 && n < 50000);
  return { count: nums.length, min: nums.length ? Math.min(...nums) : null, sample: [...new Set(nums)].slice(0, 8) };
}

function verdict(title, text, finalUrl, p) {
  const blocked = BLOCKED.test(title) || BLOCKED.test(text.slice(0, 1500)) || /captcha|sorry\/index|challenge/i.test(finalUrl);
  return { blocked, ok: !blocked && p.count >= 3 };
}

async function viaFetch(target) {
  const t0 = Date.now();
  const r = await fetch(target, {
    headers: { "user-agent": UA, "accept-language": "he-IL,he;q=0.9,en;q=0.8", accept: "text/html" },
    redirect: "follow",
  });
  const html = await r.text();
  const title = (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || "";
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const p = prices(text);
  return { status: r.status, title, finalUrl: r.url, snippet: text.slice(0, 300), prices: p, ...verdict(title, text, r.url, p), ms: Date.now() - t0 };
}

async function viaBrowser(env, target, stealth) {
  const t0 = Date.now();
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    if (stealth) {
      await page.setUserAgent(UA);
      await page.setExtraHTTPHeaders({ "accept-language": "he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7" });
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => undefined });
        Object.defineProperty(navigator, "languages", { get: () => ["he-IL", "he", "en-US", "en"] });
        Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] });
        window.chrome = window.chrome || { runtime: {} };
      });
      // Images, fonts and video use browser time and say nothing about the price.
      await page.setRequestInterception(true);
      page.on("request", (r) =>
        ["image", "media", "font"].includes(r.resourceType()) ? r.abort() : r.continue(),
      );
    }
    let status = 0;
    try {
      const res = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 30000 });
      status = res ? res.status() : 0;
    } catch {
      status = -1; // a slow page still gets read below
    }
    // Results load bit by bit: wait until there are prices and their number stops growing (at most 25 s).
    let last = -1;
    let text = "";
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      text = await page.evaluate(() => document.body?.innerText || "").catch(() => text);
      const n = prices(text).count;
      if (n >= 5 && n === last) break;
      if (BLOCKED.test(text.slice(0, 1500)) && i >= 2) break;
      last = n;
    }
    const title = await page.title().catch(() => "");
    const finalUrl = page.url();
    const shot = await page.screenshot({ type: "jpeg", quality: 35, encoding: "base64" }).catch(() => "");
    const p = prices(text);
    return { status, title, finalUrl, snippet: text.replace(/\s+/g, " ").slice(0, 300), prices: p, ...verdict(title, text, finalUrl, p), ms: Date.now() - t0, shot };
  } finally {
    await browser.close().catch(() => {});
  }
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === "/" || u.pathname === "/health") return Response.json({ browse: true });
    if (u.pathname !== "/run" || request.method !== "POST") return new Response("Not found", { status: 404 });
    if (!env.PROBE_KEY || request.headers.get("x-probe-key") !== env.PROBE_KEY) return new Response("Forbidden", { status: 403 });
    const q = await request.json();
    const target = url(q.site, q.how, q);
    try {
      const r = q.how === "fetch" ? await viaFetch(target) : await viaBrowser(env, target, q.how === "stealth");
      return Response.json({ site: q.site, how: q.how, url: target, ...r });
    } catch (e) {
      const msg = String(e?.message || e);
      return Response.json({ site: q.site, how: q.how, url: target, ok: false, error: /429|time limit/i.test(msg) ? "quota" : msg.slice(0, 300) });
    }
  },
};
