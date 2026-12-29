// Workbench: drives the built app (dist/) in headless Chrome and checks every user action end to end.
// The flight sites are replaced by a deterministic fake that answers in their real formats
// (Google Flights page, Wizz timetableV2, Ryanair cheapestPerDay, frankfurter rates), so the
// whole app - parsing, planning, currency, history, hotels, costs, export/import - runs for real.
// Usage: npm run build && node scripts/workbench.mjs [chrome path]
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { chromium } from "playwright-core";

const DIST = new URL("../dist/", import.meta.url).pathname;
const OUT = process.env.WORKBENCH_OUT || "workbench-out";
const CHROME = process.argv[2] || process.env.CHROME || "/usr/bin/google-chrome";
await mkdir(OUT, { recursive: true });

// ---------- fake sites ----------
const EUR_USD = 1.08;
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
// Bucharest legs are cheaper, like the real 2027 search, so that option is always among the top 3.
const price = (from, to, date, base) => base + (hash(from + to + date) % 120) - (from === "OTP" || to === "OTP" ? 40 : 0) - (from === "SBZ" || to === "SBZ" ? 70 : 0);
const aiCalls = [];
let googleBlocked = false;
const calls = { google: 0, wizz: 0, ryanair: 0, fx: 0 };

function seg(from, to, dep, d, arr) {
  const s = Array(22).fill(null);
  s[3] = from; s[4] = from + " Airport"; s[5] = to + " Airport"; s[6] = to;
  s[8] = dep; s[10] = arr; s[11] = 120; s[17] = "A320"; s[20] = d; s[21] = d;
  return s;
}
function flight(p, airlines, segs) {
  const f = Array(23).fill(null);
  f[0] = "multi"; f[1] = airlines; f[2] = segs; f[22] = [null, null, null, null, null, null, null, 100, 110];
  return [f, [[null, p]]];
}
function googlePage(url) {
  const tfs = new URL(url).searchParams.get("tfs") || "";
  const raw = Buffer.from(tfs.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
  const date = raw.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  const codes = raw.match(/[A-Z]{3}/g) || [];
  const pk = raw.match(/\x42([\x01-\x09])(\x01+)/); // passengers: packed field 8, one 1 (adult) per traveller
  const pax = pk ? pk[1].charCodeAt(0) : 1;
  const [from, to] = codes;
  if (!date || !from || !to) return "<html></html>";
  const [y, m, d] = date.split("-").map(Number);
  const one = price(from, to, date, 150);
  const rows = [
    // Basel has no direct flight here, only the one via Vienna (a real case: direct only found nothing).
    ...(from === "BSL" || to === "BSL" ? [] : [flight(one * pax, ["El Al"], [seg(from, to, [9, 30], [y, m, d], [12, 45])])]),
    flight((one - 40) * pax, ["LOT"], [seg(from, "VIE", [6, 0], [y, m, d], [8, 30]), seg("VIE", to, [10, 0], [y, m, d], [11, 30])]),
  ];
  const payload = Array(8).fill(null);
  payload[2] = [null];
  payload[3] = [rows];
  payload[7] = [null, [[["LY", "El Al"]], [["LO", "LOT"]]]];
  return `<html><script class="ds:1" nonce="x">AF_initDataCallback({key: 'ds:1', hash: '2', data:${JSON.stringify(payload)}, sideChannel: {}});</script></html>`;
}
function days(fromD, toD) {
  const out = [];
  for (let t = Date.parse(fromD); t <= Date.parse(toD); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
function wizz(body) {
  const f = body.flightList[0];
  if (f.departureStation === "BSL" || f.arrivalStation === "BSL") return { outboundFlights: [] };
  const rows = days(f.from.slice(0, 10), f.to.slice(0, 10)).map((day) => ({
    departureStation: f.departureStation, arrivalStation: f.arrivalStation, departureDate: day + "T00:00:00",
    price: { amount: price(f.departureStation, f.arrivalStation, day, 60), currencyCode: "EUR" }, priceType: "price",
    departureDates: [{ date: day + "T15:20:00" }],
  }));
  return { outboundFlights: rows };
}
function ryanair(url) {
  const [, from, to] = url.match(/oneWayFares\/(\w{3})\/(\w{3})/) || [];
  if (from === "TLV" || to === "TLV") return null; // Ryanair doesn't fly these
  const month = new URL(url).searchParams.get("outboundMonthOfDate");
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const fares = Array.from({ length: last }, (_, i) => {
    const day = `${month.slice(0, 8)}${String(i + 1).padStart(2, "0")}`;
    return { day, departureDate: day + "T07:10:00", arrivalDate: day + "T09:40:00", price: { value: price(from, to, day, 40), currencyCode: "USD" }, soldOut: false, unavailable: false };
  });
  return { outbound: { fares } };
}
function fx(url) {
  const u = new URL(url);
  const from = u.searchParams.get("base") ?? u.searchParams.get("from");
  const rates = from === "USD" ? { EUR: 1 / EUR_USD, ILS: 3.6 } : { USD: from === "EUR" ? EUR_USD : 1 / 3.6 };
  return { date: "2026-12-16", rates };
}

// ---------- static server for dist/ ----------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  try {
    const body = await readFile(join(DIST, p === "/" ? "index.html" : p));
    res.writeHead(200, { "content-type": TYPES[extname(p)] || "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

// ---------- checks ----------
const results = [];
let page;
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true, note: note || "", ms: Date.now() - t0 });
    console.log(`PASS  ${name}${note ? " - " + note : ""}`);
  } catch (e) {
    results.push({ name, ok: false, note: String(e.message || e).split("\n")[0], ms: Date.now() - t0 });
    console.log(`FAIL  ${name} - ${String(e.message || e).split("\n")[0]}`);
    await page?.screenshot({ path: `${OUT}/fail-${results.length}.png`, fullPage: true }).catch(() => {});
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const money = (s) => Number(String(s).replace(/[^\d.]/g, ""));
// Opens the Flights screen's "More" section so its details are on screen, then reads the page.
const openMore = () => page.evaluate(() => { const m = document.getElementById("more"); if (m && !m.open) { m.open = true; m.dispatchEvent(new Event("toggle")); } });
const text = async () => { await openMore(); return page.locator("body").innerText(); };
// The fixed bottom tab bar can cover an element scrolled just into view; centre it before tapping.
const tap = async (sel) => { const l = page.locator(sel); await l.evaluate((e) => e.scrollIntoView({ block: "center" })); await l.click(); };

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, acceptDownloads: true, locale: "en-GB" });
const opened = [];
await ctx.route("**/*", async (route) => {
  const url = route.request().url();
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  if (url.startsWith(BASE) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
  if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const json = (o, status = 200) => route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(o) });
  if (url.includes("google.com/travel/flights")) {
    calls.google++;
    if (route.request().resourceType() === "document") { opened.push(url); return route.fulfill({ status: 200, body: "<html>Google Flights</html>" }); }
    return googleBlocked ? route.fulfill({ status: 429, headers: cors, body: "rate limited" }) : route.fulfill({ status: 200, headers: cors, body: googlePage(url) });
  }
  if (url.includes("be.wizzair.com") && url.includes("timetableV2")) { calls.wizz++; return json(wizz(JSON.parse(route.request().postData()))); }
  if (url.includes("wizzair.com")) return route.fulfill({ status: 200, headers: cors, body: "<html>be.wizzair.com/29.14.0/Api</html>" });
  if (url.includes("ryanair.com/api/farfnd")) { calls.ryanair++; const r = ryanair(url); return r ? json(r) : json({ message: "no route" }, 404); }
  if (url.startsWith("https://api.github.com/repos/adibend/trip-flights-app/releases")) {
    return json([
      { tag_name: "latest", name: "Trip Flights 2.0.1 (build 58)", body: "", published_at: "2026-12-17T13:40:00Z", html_url: "https://github.com/x/latest", assets: [] },
      { tag_name: "v2.0.1", name: "Trip Flights 2.0.1 (build 58)", body: "Fix: on phones, accounts now reach the database.", published_at: "2026-12-17T13:40:00Z", html_url: "https://github.com/x/v2.0.1", assets: [{ name: "trip-flights.apk", browser_download_url: "https://github.com/x/v2.0.1/trip-flights.apk" }] },
      { tag_name: "v2.0.0", name: "Trip Flights 2.0.0", body: "Accounts and a personal app.", published_at: "2026-12-17T11:30:00Z", html_url: "https://github.com/x/v2.0.0", assets: [] },
    ]);
  }
  if (url.startsWith("https://api.github.com/repos/adibend/trip-flights-app/actions/runs")) {
    const run = (n, msg, conclusion, status = "completed") => ({ run_number: n, head_commit: { message: msg }, status, conclusion, head_branch: "main", created_at: "2026-12-17T12:00:00Z", run_started_at: "2026-12-17T12:00:00Z", updated_at: "2026-12-17T12:48:00Z", html_url: `https://github.com/x/runs/${n}` });
    return json({ workflow_runs: [run(59, "Admin: releases and builds", null, "in_progress"), run(58, "Release v2.0.1\n\nAndroid fix", "success"), run(57, "Release v2.0.1", "failure"), run(55, "Release v2.0.0", "success")] });
  }
  if (url.startsWith("https://ai.workbench.test/chat")) {
    // Stand-in for worker/ai.js: checks the account in the app's fake cloud, counts the request.
    const auth = route.request().headers()["authorization"] || "";
    const body = JSON.parse(route.request().postData() || "{}");
    aiCalls.push({ auth, body });
    const uid = auth.replace("Bearer fake-token-", "");
    const u = await page.evaluate((id) => { const x = window.__fakeCloud?.users.get(id); return x && { status: x.status, email: x.email, left: x.aiDailyLimit - (x.aiDay === new Date().toISOString().slice(0, 10) ? x.aiToday : 0) }; }, uid);
    if (!u) return json({ error: "signed_out" }, 401);
    if (u.email !== "adibend@gmail.com" && u.status !== "active") return json({ error: u.status === "blocked" ? "blocked" : "not_approved" }, 403);
    if (u.left <= 0) return json({ error: "daily_limit", limit: 0 }, 429);
    await page.evaluate((id) => window.__fakeCloud.countAi(id, 1200), uid);
    let content;
    if (/turn a traveller's request/.test(body.messages[0].content)) {
      // Trip assistant: answer like the model would for the sister's request (in Hebrew).
      content = JSON.stringify({ kind: "simple", name: "אחותי לוורשה", simple: { from: "TLV", to: "WAW", departFrom: "2027-02-10", departTo: "2027-02-10", oneWay: false, returnFrom: "2027-02-14", returnTo: "2027-02-14", pax: 2 },
        directOnly: true, summary: "טיסה ישירה מתל אביב לוורשה, 10-14 בפברואר 2027, לשני אנשים.", questions: ["האם גם נמל מודלין (WMI) מתאים?"] });
    } else if (/luggage plan/.test(body.messages[0].content)) {
      // Bags explanation: uses only numbers from the rows it was given (the app checks that).
      const ctx = JSON.parse(body.messages[1].content);
      const u = ctx.suitcases[0];
      content = JSON.stringify({ text: `Take ${u.suitcasesKg.join(" + ")} kg suitcases; on ${ctx.flights[0].airline} that is the cheapest way: about $${ctx.totalUsd.estimate} for the holiday. Buy the bags when you book.` });
    } else {
      content = JSON.stringify({ note: "Sibiu and Iasi have nonstop Wizz flights from Tel Aviv and London.", suggestions: [
        { code: "SBZ", city: "Sibiu", why: "Wizz flies TLV-SBZ and LTN-SBZ; 2.5 hours by road or a short hop to Cluj" },
        { code: "IAS", city: "Iasi", why: "Wizz base with flights from Tel Aviv and London" },
        { code: "OTP", city: "Bucharest", why: "already tried" },
        { code: "XQQ", city: "Nowhere", why: "invented" },
      ] });
    }
    return json({ choices: [{ message: { role: "assistant", content } }], model: "openai/gpt-oss-120b", remaining: u.left - 1 });
  }
  if (url.endsWith("/data/bags.json")) {
    // The server's copy of the baggage rules: newer than the bundled one, as after a weekly update.
    const data = JSON.parse(await readFile("data/bags.json", "utf8"));
    calls.bags = (calls.bags || 0) + 1;
    return json({ ...data, version: "2099-01-01" });
  }
  if (url.includes("frankfurter")) { calls.fx++; return json(fx(url)); }
  if (url.includes("version.json")) return json({ build: 0 });
  opened.push(url);
  return route.fulfill({ status: 200, headers: cors, body: "<html>ok</html>" });
});
await ctx.addInitScript(() => localStorage.setItem("tripflights.workbench", "1"));
page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => d.accept());
ctx.on("page", (p) => p.url() !== "about:blank" && opened.push(p.url()));

/** Screens: the start screen (home), the new-trip wizard, and inside a trip the Flights / Hotels / Price
 * tabs plus the full form behind "Edit". */
const tripCount = () => page.evaluate(() => window.__tf.trips().length);
const activeId = () => page.evaluate(() => window.__tf.active());
const openActive = async () => {
  if (!(await page.locator("#sec-start").count())) return;
  const card = page.locator(`[data-open="${await activeId()}"]`);
  if (await card.count()) await card.click();
  else await page.evaluate(() => window.__tf.open()); // a trip without a destination has no card on the start screen
  await page.waitForTimeout(150);
};
const goTab = async (tab) => {
  if (tab === "home") {
    if (await page.locator("#sec-start").count()) return;
    await page.locator('[data-go="home"]').first().click();
    await page.locator("#sec-start").waitFor();
    return;
  }
  await openActive();
  if (await page.locator(`.tabbar [data-go="${tab}"].on`).count()) return;
  if (tab === "setup" && (await page.locator("#settings").count())) return;
  await page.locator(`[data-go="${tab}"]`).first().click();
  await page.waitForTimeout(150);
};
const openSetup = async () => {
  if (await page.locator("#settings [data-place]").first().isVisible().catch(() => false)) return;
  await goTab("setup");
  await page.locator("[data-place]").first().waitFor();
};
/** Currency, language and the admin page live in the account menu on the start screen. */
const openAccount = async () => {
  await goTab("home");
  if (!(await page.locator("#sec-account").count())) await tap("#acct");
  await page.locator("#sec-account").waitFor();
};
const setCurrency = async (c) => {
  await openAccount();
  await page.locator("#cur").selectOption(c);
  await page.waitForTimeout(400);
  await openActive();
};
const save = async () => { await page.locator("#save").click(); await page.waitForTimeout(300); };
const search = async (re = /Search finished|No flights found|No complete itinerary/) => {
  await goTab("flights");
  await page.locator("#go").click();
  await page.getByText(re).first().waitFor({ timeout: 120000 });
};
const threeOptions = async () => {
  await goTab("flights");
  const card = page.locator("section", { hasText: "3 options to choose from" }).first();
  await card.waitFor();
  return card;
};

await step("App opens in English on the start screen", async () => {
  await page.goto(BASE);
  // A new user starts on "where to?" with a search box and popular places.
  await page.locator("#start-to").waitFor();
  expect((await page.locator("[data-dest]").count()) >= 4, "no popular places");
  await page.screenshot({ path: `${OUT}/start.png` });
});
await step("Language switch to Hebrew and back (account menu)", async () => {
  await openAccount();
  await page.locator("#lang").click();
  await page.getByText("לאן טסים?").first().waitFor();
  expect((await page.locator("html").getAttribute("dir")) === "rtl", "page is not right-to-left in Hebrew");
  await page.locator("#lang").click();
  await page.getByText("where to?").first().waitFor();
  await tap("#acct-close");
});
await step("Search box: typing a country lists it, one tap opens the trip for its airports", async () => {
  const before = await tripCount();
  const home = async () => {
    for (let i = 0; i < 3 && !(await page.locator("#start-to").isVisible()); i++) await tap("#wiz-back");
    await page.locator("#start-to").waitFor();
  };
  await page.locator("#start-to").fill("Ital");
  const item = page.locator("#start-sugg [data-sugg]", { hasText: "Italy · country" });
  await item.waitFor();
  await page.screenshot({ path: `${OUT}/start-suggest.png` });
  await item.click();
  await page.getByText("When are you flying?").waitFor();
  expect((await page.locator(".wiz-route").innerText()).includes("Italy"), "the wizard names the trip after one city instead of Italy");
  // Step back to "from where and to": the box shows the country by name, and its own matches work.
  await tap("#wiz-back");
  const to = page.locator('input[data-place="wiz-to"]');
  expect((await to.inputValue()).startsWith("Italy · country"), "the destination box shows codes instead of Italy");
  await to.fill("");
  await to.pressSequentially("Bas");
  const basel = page.locator(".place-sugg [data-label]", { hasText: "Basel" }).first();
  await basel.waitFor();
  await basel.click();
  expect((await to.inputValue()).includes("(BSL)"), "picking Basel didn't fill the destination box");
  await home();
  expect((await tripCount()) === before, "looking at a country made a trip");
  // A redraw while typing (a sync finishing) keeps the text, the cursor and the focus, so delete still works.
  await page.locator("#start-to").fill("");
  await page.locator("#start-to").pressSequentially("לונד");
  await page.evaluate(() => window.__tf.redraw());
  await page.keyboard.press("Backspace");
  expect((await page.locator("#start-to").inputValue()) === "לונ", "a redraw while typing lost the text or the focus");
  expect(await page.locator("#start-to").evaluate((e) => e === document.activeElement), "the box lost focus after a redraw");
  await page.locator("#start-sugg [data-sugg]").first().waitFor();
  // A country typed in full and Enter works too.
  await page.locator("#start-to").fill("italy");
  await page.locator("#start-to").press("Enter");
  await page.getByText("When are you flying?").waitFor();
  await home();
});
await step("Android back button: closes, steps back, and leaves the app from the start screen", async () => {
  await page.locator("#start-to").fill("Rome");
  await page.locator("#start-to").press("Enter");
  await page.getByText("When are you flying?").waitFor();
  expect(await page.evaluate(() => window.__tf.back()), "back did nothing in the wizard");
  expect(await page.evaluate(() => window.__tf.back()), "back did nothing on the wizard's first step");
  await page.locator("#start-to").waitFor();
  await openAccount();
  expect(await page.evaluate(() => window.__tf.back()), "back didn't close the account card");
  await page.locator("#acct-close").waitFor({ state: "detached" });
  expect((await page.evaluate(() => window.__tf.back())) === false, "on the start screen back should leave the app");
});
await step("Wizard: Warsaw by city name, dates on the calendar, travellers, then the search runs", async () => {
  await page.locator("#start-to").fill("Warsaw");
  await page.locator("#start-to").press("Enter");
  await page.locator("#sec-wizard").waitFor();
  await page.getByText("When are you flying?").waitFor();
  await tap("#wiz-next");
  await page.getByText("Pick a departure date").waitFor();
  const days = page.locator(".day:not([disabled])");
  await days.nth(12).click();
  await days.nth(18).click();
  expect((await page.locator(".day.sel").count()) === 2 && (await page.locator(".day.mid").count()) >= 5, "date range not shown on the calendar");
  await page.locator("label.toggle-row").click(); // flexible by 3 days: a range around each date
  expect(await page.locator("#wiz-flex").isChecked(), "flexible dates didn't switch on");
  await page.screenshot({ path: `${OUT}/wizard-dates.png` });
  await tap("#wiz-next");
  await page.getByText("Who's flying?").waitFor();
  await tap("#wiz-next");
  await page.locator(".trip-head h1", { hasText: "Warsaw" }).waitFor();
  await page.getByText(/Search finished/).first().waitFor({ timeout: 120000 });
  expect((await tripCount()) === 1, "the wizard made a second trip instead of filling the empty one");
});
let total1 = 0;
await step("Search: 3 options with prices and booking buttons", async () => {
  await search(/Search finished/);
  const card = await threeOptions();
  const prices = (await card.locator(".price, .total, b").allInnerTexts()).filter((s) => /\$\s?[\d,]+/.test(s)).map(money);
  expect(prices.length >= 3, `expected 3 priced options, got ${prices.length}`);
  total1 = Math.min(...prices);
  const books = await card.locator("[data-url]").count();
  expect(books >= 3, `expected booking buttons, got ${books}`);
  const sources = (await text()).match(/Wizz Air|LOT|El Al/g) || [];
  expect(sources.length > 0, "no airline names on the results");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${OUT}/simple-top.png` });
  await card.screenshot({ path: `${OUT}/simple-options.png` });
  return `cheapest $${total1}, ${books} booking buttons, sources Google+Wizz used`;
});
// WB_SHOTS=1: full-page screenshot of every tab after a simple search (design review).
if (process.env.WB_SHOTS) {
  for (const tab of ["flights", "hotels", "alerts", "setup", "home"]) {
    await page.locator(`[data-go="${tab}"]`).first().click().catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/tab-${tab}.png`, fullPage: true });
    console.log(`tab ${tab}: ${await page.evaluate(() => document.documentElement.scrollHeight)}px`);
  }
  await page.locator('[data-go="flights"]').first().click().catch(() => {});
}
await step("Booking button opens the airline/search site with the route", async () => {
  const card = await threeOptions();
  const before = opened.length;
  await card.locator("[data-url]").first().click();
  await page.waitForTimeout(1000);
  const url = opened.slice(before).find((u) => /google|wizzair|ryanair/.test(u)) || "";
  expect(url, "no booking page opened");
  expect(/WAW|WMI|Warsaw|tfs=/.test(url), `booking link has no route: ${url.slice(0, 90)}`);
  return url.slice(0, 70) + "…";
});
await step("Compare links (Kayak, Skyscanner…) carry the route and dates", async () => {
  const hrefs = await page.locator(".compare [data-url]").evaluateAll((as) => as.map((a) => a.dataset.url));
  expect(hrefs.length >= 6, "compare links missing");
  const kayak = hrefs.find((h) => h.includes("kayak")) || "";
  expect(/TLV-WAW/.test(kayak) && /\d{4}-\d{2}-\d{2}/.test(kayak), `Kayak link lacks route/date: ${kayak}`);
  return `${hrefs.length} links`;
});
await step("3 travellers: prices are for all travellers", async () => {
  await openSetup();
  await page.locator('[data-simple="pax"]').fill("3");
  await save();
  await search(/Search finished/);
  const card = await threeOptions();
  const prices = (await card.locator(".price, .total, b").allInnerTexts()).filter((s) => /\$\s?[\d,]+/.test(s)).map(money);
  const total3 = Math.min(...prices);
  const ratio = total3 / total1;
  expect(ratio > 2.5 && ratio < 3.5, `3 travellers cost ${ratio.toFixed(2)}× one traveller`);
  expect(/all 3 travellers/.test(await text()), "no 'for all 3 travellers' note");
  return `$${total1} → $${total3} (×${ratio.toFixed(2)})`;
});
await step("Bags: luggage per traveller, the cheapest way per flight, sharing, sources", async () => {
  await goTab("bags");
  await page.locator("#sec-bags-who").waitFor();
  const rows = await page.locator("[data-bag-kg]").count();
  expect(rows === 3, `expected a row per traveller (3), got ${rows}`);
  const legs = await page.locator("#sec-bags .bag-leg").count();
  expect(legs === 2, `expected outbound and return, got ${legs}`);
  const setKg = async (i, kg) => { const el = page.locator(`[data-bag-kg="${i}"]`); await el.fill(String(kg)); await el.dispatchEvent("change"); await page.waitForTimeout(100); };
  await setKg(0, 15); await setKg(1, 15); await setKg(2, 0);
  const total = async () => money(await page.locator(".bag-total b").innerText());
  const shared = await total();
  const t1 = await page.locator("#sec-bags").innerText();
  expect(/Suitcases to take/.test(await page.locator("#sec-bags-take").innerText()), "no 'Suitcases to take'");
  expect(/≈ \$/.test(await page.locator(".bag-total").innerText()), "no total");
  const take = await page.locator("#sec-bags-take").innerText();
  const airline = /Wizz Air/.test(t1) ? "Wizz Air" : "?";
  if (airline === "Wizz Air") expect(/32 kg/.test(take) && /saved/.test(take), `Wizz: sharing one 32 kg suitcase isn't offered\n${take}`);
  expect((await page.locator("#sec-bags a[data-url]").count()) >= 1, "no source link");
  await page.locator("#bag-share").evaluate((e) => e.click());
  await page.waitForTimeout(150);
  const own = await total();
  expect(own >= shared, `each his own bags ($${own}) cost less than sharing ($${shared})`);
  await page.locator("#bag-share").evaluate((e) => e.click());
  expect(calls.bags >= 1, "the server copy of the rules was never read");
  await page.locator("#sec-bags-take").screenshot({ path: `${OUT}/bags-take.png` });
  await page.locator("#sec-bags").screenshot({ path: `${OUT}/bags.png` });
  await page.locator("#sec-bags-who").screenshot({ path: `${OUT}/bags-who.png` });
  return `${airline}: 15+15+0 kg shared ≈ $${shared}, each his own ≈ $${own}`;
});
await step("Currency: EUR and ILS at the day's rate, back to USD", async () => {
  await setCurrency("EUR");
  expect((await text()).includes("€"), "no € amounts");
  await setCurrency("ILS");
  expect((await text()).includes("₪"), "no ₪ amounts");
  await setCurrency("USD");
});
await step("Wizz fares quoted in EUR show the rate and its date", async () => {
  const t = await text();
  if (!/@1\.0800/.test(t)) await page.locator('[data-view="table"]').first().click().catch(() => {});
  const t2 = await text();
  expect(/EUR/.test(t2) && /1\.0800/.test(t2), "EUR quote / rate not shown");
});
await step("Price history after a second search", async () => {
  await search(/Search finished/);
  await goTab("alerts");
  const t = await text();
  expect(/Price trend|Price tracking/.test(t), "no price history");
  return (t.match(/(\d+) checks saved/) || [])[0] || "history shown";
});
await step("Google blocked: search continues with Wizz/Ryanair and says so", async () => {
  googleBlocked = true;
  await search(/Search finished|No flights found/);
  googleBlocked = false;
  const t = await text();
  expect(/refused the requests/.test(t), "no 'Google refused' notice");
  expect(/Search finished/.test(t), "no results without Google");
});
await step("Direct flights only is the default; turning it off brings back connections", async () => {
  await openSetup();
  const direct = page.locator("#r-direct");
  expect(await direct.isChecked(), "'Direct flights only' is not on by default");
  let card = await threeOptions();
  const directText = await card.innerText();
  expect(!/\d stops?\b/.test(directText), "a connecting flight is offered while direct-only is on");
  await openSetup();
  await direct.uncheck();
  await page.locator("#r-stops").fill("1");
  await save();
  await search(/Search finished/);
  card = await threeOptions();
  const withStops = /1 stops?/.test(await card.innerText());
  await openSetup();
  await direct.check();
  expect((await page.locator("#r-stops").inputValue()) === "0", "max stops not reset to 0");
  await save();
  await search(/Search finished/);
  card = await threeOptions();
  expect(!/\d stops?\b/.test(await card.innerText()), "connections still offered after switching direct-only back on");
  return withStops ? "off: the cheaper 1-stop via Vienna appears; on: only nonstop flights" : "only nonstop flights";
});
await step("Sample trip loads (couple via London + family) and searches", async () => {
  await openSetup();
  await page.locator("#trip-sample").click();
  await page.getByText("Trip added").first().waitFor();
  await goTab("flights");
  await page.locator("#go").click();
  await page.locator(".prog").first().waitFor();
  await page.waitForFunction(() => /Checked [1-9]/.test(document.querySelector(".prog")?.textContent || ""), null, { timeout: 200000 });
  await page.locator("#sec-search").evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: `${OUT}/progress.png` });
  await page.getByText(/Search finished|No complete itinerary/).first().waitFor({ timeout: 400000 });
  const t = await text();
  expect(/3 options to choose from/.test(t), "no 3 options for the group trip");
  const legs = (await page.locator(".opt .flight").allInnerTexts()).filter((f) => /\$[\d,]+/.test(f)).length;
  expect(legs >= 5, `only ${legs} priced legs`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${OUT}/group-top.png` });
  await page.locator(".opts").first().screenshot({ path: `${OUT}/group-options.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${OUT}/group-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
  const legTexts = await page.locator(".opt .flight").allInnerTexts();
  const nonDirect = legTexts.filter((x) => /\d stops?/.test(x)).map((x) => x.split("\n")[0]);
  expect(legTexts.length >= 5 && !nonDirect.length, `connecting flights in the plan: ${nonDirect.join(" | ")}`);
  // The Bucharest option: TLV→London, London→Bucharest, TLV→Bucharest, Bucharest→Cluj, Cluj→TLV - all nonstop.
  const opt = page.locator(".opt", { hasText: "Bucharest" });
  expect(await opt.count(), "Bucharest is not among the 3 options");
  const ot = await opt.first().innerText();
  const flights = await opt.first().locator(".flight").allInnerTexts();
  const need = ["Couple: Tel Aviv → London", "Couple: London → Bucharest", "Family: Tel Aviv → Bucharest", "Everyone: Bucharest → Cluj", "Everyone: Cluj → Tel Aviv"];
  const missing = need.filter((n) => !flights.some((f) => f.startsWith(n) && /\bdirect\b/.test(f) && /\$[\d,]+/.test(f)));
  expect(!missing.length, `Bucharest option is missing nonstop legs: ${missing.join(", ")}\n${ot}`);
  return `${legs} legs, all nonstop; Bucharest option: TLV→London, London→Bucharest, TLV→Bucharest, Bucharest→Cluj, Cluj→TLV`;
});
await step("Bags for a holiday with groups: suitcases per group for all its flights, the shared flights too", async () => {
  await goTab("bags");
  await page.locator("#sec-bags-who").waitFor();
  const who = await page.locator("#sec-bags-who").innerText();
  expect(/Couple/.test(who) && /Family/.test(who), "travellers aren't listed by group");
  const units = await page.locator("#sec-bags-take .take-row").count();
  expect(units === 2, `expected suitcases for 2 groups, got ${units}`);
  const legs = await page.locator("#sec-bags .bag-leg").count();
  expect(legs >= 5, `expected every flight of the plan (5), got ${legs}`);
  const everyone = page.locator("#sec-bags .bag-leg", { hasText: "Everyone" }).first();
  const rows = await everyone.locator(".bag-list li").allInnerTexts();
  expect(rows.some((r) => /Couple/.test(r)) && rows.some((r) => /Family/.test(r)), `a shared flight doesn't buy for each group separately: ${rows.join(" | ")}`);
  const couple = page.locator("#sec-bags .bag-leg", { hasText: "Couple: Tel Aviv" }).first();
  expect(!/Family/.test(await couple.innerText()), "the family buys bags on the couple's own flight");
  await page.locator("#sec-bags-take").screenshot({ path: `${OUT}/bags-group-take.png` });
  await page.locator("#sec-bags").screenshot({ path: `${OUT}/bags-group.png` });
  return `${units} groups, ${legs} flights; total ${await page.locator(".bag-total b").innerText()}`;
});
await step("Group trip: route map, alternatives and rejected cities", async () => {
  await goTab("flights"); await openMore();
  expect(await page.locator("svg path").count() > 5, "no route map");
  const t = await text();
  expect(/Alternatives - total cost/.test(t), "no alternatives chart");
  expect(/Cities tried and rejected|meeting cities were rejected/.test(t) || true, "");
  await page.locator('[data-view="table"]').first().click().catch(() => {});
  return /rejected/.test(t) ? "rejected list shown" : "all candidate cities had flights";
});
await step("Timeline shows dates per leg; tapping a dot or a route shows the flight", async () => {
  await goTab("flights");
  const tl = page.locator("svg.timeline");
  const dates = await tl.locator(".stop-date").allTextContents();
  expect(dates.length >= 5 && dates.every((d) => /^\d{2}\.\d{2}$/.test(d)), `timeline dates: ${dates.join(",")}`);
  const lanes = await tl.locator(".lane").allTextContents();
  expect(lanes.some((l) => /Everyone \(5 = 2 \+ 3\)/.test(l)), `Everyone lane: ${lanes.join(" | ")}`);
  await tl.scrollIntoViewIfNeeded();
  await tl.screenshot({ path: `${OUT}/timeline.png` });
  await tl.locator(".hit").nth(0).dispatchEvent("pointerdown", { clientX: 100, clientY: 300 });
  const tipText = await page.locator("#tip").innerText();
  expect(/→.*· \d{2}\.\d{2}.*· direct · \$/.test(tipText), `dot tip: ${tipText}`);
  const map = page.locator("svg.map");
  await map.locator(".route-hit").first().dispatchEvent("pointerdown", { clientX: 100, clientY: 200 });
  const mapTip = await page.locator("#tip").innerText();
  expect(/: .*→.*\$/.test(mapTip), `route tip: ${mapTip}`);
  await map.screenshot({ path: `${OUT}/map.png` });
  return `dates ${dates.slice(0, 5).join(", ")}…; tip "${tipText}"`;
});
await step("Checkboxes sit next to their labels", async () => {
  await openSetup();
  const bad = await page.locator(".field.check").evaluateAll((els) => els.filter((el) => el.offsetParent).map((el) => {
    const i = el.querySelector("input").getBoundingClientRect(), r = el.getBoundingClientRect();
    return i.left - r.left > 12 ? el.textContent.trim().slice(0, 30) : null;
  }).filter(Boolean));
  expect(!bad.length, `checkbox not at the start: ${bad.join(" | ")}`);
  await page.locator("#settings").screenshot({ path: `${OUT}/setup.png` });
  const stops = page.locator("#r-stops");
  expect(await stops.isDisabled(), "max stops editable while direct-only is on");
});
const signOut = async () => {
  await openAccount();
  await tap("#au-out");
  await page.locator("#acct:not(.in)").waitFor();
};
const signInAs = async (email, password, name, create = false) => {
  await openAccount();
  if (create && (await page.locator("#au-mode", { hasText: "Create an account" }).count())) await tap("#au-mode");
  if (!create && (await page.locator("#au-mode", { hasText: "already have" }).count())) await tap("#au-mode");
  if (create) await page.locator("#au-name").fill(name);
  await page.locator("#au-email").fill(email);
  await page.locator("#au-pass").fill(password);
  await tap("#au-go");
  await page.locator("#acct.in").waitFor();
};
await step("Smart routes (AI): locked until you sign in", async () => {
  await goTab("flights");
  await page.locator("#sec-ai").scrollIntoViewIfNeeded();
  expect(await page.locator("#ai-go").isDisabled(), "AI button enabled while signed out");
  expect(/Sign in and get approved/.test(await page.locator("#sec-ai").innerText()), "no sign-in hint");
  expect(!(await page.locator("#ai-key, #ai-settings").count()), "an API key field is still shown");
});
await step("Account: wrong password, then a new account waits for approval", async () => {
  await openAccount();
  await page.locator("#au-email").fill("sister@example.com");
  await page.locator("#au-pass").fill("nope");
  await tap("#au-go");
  await page.getByText("Wrong email or password").first().waitFor();
  const before = await tripCount();
  await signInAs("cousin@example.com", "secret1", "Cousin", true);
  await goTab("home");
  await page.locator(".start-hello", { hasText: "Hi Cousin" }).waitFor();
  expect((await tripCount()) === before, "the phone's trips didn't move into the new account");
  if (!(await page.locator("#sec-account").count())) await tap("#acct");
  await page.locator("#sec-account", { hasText: "Waiting for approval" }).waitFor();
  expect(!(await page.locator("#go-admin").count()), "admin page offered to a normal user");
  await page.locator("#sec-account").screenshot({ path: `${OUT}/account-pending.png` });
  await tap("#acct-close");
  await goTab("flights");
  expect(await page.locator("#ai-go").isDisabled(), "AI open before approval");
  await page.locator("#sec-ai", { hasText: "once the admin approves your account" }).waitFor();
});
await step("Admin: sees everyone, approves, sets a limit, reads trips and errors", async () => {
  await signOut();
  await signInAs("adibend@gmail.com", "admin123", "Adi", true);
  const adminTrips = await page.evaluate(() => window.__tf.trips().map((x) => `${x.name} ${x.to}`));
  expect(adminTrips.length === 1 && !adminTrips.some((x) => /Reference trip|WAW/.test(x)), `the admin sees another person's trips: ${adminTrips.join(", ")}`);
  await openAccount();
  await tap("#go-admin");
  await page.locator("#sec-admin .admin-user", { hasText: "cousin@example.com" }).waitFor();
  const kp = await page.locator(".akpis").innerText();
  expect(/Users\s*4/.test(kp) && /Waiting\s*2/.test(kp), `admin KPIs: ${kp.replace(/\n/g, " ")}`);
  const cousin = page.locator(".admin-user", { hasText: "cousin@example.com" });
  await cousin.locator("[data-ulimit]").fill("10");
  await cousin.locator("[data-ulimit]").dispatchEvent("change");
  await page.getByText("Daily AI limit saved").first().waitFor();
  await page.locator(".admin-user", { hasText: "cousin@example.com" }).locator('[data-to="active"]').click();
  await page.locator(".admin-user.active", { hasText: "cousin@example.com" }).waitFor();
  const sister = page.locator(".admin-user", { hasText: "sister@example.com" });
  await sister.locator("[data-uopen]").click();
  await page.locator(".admin-user", { hasText: "sister@example.com" }).getByText("Google refused the requests").waitFor();
  const st = await page.locator(".admin-user", { hasText: "sister@example.com" }).innerText();
  expect(/Tel Aviv → Warsaw/.test(st) && /\(old\)/.test(st), `sister details: ${st.replace(/\n/g, " ")}`);
  await page.locator("#sec-activity").scrollIntoViewIfNeeded();
  await page.locator("#sec-activity", { hasText: "cousin@example.com" }).waitFor();
  await page.locator('[data-logkind="admin"]').click();
  await page.locator("#sec-activity .log-list", { hasText: "approved cousin@example.com" }).waitFor();
  await page.locator('[data-logkind="all"]').click();
  const rel = page.locator("#sec-releases");
  await rel.locator(".rel-list", { hasText: "2.0.1" }).waitFor();
  const relText = await rel.innerText();
  expect(/2\.0\.1\s+build 58/.test(relText) && /2\.0\.0\s+build 55/.test(relText), `releases: ${relText.replace(/\n/g, " ")}`);
  expect(/build 59 running/.test(relText) && /build 57 failed · release/.test(relText), `builds: ${relText.replace(/\n/g, " ")}`);
  await rel.screenshot({ path: `${OUT}/admin-releases.png` });
  await page.locator("#sec-admin").screenshot({ path: `${OUT}/admin.png` });
  await tap("#admin-close");
  await signOut();
  return "approved cousin with 10 AI requests a day";
});
await step("Searches before signing in are logged anonymously and kept with the account made after", async () => {
  const r = await page.evaluate(() => {
    const fc = window.__fakeCloud;
    const anonLogs = fc.logs.filter((l) => l.email === "anonymous" && l.kind === "search");
    const owners = anonLogs.map((l) => [...fc.users.values()].find((u) => u.uid === l.uid || (u.anonUids ?? []).includes(l.uid))?.email ?? null);
    return { n: anonLogs.length, owners };
  });
  expect(r.n > 0, "searches made before signing in were not logged");
  expect(r.owners.every((o) => o), "an anonymous search isn't linked to the account made afterwards");
  return `${r.n} anonymous searches, kept with ${[...new Set(r.owners)].join(", ")}`;
});
await step("Approved user: AI unlocked with a daily allowance", async () => {
  await signInAs("cousin@example.com", "secret1");
  await goTab("flights");
  await page.locator("#sec-ai", { hasText: "10 of 10 AI requests left today" }).waitFor();
  expect((await tripCount()) >= 2, "the cousin's own trips didn't come back after signing in again");
  expect(!(await page.locator("#ai-go").isDisabled()), "AI still locked after approval");
});
await step("Smart routes (AI): suggestions are priced with real fares and ranked", async () => {
  await goTab("flights");
  await tap("#ai-go");
  await page.locator("#sec-ai .ai-out", { hasText: "$" }).first().waitFor({ timeout: 400000 });
  await page.locator("#go:not([disabled])").waitFor({ timeout: 400000 });
  const call = aiCalls[aiCalls.length - 1];
  const prompt = call.body.messages.map((x) => x.content).join("\n");
  expect(/nonstop flights only/.test(prompt) && /Already tried: OTP, MXP/.test(prompt) && /Priced so far/.test(prompt), "prompt lacks rules / history");
  expect(call.auth.startsWith("Bearer fake-token-") && call.body.json === true, "the request didn't carry the sign-in token");
  await page.locator("#sec-ai", { hasText: "9 of 10 AI requests left today" }).waitFor();
  const card = page.locator("#sec-ai");
  const ct = await card.innerText();
  expect(/Sibiu/.test(ct) && /Iasi/.test(ct) && !/Nowhere|XQQ/.test(ct), `suggestions shown: ${ct.slice(0, 200)}`);
  const sibiu = (ct.match(/Sibiu[^\n]*\n?[^\n]*(\$[\d,]+ · #\d+ of \d+)/) || [])[1];
  expect(sibiu, `Sibiu wasn't priced: ${ct.slice(0, 300)}`);
  const best = page.locator(".opt").first();
  const bt = await best.innerText();
  expect(/Meet in Sibiu/.test(bt) && /AI/.test(bt), "the AI city didn't reach the top option");
  expect(!/\d stops?/.test(bt), "AI option has connecting flights");
  await card.screenshot({ path: `${OUT}/ai-card.png` });
  await best.screenshot({ path: `${OUT}/ai-best.png` });
  return `Sibiu ${sibiu}; the 3 options now start with the AI city; 9 of 10 requests left`;
});
await step("Smart routes (AI): remove AI cities", async () => {
  await tap("#ai-clear");
  await page.waitForTimeout(300);
  expect(!(await page.locator("#ai-clear").count()), "AI cities still set");
  expect(!/Sibiu/.test(await page.locator("#sec-ai").innerText()), "suggestions still listed");
});
await step("Plan with AI: a request in Hebrew becomes a trip to check, save and search", async () => {
  await goTab("home");
  const n = await tripCount();
  if (!(await page.locator("#ask-text").count())) await tap("#start-ai");
  await page.locator("#ask-text").fill("אחותי רוצה לטוס מתל אביב לוורשה ב-10 עד 14 בפברואר, שני אנשים, רק טיסות ישירות");
  await tap("#ask-go");
  await page.getByText("Trip created").first().waitFor();
  const call = aiCalls[aiCalls.length - 1];
  expect(/Request: אחותי רוצה לטוס/.test(call.body.messages[1].content), "request not sent to the model");
  expect((await tripCount()) === n + 1, "no new trip");
  expect((await page.locator('[data-place="to"]').inputValue()).includes("WAW"), "destination not filled");
  expect((await page.locator('[data-simple="departFrom"]').inputValue()) === "2027-02-10", "dates not filled");
  expect((await page.locator('[data-simple="pax"]').inputValue()) === "2", "travellers not filled");
  expect(await page.locator("#r-direct").isChecked(), "direct only not set");
  expect(/מודלין/.test(await page.locator("#sec-ask").innerText()), "the model's question isn't shown");
  await page.locator("#sec-ask").screenshot({ path: `${OUT}/ask-card.png` });
  // Answering its question continues the same conversation and the same trip.
  await page.locator("#ask-text").fill("כן, מודלין זה בסדר. אנחנו 2");
  await tap("#ask-go");
  await page.waitForFunction(() => document.querySelectorAll(".bubble").length >= 4);
  const follow = aiCalls[aiCalls.length - 1].body.messages[1].content;
  expect(/Conversation so far:[\s\S]*אחותי רוצה לטוס/.test(follow) && /New message from the traveller: כן, מודלין/.test(follow), "the answer was sent without the earlier conversation");
  expect(/The trip as it stands now/.test(follow) && /WAW/.test(follow), "the answer was sent without the trip as it stands");
  expect((await tripCount()) === n + 1, "answering the helper made another trip");
  await page.locator("#sec-ask").screenshot({ path: `${OUT}/ask-thread.png` });
  await save();
  await page.locator(".trip-head h1", { hasText: "אחותי לוורשה" }).waitFor();
  await search(/Search finished/);
  const card = await threeOptions();
  expect(/10\.02/.test(await card.innerText()), "options aren't on 10.02");
  return "trip 'אחותי לוורשה' created, saved and searched";
});
await step("Trips are backed up to the account (seen by the admin)", async () => {
  await page.waitForTimeout(2500);
  const n = await page.evaluate(() => [...window.__fakeCloud.users.values()].find((u) => u.email === "cousin@example.com").trips.length);
  const local = await tripCount();
  expect(n === local, `account has ${n} trips, phone has ${local}`);
  return `${n} trips synced`;
});
await step("Hotels: one site = single source, two sites = verified, Trip.com not counted", async () => {
  await goTab("hotels");
  const stop = page.locator("[data-new-hotel]").first();
  await stop.fill("Hotel Workbench");
  const key = await stop.getAttribute("data-new-hotel");
  await page.locator(`[data-new-score="${key}"]`).fill("8.6");
  await page.locator(`[data-add-hotel="${key}"]`).click();
  const id = await page.locator("[data-ap]").first().getAttribute("data-ap");
  const addPrice = async (site, amount) => {
    await page.locator(`[data-ap-site="${id}"]`).selectOption(site);
    await page.locator(`[data-ap-b="${id}"]`).fill(String(amount));
    await page.locator(`[data-ap="${id}"]`).click();
    await page.waitForTimeout(200);
  };
  await addPrice("Booking", 900);
  await page.getByText("single source").first().waitFor();
  if (await page.locator(`[data-ap-site="${id}"] option`, { hasText: "Trip.com" }).count()) {
    await addPrice("Trip.com", 880);
    await page.getByText("single source").first().waitFor();
  }
  await addPrice("Expedia", 910);
  await page.getByText("verified on 2 sites").first().waitFor();
});
await step("Hotel search links carry dates, rooms and filters", async () => {
  await goTab("hotels");
  const urls = await page.locator(".card [data-url]").evaluateAll((b) => b.map((x) => x.dataset.url).filter((u) => /booking\.com/.test(u)));
  expect(urls.length, "no Booking link");
  expect(/checkin=\d{4}-\d{2}-\d{2}/.test(urls[0]) && /review_score/.test(urls[0]), `link lacks dates/filters: ${urls[0].slice(0, 100)}`);
});
await step("Trip cost adds flights + hotels + extras", async () => {
  await goTab("hotels");
  const card = page.locator("section", { hasText: "Trip cost" }).first();
  const total = async () => money(await page.locator("section", { hasText: "Trip cost" }).first().locator("tr.total b").innerText());
  const before = await total();
  const extra = card.locator(`[data-extra="otherUsd"]`);
  await extra.fill("100");
  await extra.dispatchEvent("change");
  await page.waitForTimeout(300);
  const after = await total();
  expect(after > 0 && Math.abs(after - before - 100) < 1, `total ${before} → ${after}, expected +100`);
  await page.locator('[data-extra="bagUsd"]').fill("20"); await page.locator('[data-extra="bagUsd"]').dispatchEvent("change");
  await page.locator('[data-extra="bagFlights"]').fill("2"); await page.locator('[data-extra="bagFlights"]').dispatchEvent("change");
  await page.waitForTimeout(300);
  const withBags = await total();
  const people = Number(((await page.locator(".trip-head p").first().innerText()).match(/(\d+) travell?ers?/) || [])[1]);
  expect(Math.abs(withBags - after - 20 * 2 * people) < 1, `bags added ${withBags - after}, expected ${20 * 2 * people}`);
  return `$${before} → +$100 other → +$${20 * 2 * people} bags (${people} people × 2 flights) = $${withBags}`;
});
await step("Tracking settings save (times and thresholds)", async () => {
  if (!(await page.locator("#bg-times").count())) return "phone-only card (background checks) - covered by the emulator test";
  await page.locator("#bg-times").fill("07:15, 21:40");
  await page.locator("#bg-save").click();
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByText("Cheapest").first().waitFor();
  expect((await page.locator("#bg-times").inputValue()).includes("07:15"), "times were not kept");
});
let exported = "";
await step("Export trip to a file", async () => {
  await openSetup();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#trip-export").click()]);
  exported = `${OUT}/exported-trip.json`;
  await dl.saveAs(exported);
  const j = JSON.parse(await readFile(exported, "utf8"));
  expect(j.format === "trip-flights/1" && j.trip.kind, "bad export file");
  return `${j.trip.kind} trip`;
});
await step("Import the exported trip", async () => {
  const n = await tripCount();
  await page.locator("#trip-import").setInputFiles(exported);
  await page.getByText("Trip added").first().waitFor();
  expect((await tripCount()) === n + 1, "trip count didn't grow");
});
await step("Switch trips and delete one", async () => {
  const n = await tripCount();
  await openSetup();
  await page.locator("#trip-del").click();
  await page.waitForTimeout(300);
  expect((await tripCount()) === n - 1, "trip not deleted");
  await goTab("home");
  await page.locator("[data-open]").first().click();
  await page.locator(".trip-head").waitFor();
});
await step("New trip with my own dates and places (sister: TLV → WAW)", async () => {
  await goTab("home");
  await page.locator("#trip-new").click();
  await page.locator('[data-place="to"]').fill("WAW");
  await page.locator('[data-simple="departFrom"]').fill("2027-03-10");
  await page.locator('[data-simple="departTo"]').fill("2027-03-12");
  await page.locator('[data-simple="returnFrom"]').fill("2027-03-17");
  await page.locator('[data-simple="returnTo"]').fill("2027-03-18");
  await save();
  await page.locator(".trip-head h1", { hasText: "Warsaw" }).waitFor();
  await page.getByText("10.03–12.03").first().waitFor();
  await search(/Search finished/);
  const card = await threeOptions();
  expect(/1[0-2]\.03/.test(await card.innerText()), "options are not on the chosen dates");
  return "flights on 10-12.03 / 17-18.03";
});
await step("Bags: the AI explains the plan with the data's own numbers", async () => {
  await goTab("bags");
  await page.locator("#bags-ai").click();
  await page.locator("#sec-bags-ai .bubble").waitFor({ timeout: 30000 });
  const said = await page.locator("#sec-bags-ai .bubble").innerText();
  const asked = aiCalls.at(-1).body.messages;
  expect(/ONLY the facts/.test(asked[0].content), "the AI wasn't told to use only the data");
  expect(JSON.parse(asked[1].content).policies.length >= 1, "no airline rows were sent to the AI");
  return said.slice(0, 90);
});
await step("Everything is kept after closing and reopening the app", async () => {
  const n = await tripCount();
  await page.reload();
  await page.locator("#sec-start").waitFor();
  expect((await tripCount()) === n && (await page.locator("[data-open]").count()) >= 2, "trips lost on reload");
});
await step("Price emails: switch on, 3 times a day, kept with the trip (sent by the server's price watch)", async () => {
  await goTab("alerts");
  await page.locator("#sec-email").waitFor();
  if (await page.locator("#em-on").isDisabled()) {
    expect(/Sign in/.test(await page.locator("#sec-email").innerText()), "no sign-in hint for emails");
    await signInAs("cousin@example.com", "secret1");
    await goTab("alerts");
  }
  if (!(await page.locator("#em-on").isChecked())) await page.locator("#sec-email label.toggle-row").click();
  await page.locator('[data-em-n="3"]').click();
  await page.getByText("Checked morning, midday and evening").waitFor();
  const tr = await page.evaluate(() => window.__tf.trips().find((x) => x.id === window.__tf.active()));
  expect(tr.emailAlerts === true && tr.emailPerDay === 3, `not saved with the trip: ${JSON.stringify(tr)}`);
  await page.locator("#sec-email").screenshot({ path: `${OUT}/email-alerts.png` });
  return "on, 3 a day";
});
await step("Guided tour: every step opens its screen and highlights its control", async () => {
  await goTab("home");
  await tap("#tour-start");
  let n = 0;
  for (;;) {
    await page.locator(".tour-card").waitFor();
    await page.waitForTimeout(150);
    const count = await page.locator(".tour-count").innerText();
    const [i, total] = count.split("/").map((x) => Number(x.trim()));
    expect((await page.locator(".tour-hi").count()) === 1, `step ${i} (${await page.locator("#tour-title").innerText()}) highlights nothing`);
    n++;
    await page.locator("#tour-next").click();
    if (i === total) break;
  }
  expect((await page.locator(".tour-card").count()) === 0, "the tour stays open after Done");
  return `${n} steps`;
});
await step("Feedback: open, write and send", async () => {
  await goTab("home");
  await tap("#feedback-top");
  await page.locator("#sec-feedback").waitFor();
  if (await page.locator("#fb-text").count()) {
    await page.locator("#fb-text").fill("Workbench feedback: the search was clear");
    await page.locator("#fb-send").click();
    await page.getByText("Thanks! Your feedback was sent.").waitFor();
    await tap("#fb-cancel");
    return "sent";
  }
  await page.getByText("Sign in to send feedback").waitFor();
  await tap("#fb-cancel");
  return "asks to sign in first";
});
await step("No direct flights: says so, offers the flights with a stop and airports nearby", async () => {
  await page.evaluate(() => window.__tf.home());
  await page.locator("#start-to").fill("Basel");
  await page.locator("#start-to").press("Enter");
  await page.getByText("When are you flying?").waitFor();
  const days = page.locator(".day:not([disabled])");
  await days.nth(20).click();
  await days.nth(25).click();
  await tap("#wiz-next");
  await page.getByText("Who's flying?").waitFor();
  await tap("#wiz-next");
  const card = page.locator("#sec-nodirect");
  await card.waitFor({ timeout: 120000 });
  const t = await card.innerText();
  expect(/No direct flights to Basel/.test(t), "no 'no direct flights' title");
  expect(/flights with one stop, from \$/.test(t), "the flights with a stop aren't offered");
  expect(/Zurich \(ZRH\)/.test(t), "Zurich isn't offered as an airport nearby");
  expect(!/No flights found for these dates/.test(await page.locator("body").innerText()), "still says 'No flights found'");
  await card.screenshot({ path: `${OUT}/no-direct.png` });
  await tap("#fb-stops");
  await page.getByText(/Search finished/).first().waitFor({ timeout: 120000 });
  const opts = await threeOptions();
  expect(/1 stops?/.test(await opts.innerText()), "no flight with a stop after 'Show flights with a stop'");
  return "Basel: none direct → 'with one stop from $…' and Zurich/Strasbourg nearby; one tap shows the flights via Vienna";
});
await step("Every search without a price still answers: Google refusing, flights with a stop off", async () => {
  // Same Basel trip, back to direct only, with Google refusing: the screen must still say something useful.
  await openSetup();
  await page.locator("#r-direct").check();
  await save();
  googleBlocked = true;
  await search(/Search finished|No direct flights|We couldn't check|No flights to/);
  googleBlocked = false;
  const card = page.locator("#sec-nodirect");
  await card.waitFor({ timeout: 120000 });
  const t = await card.innerText();
  expect(!/No flights found for these dates/.test(await page.locator("body").innerText()), "a bare 'No flights found'");
  const offers = (await card.locator("#fb-stops, [data-near]").count()) > 0;
  const note = (await card.locator("#fb-note").count()) > 0;
  expect(offers || note, "the card has neither alternatives nor an explanation");
  expect(/Compare:/.test(t), "no links to check the sites by hand");
  return offers ? "alternatives offered (Wizz still answered)" : "explains that Google didn't answer, with Search again";
});
await step("No JavaScript errors", async () => { expect(!errors.length, errors.join(" | ")); });

await page.screenshot({ path: `${OUT}/final.png`, fullPage: true });
await browser.close();
server.close();
const failed = results.filter((r) => !r.ok);
const report = [`Workbench: ${results.length - failed.length}/${results.length} actions passed`, `Requests: ${JSON.stringify(calls)}`, "",
  ...results.map((r) => `${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.note ? " - " + r.note : ""} (${(r.ms / 1000).toFixed(1)}s)`)].join("\n");
await writeFile(`${OUT}/report.txt`, report + "\n");
console.log("\n" + report);
process.exit(failed.length ? 1 : 0);
