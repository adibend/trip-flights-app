// Daily rescue (scripts/rescue.ts): finds people whose search came back without a price (like a user's
// "Tel Aviv → Basel: no flights"), searches their trip again on the server with everything the app now
// offers (flights with a stop, airports nearby), and emails them twice: "I noticed you searched for …",
// then "I checked, and here is what I found". Only the decisions and the emails live here (tested);
// reading Firestore, searching and sending are in the script.
import type { CheckResult } from "./check";
import type { LogEntry } from "./cloud";
import { bestCombos } from "./simple";
import { placeName } from "./trip";
import type { WatchTrip } from "./watch";

export interface FailedSearch { uid: string; email: string; tripName: string; time: string }

const FAILED = /^(.*): (no flights|0 itineraries)\b/;
const OK = /^(.*): (cheapest \$|[1-9]\d* itineraries)/;

/**
 * Searches that ended without a price and were not followed by a good search of the same trip.
 * One per person and trip (the latest), oldest first.
 */
export function failedSearches(logs: LogEntry[], since: string, skip: (email: string) => boolean = () => false): FailedSearch[] {
  const byTrip = new Map<string, FailedSearch>();
  for (const l of [...logs].sort((a, b) => a.time.localeCompare(b.time))) {
    if (l.kind !== "search" || skip(l.email)) continue;
    const bad = l.message.match(FAILED), good = l.message.match(OK);
    const name = (bad ?? good)?.[1];
    if (!name) continue;
    const key = `${l.uid}|${name}`;
    if (bad && l.time >= since) byTrip.set(key, { uid: l.uid, email: l.email, tripName: name, time: l.time });
    else if (good) byTrip.delete(key); // they found a price afterwards: nothing to rescue
  }
  return [...byTrip.values()];
}

/** The trip as the app saved it to the account (the full trip is kept as JSON in `data`). */
export function tripFromDoc(id: string, doc: { name?: string; data?: string }): (WatchTrip & { kind: "simple" | "group" }) | null {
  try {
    const t = JSON.parse(doc.data ?? "");
    if (!t || (t.kind !== "simple" && t.kind !== "group")) return null;
    return { ...t, id, name: doc.name || t.name || "" };
  } catch {
    return null;
  }
}

export type Found =
  | { kind: "price"; usd: number; lines: { en: string; he: string }[] }
  | { kind: "alternatives"; lines: { en: string; he: string }[] }
  | { kind: "nothing"; lines: { en: string; he: string }[] };

const money = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const city = (code: string, lang: "he" | "en") => placeName(code, lang);
const codes = (list: string) => list.split(/[\s,;]+/).filter((c) => /^[A-Za-z]{3}$/.test(c)).map((c) => c.toUpperCase());
const cities = (list: string, lang: "he" | "en") => [...new Set(codes(list).map((c) => city(c, lang)))].join("/");
const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** What the new search found, in a few lines for the email. */
export function whatWeFound(trip: WatchTrip, r: CheckResult): Found {
  if (r.best != null) {
    const lines: Found["lines"] = [];
    if (trip.kind === "simple" && r.simpleSaved) {
      const c = bestCombos(r.simpleSaved.outbound, r.simpleSaved.inbound, trip.simple.oneWay)[0];
      if (c) {
        const leg = (o: typeof c.out) => ({
          en: `${day(o.depDate)} ${city(o.from, "en")} → ${city(o.to, "en")}, ${o.airlines.join("/")}${o.stops ? `, ${o.stops} stop` : ", direct"}, ${money(o.totalUsd)}`,
          he: `${day(o.depDate)} ${city(o.from, "he")} ← ${city(o.to, "he")}, ${o.airlines.join("/")}${o.stops ? `, ${o.stops} עצירות` : ", ישירה"}, ${money(o.totalUsd)}`,
        });
        lines.push(leg(c.out));
        if (c.back) lines.push(leg(c.back));
      }
    }
    return { kind: "price", usd: r.best, lines };
  }
  const fb = r.simpleSaved?.fallback;
  const lines: Found["lines"] = [];
  if (fb?.stops.best != null)
    lines.push({ en: `${fb.stops.count} flights with one stop, from ${money(fb.stops.best)} for the trip (there is no direct flight on these dates)`, he: `${fb.stops.count} טיסות עם עצירה אחת, החל מ-${money(fb.stops.best)} לכל הטיול (אין טיסה ישירה בתאריכים האלה)` });
  for (const n of fb?.nearby ?? [])
    lines.push({ en: `Direct to ${city(n.code, "en")} (${n.code}), ${n.km} km away: from ${money(n.best)}`, he: `טיסה ישירה ל${city(n.code, "he")} (${n.code}), ${n.km} ק״מ משם: החל מ-${money(n.best)}` });
  if (lines.length) return { kind: "alternatives", lines };
  return {
    kind: "nothing",
    lines: [fb?.refused?.length
      ? { en: `${fb.refused.join(", ")} didn't answer this time, so there may be flights we couldn't see.`, he: `${fb.refused.join(", ")} לא ענו הפעם, ולכן ייתכן שיש טיסות שלא ראינו.` }
      : { en: "There are no flights on these dates, also not with a stop or to airports nearby. Other dates may work.", he: "אין טיסות בתאריכים האלה, גם לא עם עצירה ולא לשדות קרובים. כדאי לנסות תאריכים אחרים." }],
  };
}

export interface Mail { to: string; subject: string; html: string; text: string }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const greet = (name: string, lang: "he" | "en") => (lang === "he" ? `שלום${name ? " " + name.split(" ")[0] : ""},` : `Hi${name ? " " + name.split(" ")[0] : ""},`);
function wrap(lang: "he" | "en", title: string, body: string, appUrl: string, button: string) {
  return `<div dir="${lang === "he" ? "rtl" : "ltr"}" style="font-family:Arial,sans-serif;font-size:16px;color:#15203f;max-width:560px">
<h2 style="margin:0 0 10px">${esc(title)}</h2>${body}
<p><a href="${esc(appUrl)}" style="display:inline-block;background:#15203f;color:#fff;padding:12px 20px;border-radius:12px;text-decoration:none">${esc(button)}</a></p>
<p style="color:#5a5f7a;font-size:13px">${lang === "he" ? "Trip Flights · המחירים בלי מזוודות; כדאי לבדוק באתר לפני הזמנה." : "Trip Flights · Prices without bags; check on the site before booking."}</p></div>`;
}

/** "I noticed you searched for … and didn't get an answer. I'm checking it now." */
export function noticeMail(to: string, name: string, trip: WatchTrip, lang: "he" | "en", appUrl: string): Mail {
  const dest = trip.kind === "simple" ? cities(trip.simple.to, lang) : cities(trip.multi.dest, lang);
  const he = lang === "he";
  const subject = he ? `ראיתי שחיפשת טיסה ל${dest}` : `I saw you searched for a flight to ${dest}`;
  const p = he
    ? [`שמתי לב שניסית לחפש טיסה ל${dest} ב-Trip Flights ולא קיבלת תשובה.`, "זה היה באג אצלנו, וכבר תיקנו אותו. אני בודק עכשיו את החיפוש שלך מחדש ואשלח לך מה מצאתי."]
    : [`I noticed you tried to search for a flight to ${dest} in Trip Flights and didn't get an answer.`, "That was a bug on our side, and it's fixed. I'm running your search again now and will send you what I find."];
  return { to, subject, html: wrap(lang, subject, `<p>${esc(greet(name, lang))}</p>${p.map((x) => `<p>${esc(x)}</p>`).join("")}`, appUrl, he ? "פתיחת האפליקציה" : "Open the app"), text: [greet(name, lang), ...p, appUrl].join("\n\n") };
}

/** "I checked, and here is what I found." */
export function fixMail(to: string, name: string, trip: WatchTrip, found: Found, lang: "he" | "en", appUrl: string): Mail {
  const he = lang === "he";
  const dest = trip.kind === "simple" ? cities(trip.simple.to, lang) : cities(trip.multi.dest, lang);
  const subject = found.kind === "price"
    ? he ? `מצאתי: טיסות ל${dest} החל מ-${money(found.usd)}` : `Found: flights to ${dest} from ${money(found.usd)}`
    : found.kind === "alternatives"
      ? he ? `בדקתי את החיפוש ל${dest}: יש אפשרויות` : `I checked your search to ${dest}: there are options`
      : he ? `בדקתי את החיפוש ל${dest}` : `I checked your search to ${dest}`;
  const intro = found.kind === "price"
    ? he ? `בדקתי מחדש את החיפוש שלך ל${dest}, והפעם יש תוצאה: הכי זול כרגע ${money(found.usd)} לכל הטיול.` : `I ran your search to ${dest} again, and this time there is a result: the cheapest right now is ${money(found.usd)} for the whole trip.`
    : found.kind === "alternatives"
      ? he ? `בדקתי מחדש את החיפוש שלך ל${dest}. טיסה ישירה בתאריכים האלה אין, אבל מצאתי:` : `I ran your search to ${dest} again. There's no direct flight on these dates, but I found:`
      : he ? `בדקתי מחדש את החיפוש שלך ל${dest}.` : `I ran your search to ${dest} again.`;
  const items = found.lines.map((l) => l[lang]);
  const outro = he ? "באפליקציה, בטיול שלך, אפשר לראות את האפשרויות ולעבור להזמנה בלחיצה." : "In the app, on your trip, you can see the options and go to booking in one tap.";
  const html = wrap(lang, subject, `<p>${esc(greet(name, lang))}</p><p>${esc(intro)}</p>${items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}<p>${esc(outro)}</p>`, appUrl, he ? "לטיול שלך" : "Open your trip");
  return { to, subject, html, text: [greet(name, lang), intro, ...items.map((x) => `- ${x}`), outro, appUrl].join("\n\n") };
}
