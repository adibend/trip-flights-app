// Price-drop alerts and the check schedule. Pure functions, shared by the app and the background runner.
import type { Offer } from "./types";

export interface Thresholds {
  legPct: number; // any leg drops by this % ...
  legUsd: number; // ... or by this many dollars
  altUsd: number; // an alternative's total drops by this many dollars
  hotelPct: number; // a hotel price you track drops by this %
  salePct: number; // a low-cost airline fare drops this much at once: likely a sale
  newRoute: boolean; // tell me about a new airline/flight into the destination
}
export const DEFAULT_THRESHOLDS: Thresholds = { legPct: 7, legUsd: 30, altUsd: 50, hotelPct: 10, salePct: 15, newRoute: true };
export const DEFAULT_TIMES = ["06:47", "13:47", "19:47", "23:47"];

/**
 * The default check hours with a minute of this install's own (5–55), so phones that share one
 * internet connection (a family at home) don't all ask the airlines at the same moment.
 */
export function spreadTimes(rand = Math.random): string[] {
  const m = String(5 + Math.floor(rand() * 51)).padStart(2, "0");
  return DEFAULT_TIMES.map((tm) => `${tm.slice(0, 2)}:${m}`);
}

/** What one check found, reduced to what alerts compare. */
export interface Snapshot {
  legs: Record<string, { usd: number; source: string; airline: string }>; // cheapest per leg
  alts: Record<string, number>; // total per alternative
  destFlights: string[]; // "airline|flight time" seen flying into the destination
}

export interface Alert {
  kind: "leg" | "alt" | "sale" | "newRoute";
  text: { en: string; he: string };
  drop?: number;
}

const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

export function compareSnapshots(prev: Snapshot | null, cur: Snapshot, th: Thresholds): Alert[] {
  if (!prev) return [];
  const out: Alert[] = [];
  for (const [k, c] of Object.entries(cur.legs)) {
    const p = prev.legs[k];
    if (!p) continue;
    const drop = p.usd - c.usd;
    const pct = (drop / p.usd) * 100;
    if (drop > 0 && /wizz|ryanair/i.test(c.airline) && pct >= th.salePct)
      out.push({ kind: "sale", drop, text: { en: `Possible ${c.airline} sale: ${k} ${usd(p.usd)} → ${usd(c.usd)}`, he: `ייתכן מבצע של ${c.airline}: ${k} ${usd(p.usd)} ← ${usd(c.usd)}` } });
    else if (drop > 0 && (pct >= th.legPct || drop >= th.legUsd))
      out.push({ kind: "leg", drop, text: { en: `${k}: ${usd(p.usd)} → ${usd(c.usd)} (−${Math.round(pct)}%)`, he: `${k}: ${usd(p.usd)} ← ${usd(c.usd)} (−${Math.round(pct)}%)` } });
  }
  for (const [k, c] of Object.entries(cur.alts)) {
    const p = prev.alts[k];
    if (p != null && p - c >= th.altUsd)
      out.push({ kind: "alt", drop: p - c, text: { en: `${k} total: ${usd(p)} → ${usd(c)}`, he: `${k} סה"כ: ${usd(p)} ← ${usd(c)}` } });
  }
  if (th.newRoute) {
    const seen = new Set(prev.destFlights);
    for (const f of cur.destFlights)
      if (!seen.has(f) && prev.destFlights.length)
        out.push({ kind: "newRoute", text: { en: `New flight into the destination: ${f.replace("|", " ")}`, he: `טיסה חדשה ליעד: ${f.replace("|", " ")}` } });
  }
  return out.sort((a, b) => (b.drop ?? 0) - (a.drop ?? 0));
}

export function snapshotOf(legs: Record<string, Offer | null | undefined>, alts: Record<string, number>, destCode: string[], all: Offer[]): Snapshot {
  const out: Snapshot = { legs: {}, alts, destFlights: [] };
  for (const [k, o] of Object.entries(legs)) if (o) out.legs[k] = { usd: o.totalUsd, source: o.source, airline: o.airlines[0] ?? "" };
  out.destFlights = [...new Set(all.filter((o) => destCode.includes(o.to)).map((o) => `${o.airlines[0] ?? "?"}|${o.depTime ?? ""}`))].sort();
  return out;
}

/** The most recent scheduled time (today or yesterday) at or before `now`, as a timestamp. */
export function lastSlot(times: string[], now: Date): number | null {
  const stamps: number[] = [];
  for (const back of [0, 1])
    for (const tm of times) {
      const [h, m] = tm.split(":").map(Number);
      if (Number.isNaN(h) || Number.isNaN(m)) continue;
      const d = new Date(now);
      d.setDate(d.getDate() - back);
      d.setHours(h, m, 0, 0);
      if (d.getTime() <= now.getTime()) stamps.push(d.getTime());
    }
  return stamps.length ? Math.max(...stamps) : null;
}

/** A check is due when a scheduled time has passed since the last run. */
export function isDue(times: string[], lastRun: number | null, now: Date): boolean {
  const slot = lastSlot(times, now);
  return slot != null && (lastRun == null || lastRun < slot);
}

export interface Advice {
  target: number | null;
  bookBy: string | null;
  status: "good" | "wait" | "late" | "unknown";
}

/**
 * Rule of thumb: low-cost peak-season fares mostly rise as departure nears, so aim at the lowest
 * price seen and book by ~60 days before a July/August trip (~45 days otherwise).
 */
export function advice(first: string, current: number | null, record: number | null, today = new Date()): Advice {
  if (!first) return { target: null, bookBy: null, status: "unknown" };
  const month = Number(first.slice(5, 7));
  const lead = month === 7 || month === 8 || month === 12 ? 60 : 45;
  const bookBy = new Date(Date.parse(first + "T00:00:00Z") - lead * 86_400_000).toISOString().slice(0, 10);
  const target = record != null ? Math.round(record) : current != null ? Math.round(current * 0.95) : null;
  const todayIso = today.toISOString().slice(0, 10);
  const status = todayIso > bookBy ? "late" : current != null && target != null && current <= target * 1.03 ? "good" : current == null ? "unknown" : "wait";
  return { target, bookBy, status };
}
