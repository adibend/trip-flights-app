// Scheduled price watch (GitHub Actions, .github/workflows/price-watch.yml): for every approved user,
// checks the trips they asked to be emailed about, at the times they chose (1, 2 or 3 a day), and emails
// them from the admin's Gmail when a price drops. The first check of a trip sends a "now watching" email.
//
// Secrets: FIREBASE_SERVICE_ACCOUNT (JSON), GMAIL_USER, GMAIL_APP_PASSWORD; RELAY_URL + RELAY_KEY for the
// searches (the same relay the web app uses). Missing secrets: the run explains what's missing and stops.
// WATCH_SLOT=all checks every trip regardless of its times (manual test runs); WATCH_ONLY=<email> limits
// the run to one person; DRY_RUN=1 checks but sends and saves nothing.
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cert, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import nodemailer from "nodemailer";
import { relayHttp } from "../src/relay-http";
import { tripFromDoc } from "../src/rescue";
import { dueNow, slotOf, wantsEmail, watchTrip, type WatchState, type WatchTrip, type WatchUser } from "../src/watch";

const env = process.env;
// The repository is public, and so are its Actions run logs: no email, name or trip in them.
const anon = (email: string) => `user ${createHash("sha256").update(email).digest("hex").slice(0, 6)}`;
const summary = (line: string) => {
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, line + "\n");
};
const missing = ["FIREBASE_SERVICE_ACCOUNT", "GMAIL_USER", "GMAIL_APP_PASSWORD", "RELAY_URL", "RELAY_KEY"].filter((k) => !env[k]);
if (missing.length) {
  summary(`### Price watch did not run\nMissing secrets: ${missing.join(", ")}. Add them in GitHub → Settings → Secrets and variables → Actions.`);
  process.exit(env.REQUIRE_SECRETS ? 1 : 0);
}

const ADMIN = (env.GMAIL_USER ?? "").toLowerCase();
const APP_URL = env.APP_URL ?? "https://trip-flights.adibend.workers.dev";
const DRY = env.DRY_RUN === "1";
const now = new Date();
const today = now.toISOString().slice(0, 10);
const slot = slotOf(now);
const MAX_TRIPS_PER_USER = 3;
const MAX_TRIPS_PER_RUN = 40;

initializeApp({ credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT!)) });
const db = getFirestore();
const mail = nodemailer.createTransport({ service: "gmail", auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } });
const http = relayHttp(env.RELAY_URL!, async () => ({ "x-relay-test": env.RELAY_KEY! }));

summary(`### Price watch ${now.toISOString().slice(0, 16)}Z · run ${["morning", "midday", "evening"][slot]}${env.WATCH_SLOT === "all" ? " (all trips, manual)" : ""}${DRY ? " · dry run" : ""}`);
let checked = 0, sent = 0, failed = 0;
const users = await db.collection("users").get();
for (const doc of users.docs) {
  const p = doc.data();
  const email = String(p.email ?? "").toLowerCase();
  if (!email || p.status === "blocked" || !(p.status === "active" || email === ADMIN)) continue;
  if (env.WATCH_ONLY && email !== env.WATCH_ONLY.toLowerCase()) continue;
  const u: WatchUser = { uid: doc.id, email, name: String(p.name ?? ""), lang: p.lang === "en" ? "en" : "he" };
  // The app saves each trip whole, as JSON in `data` (the name next to it).
  const trips = (await db.collection("users").doc(doc.id).collection("trips").get()).docs
    .map((d) => tripFromDoc(d.id, d.data()))
    .filter((t): t is WatchTrip & { kind: "simple" | "group" } => t != null)
    .filter((t) => wantsEmail(t, today) && (env.WATCH_SLOT === "all" || dueNow(t, slot)))
    .slice(0, MAX_TRIPS_PER_USER);
  for (const t of trips) {
    if (checked >= MAX_TRIPS_PER_RUN) break;
    checked++;
    const ref = db.collection("watch").doc(`${doc.id}_${t.id}`);
    try {
      const prev = ((await ref.get()).data() as WatchState | undefined) ?? null;
      const o = await watchTrip(http, { ...u, lang: t.x?.lang ?? u.lang }, t, prev, now, `${APP_URL}/`);
      if (o.email && !DRY) {
        await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to: o.email.to, subject: o.email.subject, html: o.email.html, text: o.email.text });
        sent++;
      }
      if (!DRY) {
        await ref.set({ ...o.state, uid: doc.id, tripId: t.id, email, updatedAt: FieldValue.serverTimestamp() });
        await db.collection("logs").add({ time: now.toISOString(), uid: doc.id, email, build: 0, kind: "alert", message: (o.note + (o.email ? ` · emailed "${o.email.subject}"` : "")).slice(0, 500) });
      }
      summary(`- ${anon(email)}: checked${o.email ? (DRY ? " · would email" : " · emailed") : ""}`);
    } catch (e) {
      failed++;
      summary(`- ${anon(email)}: failed`);
      console.error(`watch failed: ${String((e as Error).message ?? e).slice(0, 160)}`);
    }
  }
}
summary(`\n${checked} trips checked, ${sent} emails sent, ${failed} failed.`);
// Test runs (a push that changes the watch) also email the admin a short report, which proves Gmail works.
if (env.WATCH_REPORT === "1" && !DRY) {
  const lines = [`Price watch test run ${now.toISOString().slice(0, 16)}Z`, `${checked} trips checked, ${sent} emails sent, ${failed} failed.`,
    checked ? "" : "No trip of yours has \"Email me when the price drops\" on yet: turn it on on a trip's Price screen and run the watch again."];
  await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to: env.GMAIL_USER, subject: "Trip Flights: price watch test run", text: lines.join("\n") });
  summary("Report emailed to the admin.");
}
if (failed && failed === checked) process.exit(1);
