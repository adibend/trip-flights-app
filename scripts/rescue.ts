// Daily rescue (GitHub Actions, .github/workflows/rescue.yml): finds people whose search came back
// without a price, searches their trip again on the server with everything the app now offers, and
// emails them twice from the admin's Gmail: "I noticed you searched for …", then what was found.
//
// Secrets: FIREBASE_SERVICE_ACCOUNT, GMAIL_USER, GMAIL_APP_PASSWORD; RELAY_URL + RELAY_KEY for searches.
// RESCUE_LIVE=1 emails the people themselves; otherwise every email goes to the admin, marked with who
// would get it (a rehearsal). RESCUE_DAYS = how far back to look (default 1). RESCUE_SAMPLE=1 runs one
// sample case (Tel Aviv → Basel, direct only, like a real case) without Firestore, to the admin.
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cert, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import nodemailer from "nodemailer";
import { relayHttp } from "../src/relay-http";
import { ANON_EMAIL } from "../src/cloud";
import { checkTrip } from "../src/check";
import { DEFAULT_RULES, DEFAULT_SOURCES } from "../src/search";
import { defaultMulti } from "../src/groups";
import type { LogEntry } from "../src/cloud";
import { failedSearches, fixMail, noticeMail, tripFromDoc, whatWeFound, type Mail } from "../src/rescue";
import type { WatchTrip } from "../src/watch";

const env = process.env;
// The repository is public, and so are its Actions run logs: lines written here never hold an email,
// a name, a trip or an email subject. Who and what go only to the admin's report email.
const anon = (email: string) => `user ${createHash("sha256").update(email).digest("hex").slice(0, 6)}`;
const report: string[] = [];
const summary = (line: string) => {
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, line + "\n");
};
// A test run before the Firebase key is added runs the sample case, so the emails can be seen.
const SAMPLE = env.RESCUE_SAMPLE === "1" || (env.RESCUE_SAMPLE_IF_NO_FIREBASE === "1" && !env.FIREBASE_SERVICE_ACCOUNT);
const need = ["GMAIL_USER", "GMAIL_APP_PASSWORD", "RELAY_URL", "RELAY_KEY", ...(SAMPLE ? [] : ["FIREBASE_SERVICE_ACCOUNT"])];
const missing = need.filter((k) => !env[k]);
if (missing.length) {
  summary(`### Rescue did not run\nMissing secrets: ${missing.join(", ")}. Add them in GitHub → Settings → Secrets and variables → Actions.`);
  process.exit(0);
}
const ADMIN = env.GMAIL_USER!.toLowerCase();
const LIVE = env.RESCUE_LIVE === "1" && !SAMPLE;
const APP_URL = env.APP_URL ?? "https://trip-flights.adibend.workers.dev/";
const now = new Date();
const days = Math.max(1, Number(env.RESCUE_DAYS || 1));
const since = new Date(now.getTime() - days * 864e5).toISOString();
const mail = nodemailer.createTransport({ service: "gmail", auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } });
const http = relayHttp(env.RELAY_URL!, async () => ({ "x-relay-test": env.RELAY_KEY! }));

/** Sends to the person when live; otherwise to the admin, saying who would get it. */
async function send(m: Mail) {
  const to = LIVE ? m.to : ADMIN;
  const mark = LIVE ? "" : `[בדיקה · היה נשלח אל ${m.to}] `;
  await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to, subject: mark + m.subject, html: (LIVE ? "" : `<p style="background:#fff4d6;padding:8px;border-radius:8px;font-family:Arial">${mark}</p>`) + m.html, text: mark + "\n\n" + m.text });
}

async function rescue(email: string, name: string, lang: "he" | "en", trip: WatchTrip) {
  // 1. The same trip, searched again with everything the app does now (stops, airports nearby).
  const why: string[] = [];
  const ev = { blocked: (src: string, m: string) => why.push(`${src} blocked: ${m}`), failed: (src: string, m: string) => why.push(`${src} failed: ${m}`) };
  let r = await checkTrip(http, trip, lang, DEFAULT_SOURCES, ev, { fallback: true, avia: http });
  let found = whatWeFound(trip, r);
  // A source that refused the server may answer a little later: try twice more before writing back.
  for (let i = 0; i < 2 && found.kind === "nothing" && r.simpleSaved?.fallback?.refused?.length; i++) {
    await new Promise((res) => setTimeout(res, 45_000));
    r = await checkTrip(http, trip, lang, DEFAULT_SOURCES, ev, { fallback: true, avia: http });
    found = whatWeFound(trip, r);
  }
  // 2. Only a real answer reaches the person: "I noticed you searched…", then what was found.
  // "Nothing" from the server can be Google answering it empty, so that goes to the admin only.
  const m = fixMail(email, name, trip, found, lang, APP_URL);
  if (found.kind !== "nothing") {
    await send(noticeMail(email, name, trip, lang, APP_URL));
    await new Promise((res) => setTimeout(res, 20_000));
    await send(m);
  } else {
    await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to: ADMIN, subject: `Trip Flights: rescue found no answer (not sent to the user)`, text: `${email}\n${trip.name}\n\nThe search again found nothing, which from the server can mean Google answered it empty. Nothing was sent to the user; it will be tried again tomorrow.\n\n${m.text}` });
  }
  // Diagnostics with no personal data (for the public run log): what each search returned.
  const fb = r.simpleSaved?.fallback;
  const diag = `${r.simpleSaved?.outbound.length ?? 0} out / ${r.simpleSaved?.inbound.length ?? 0} back offers; with a stop ${fb?.stops.count ?? "-"}; nearby ${fb?.nearby.map((n) => `${n.code} $${n.best}`).join(", ") || "none"}; ${why.slice(0, 6).join(" | ") || "no source errors"}`;
  return { found, subject: m.subject, diag };
}

summary(`### Rescue ${now.toISOString().slice(0, 16)}Z · ${SAMPLE ? "sample case" : `searches since ${since.slice(0, 16)}Z`} · ${LIVE ? "LIVE: emails go to the people" : "rehearsal: every email goes to the admin"}`);
let done = 0, failed = 0;
if (SAMPLE) {
  const d = (n: number) => new Date(now.getTime() + n * 864e5).toISOString().slice(0, 10);
  const trip = {
    id: "sample", name: "Tel Aviv → Basel", kind: "simple" as const, multi: defaultMulti(), rules: { ...DEFAULT_RULES }, lastPrices: {},
    simple: { from: "TLV", to: "BSL", departFrom: d(60), departTo: d(62), oneWay: false, returnFrom: d(67), returnTo: d(69), pax: 2 },
  };
  const o = await rescue("traveller@example.com", "דנה", "he", trip);
  summary(`- sample case: ${o.found.kind} · ${o.found.kind === "nothing" ? "nothing sent to the user; a note to the admin" : "both emails sent to the admin"}\n- ${o.diag}`);
  report.push(`Sample (Tel Aviv → Basel): ${o.found.kind} · "${o.subject}"`);
  done++;
} else {
  initializeApp({ credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT!)) });
  const db = getFirestore();
  const logs = (await db.collection("logs").where("time", ">=", since).get()).docs.map((d) => d.data() as LogEntry);
  const cases = failedSearches(logs, since, (e) => e === ADMIN && env.RESCUE_ADMIN !== "1");
  summary(`${cases.length} search(es) without a price to rescue.`);
  for (const c0 of cases.slice(0, 15)) {
    try {
      // A search made before signing in: find the account it belongs to now (the same id, or one
      // that noted it). With no account there is no address: counted for the admin, not emailed.
      let c = c0;
      if (c.email === ANON_EMAIL) {
        const same = await db.collection("users").doc(c.uid).get();
        const owner = same.exists ? same : (await db.collection("users").where("anonUids", "array-contains", c.uid).limit(1).get()).docs[0];
        if (!owner) { summary("- an anonymous search with no account yet: not emailed"); report.push(`anonymous ${c.uid.slice(0, 6)} · ${c.tripName}: no account, no address`); continue; }
        c = { ...c, uid: owner.id, email: String(owner.data()?.email ?? "") };
        if (!c.email) continue;
      }
      const user = (await db.collection("users").doc(c.uid).get()).data() ?? {};
      const docs = (await db.collection("users").doc(c.uid).collection("trips").get()).docs;
      const doc = docs.find((d) => d.data().name === c.tripName);
      const trip = doc && tripFromDoc(doc.id, doc.data());
      if (!trip) { summary(`- ${anon(c.email)}: the trip is no longer in the account, skipped`); report.push(`${c.email} · ${c.tripName}: trip no longer in the account`); continue; }
      const ref = db.collection("rescue").doc(`${c.uid}_${trip.id}`);
      const prev = (await ref.get()).data();
      if (LIVE && prev?.searchTime === c.time) { summary(`- ${anon(c.email)}: already rescued`); continue; }
      const lang = user.lang === "en" ? "en" : "he";
      const o = await rescue(c.email, String(user.name ?? ""), lang, trip);
      if (LIVE && o.found.kind !== "nothing") {
        await ref.set({ uid: c.uid, tripId: trip.id, email: c.email, searchTime: c.time, found: o.found.kind, sentAt: FieldValue.serverTimestamp() });
        await db.collection("logs").add({ time: new Date().toISOString(), uid: c.uid, email: c.email, build: 0, kind: "alert", message: `Rescue: ${c.tripName}: ${o.found.kind} · emailed "${o.subject}"`.slice(0, 500) });
      }
      summary(`- ${anon(c.email)}: ${o.found.kind} · ${LIVE ? "emailed" : "rehearsal emailed to the admin"}`);
      report.push(`${c.email} · ${c.tripName}: ${o.found.kind} · "${o.subject}"${LIVE ? "" : " (rehearsal: sent to you)"}`);
      done++;
    } catch (e) {
      failed++;
      summary(`- ${anon(c.email)}: failed`);
      report.push(`${c.email} · ${c.tripName}: failed: ${String((e as Error).message ?? e).slice(0, 300)}`);
    }
  }
}
summary(`\n${done} rescued, ${failed} failed.`);
// Who and what, for the admin only (never in the public run log).
if (report.length)
  await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to: ADMIN, subject: `Trip Flights: rescue report (${done} rescued, ${failed} failed)`, text: report.join("\n") });
if (failed && !done) process.exit(1);
