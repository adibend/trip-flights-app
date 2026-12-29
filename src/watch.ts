// Server-side price watch: runs on a schedule (GitHub Actions), checks every trip a user asked to be
// emailed about, and writes the emails to send. No phone needed, so it works for the web app, iPhone and
// Android alike. Pure logic here; scripts/price-watch.ts does the reading, sending and saving.
import type { Http } from "./http";
import { checkTrip, type CheckInput } from "./check";
import { compareSnapshots, DEFAULT_THRESHOLDS, type Alert, type Snapshot, type Thresholds } from "./alerts";
import { DEFAULT_SOURCES } from "./search";

export interface WatchTrip extends CheckInput {
  id: string;
  name: string;
  x?: { emailAlerts?: boolean; emailPerDay?: number; lang?: "he" | "en" };
}

/**
 * The watch runs three times a day: morning, midday and evening (Israel time). A trip checked once a day
 * is checked in the morning, twice a day morning and evening, three times a day at every run.
 */
export const SLOTS_BY_TIMES: Record<number, number[]> = { 1: [0], 2: [0, 2], 3: [0, 1, 2] };
export function slotOf(now: Date): number {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Jerusalem" }).format(now));
  return h < 11 ? 0 : h < 17 ? 1 : 2;
}
export function dueNow(t: WatchTrip, slot: number): boolean {
  const n = Math.min(3, Math.max(1, Math.round(t.x?.emailPerDay ?? 2)));
  return SLOTS_BY_TIMES[n].includes(slot);
}
export interface WatchUser {
  uid: string;
  email: string;
  name: string;
  lang: "he" | "en";
}
/** What the watch remembers per trip between runs (stored by the server, not by the user). */
export interface WatchState {
  snapshot: Snapshot | null;
  best: number | null;
  lastRun: string | null;
  lastEmail: string | null;
}
export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
}
export interface WatchOutcome {
  tripId: string;
  state: WatchState;
  email: Email | null;
  note: string; // one line for the run log
}

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** The first day this trip flies: a watch stops once it has passed. */
export function firstDay(t: WatchTrip): string {
  return t.kind === "simple" ? t.simple.departFrom : t.multi.meetFrom || t.multi.groups?.[0]?.viaDate || "";
}

export function wantsEmail(t: WatchTrip, today: string): boolean {
  const day = firstDay(t);
  return t.x?.emailAlerts === true && !!day && day > today;
}

export function compose(u: WatchUser, trip: WatchTrip, best: number | null, prevBest: number | null, alerts: Alert[], first: boolean, appUrl: string): Email {
  const he = u.lang === "he";
  const name = trip.name || (he ? "הטיול שלך" : "your trip");
  const drop = prevBest != null && best != null ? prevBest - best : 0;
  const subject = first
    ? he ? `מתחילים לעקוב: ${name}${best != null ? ` · ${money(best)}` : ""}` : `Now watching: ${name}${best != null ? ` · ${money(best)}` : ""}`
    : he ? `ירידת מחיר: ${name}${best != null ? ` · ${money(best)}` : ""}${drop > 0 ? ` (−${money(drop)})` : ""}` : `Price drop: ${name}${best != null ? ` · ${money(best)}` : ""}${drop > 0 ? ` (−${money(drop)})` : ""}`;
  const lines = first
    ? [he ? `נבדוק את המחירים כמה פעמים ביום ונשלח מייל כשהם יורדים.` : `We'll check prices a few times a day and email you when they drop.`]
    : alerts.slice(0, 6).map((a) => a.text[u.lang]);
  const priceLine = best != null ? (he ? `המחיר הכי זול עכשיו: ${money(best)}` : `Cheapest now: ${money(best)}`) : he ? "לא נמצא כרגע מסלול מלא." : "No full itinerary found right now.";
  const footer = he
    ? "המחירים בלי מזוודות, מ-Google Flights, וויז אייר וריינאייר. כדאי לבדוק באתר לפני הזמנה. להפסקת ההתראות: כבו את \"מייל כשהמחיר יורד\" במסך המחיר של הטיול."
    : "Prices without bags, from Google Flights, Wizz Air and Ryanair. Check the price on the site before booking. To stop these emails, turn off \"Email me when the price drops\" on the trip's Price screen.";
  const dir = he ? "rtl" : "ltr";
  const html = `<div dir="${dir}" style="font-family:Arial,sans-serif;font-size:16px;color:#15203f;max-width:560px">
<h2 style="margin:0 0 8px">${esc(subject)}</h2>
<p style="font-size:22px;font-weight:bold;color:#2f7d5c;margin:8px 0">${esc(priceLine)}</p>
<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<p><a href="${esc(appUrl)}" style="display:inline-block;background:#15203f;color:#fff;padding:12px 20px;border-radius:12px;text-decoration:none">${he ? "פתיחת הטיול" : "Open the trip"}</a></p>
<p style="color:#5a5f7a;font-size:13px">${esc(footer)}</p></div>`;
  const text = [subject, priceLine, ...lines.map((l) => `- ${l}`), appUrl, "", footer].join("\n");
  return { to: u.email, subject, html, text };
}

/**
 * Checks one trip and decides whether to email. The first check sends a "now watching" email with the
 * price (so people know it works); after that only real drops (by the app's alert thresholds) send one.
 */
export async function watchTrip(
  http: Http, u: WatchUser, trip: WatchTrip, prev: WatchState | null, now: Date, appUrl: string, th: Thresholds = DEFAULT_THRESHOLDS,
): Promise<WatchOutcome> {
  const r = await checkTrip(http, trip, u.lang, DEFAULT_SOURCES, { blocked() {}, failed() {} }, { avia: http });
  const first = !prev?.snapshot;
  const alerts = first ? [] : compareSnapshots(prev!.snapshot, r.snapshot, th);
  const prevBest = prev?.best ?? null;
  const totalDrop = prevBest != null && r.best != null ? prevBest - r.best : 0;
  // A drop of the whole trip by the leg thresholds counts too, even if no single leg crossed them.
  if (!first && !alerts.length && totalDrop >= Math.max(th.legUsd, (prevBest ?? 0) * (th.legPct / 100))) {
    alerts.push({ kind: "alt", drop: totalDrop, text: { en: `The whole trip dropped by ${money(totalDrop)} to ${money(r.best!)}`, he: `הטיול כולו ירד ב-${money(totalDrop)} ל-${money(r.best!)}` } });
  }
  const send = first || alerts.length > 0;
  const state: WatchState = {
    snapshot: r.snapshot,
    best: r.best,
    lastRun: now.toISOString(),
    lastEmail: send ? now.toISOString() : prev?.lastEmail ?? null,
  };
  return {
    tripId: trip.id,
    state,
    email: send ? compose(u, trip, r.best, prevBest, alerts, first, appUrl) : null,
    note: `${u.email} · ${trip.name || trip.id}: ${r.best != null ? money(r.best) : "no itinerary"}${first ? " (first check)" : alerts.length ? ` · ${alerts.length} drop(s)` : " · no change"}`,
  };
}
