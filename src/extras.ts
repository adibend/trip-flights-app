import { Share } from "@capacitor/share";
import { isNative } from "./http";
import { money } from "./currency";

// ---------------------------------------------------------------- price history
export interface HistoryPoint {
  time: string;
  best: number | null;
  byCity: Record<string, number>; // total per alternative (meeting city)
  legs?: Record<string, number>; // cheapest per leg, keyed by a readable leg name
}

/** Tiny trend line for a list of values (nulls are gaps). */
export function sparkline(values: (number | null | undefined)[], w = 90, h = 24): string {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"></svg>`;
  const vs = pts.map((p) => p[1]);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const n = values.length - 1 || 1;
  const x = (i: number) => 2 + (i / n) * (w - 4);
  const y = (v: number) => h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6);
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}"/><circle cx="${x(last[0])}" cy="${y(last[1])}" r="2.5"/></svg>`;
}

/** Change of the last value vs the one before it, for "▼ $12" labels. */
export function lastChange(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => x != null);
  return v.length >= 2 ? v[v.length - 1] - v[v.length - 2] : null;
}

/** Line chart of the cheapest total per search, with the record-low reference line. */
export function historyChart(points: HistoryPoint[], record: number, label: (iso: string) => string): string {
  const pts = points.filter((p) => p.best != null) as (HistoryPoint & { best: number })[];
  if (!pts.length) return "";
  const W = 340, H = 140, padX = 34, padY = 14;
  const vals = [...pts.map((p) => p.best), record];
  const lo = Math.min(...vals) * 0.97, hi = Math.max(...vals) * 1.03;
  const x = (i: number) => (pts.length === 1 ? W / 2 : padX + (i / (pts.length - 1)) * (W - padX - 8));
  const y = (v: number) => padY + (1 - (v - lo) / (hi - lo || 1)) * (H - padY * 2 - 10);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.best).toFixed(1)}`).join(" ");
  const yTicks = [lo, (lo + hi) / 2, hi];
  return `<svg viewBox="0 0 ${W} ${H}" class="hist" role="img" direction="ltr">
    ${yTicks.map((v) => `<line x1="${padX}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padX - 4}" y="${y(v) + 3}" text-anchor="end" class="tick">${money(v)}</text>`).join("")}
    <line x1="${padX}" x2="${W - 8}" y1="${y(record)}" y2="${y(record)}" class="ref"/>
    <path d="${line}" class="ln"/>
    ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.best)}" r="4" class="pt" data-tip="${label(p.time)}: ${money(p.best)}"/>`).join("")}
    <text x="${padX}" y="${H - 2}" class="tick">${label(pts[0].time)}</text>
    ${pts.length > 1 ? `<text x="${W - 8}" y="${H - 2}" text-anchor="end" class="tick">${label(pts[pts.length - 1].time)}</text>` : ""}
  </svg>`;
}

// ---------------------------------------------------------------- countdown
export function daysUntil(iso: string, now = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.parse(iso + "T00:00:00Z") - today) / 86_400_000);
}

// ---------------------------------------------------------------- share
export async function shareText(title: string, text: string): Promise<"shared" | "copied" | "failed"> {
  try {
    if (isNative()) {
      await Share.share({ title, text, dialogTitle: title });
      return "shared";
    }
    if (navigator.share) {
      await navigator.share({ title, text });
      return "shared";
    }
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}
