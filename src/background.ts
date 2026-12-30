// Background price checks (Capacitor Background Runner). Bundled on its own as runners/background.js.
// The app sends its trips with the "sync" event; Android runs "checkPrices" every 15+ minutes, which
// checks the tracked trips when one of the scheduled times has passed, always posts a notification,
// and keeps the results until the app collects them with "pull".
import type { Http } from "./http";
import { checkTrip, type CheckInput, type CheckResult } from "./check";
import { compareSnapshots, isDue, type Alert, type Snapshot, type Thresholds } from "./alerts";
import type { Sources } from "./search";

declare const CapacitorKV: { set(k: string, v: string): void; get(k: string): { value: string } | null; remove(k: string): void };
declare const CapacitorNotifications: { schedule(n: { id: number; title: string; body: string; scheduleAt?: Date }[]): void };
declare function addEventListener(name: string, fn: (resolve: (v?: unknown) => void, reject: (e: unknown) => void, args: any) => void): void;

export interface BgTrip extends CheckInput {
  id: string;
  name: string;
  snapshot: Snapshot | null;
}
export interface BgState {
  enabled: boolean;
  times: string[];
  thresholds: Thresholds;
  lang: "he" | "en";
  sources: Sources;
  trips: BgTrip[];
}
export interface BgResult extends CheckResult {
  tripId: string;
  alerts: Alert[];
}

const runnerHttp: Http = {
  async getText(url, headers = {}) {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", ...headers } });
    return { status: r.status, text: await r.text() };
  },
  async postJson(url, body, headers = {}) {
    const r = await fetch(url, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Accept: "application/json", ...headers } });
    const text = await r.text();
    try {
      return { status: r.status, json: JSON.parse(text) };
    } catch {
      return { status: r.status, json: null };
    }
  },
  async getJson(url) {
    return (await fetch(url)).json();
  },
  async cookie() {
    return undefined;
  },
};

const kvGet = <T,>(k: string, d: T): T => {
  try {
    const v = CapacitorKV.get(k)?.value;
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const kvSet = (k: string, v: unknown) => CapacitorKV.set(k, JSON.stringify(v));
const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

export async function runChecks(force: boolean): Promise<{ ran: boolean; results: number }> {
  const st = kvGet<BgState | null>("state", null);
  if (!st || (!st.enabled && !force) || !st.trips.length) return { ran: false, results: 0 };
  const now = new Date();
  const lastRun = kvGet<number | null>("lastRun", null);
  if (!force && !isDue(st.times, lastRun, now)) return { ran: false, results: 0 };
  kvSet("lastRun", now.getTime());
  const results = kvGet<BgResult[]>("results", []);
  const lines: string[] = [];
  let drops = 0;
  for (const tr of st.trips.slice(0, 3)) {
    try {
      // The background runner has little time: no pause-and-retry here (the next check covers it).
      const r = await checkTrip(runnerHttp, tr, st.lang, st.sources, { blocked() {}, failed() {} }, { retry: false });
      const alerts = compareSnapshots(tr.snapshot, r.snapshot, st.thresholds);
      drops += alerts.length;
      tr.snapshot = r.snapshot;
      tr.lastPrices = { ...tr.lastPrices, ...r.observed };
      results.push({ ...r, tripId: tr.id, alerts });
      const head = `${tr.name}: ${r.best != null ? usd(r.best) : st.lang === "he" ? "לא נמצא מסלול" : "no full itinerary"}`;
      lines.push(alerts.length ? `${head} — ${alerts[0].text[st.lang]}` : head);
    } catch (e) {
      lines.push(`${tr.name}: ${(e as Error).message.slice(0, 60)}`);
    }
  }
  kvSet("state", st);
  kvSet("results", results.slice(-30));
  const hhmm = now.toTimeString().slice(0, 5);
  const title = drops
    ? (st.lang === "he" ? `ירידת מחיר (${drops})` : `Price drop (${drops})`)
    : (st.lang === "he" ? `בדיקת מחירים ${hhmm} - אין שינוי משמעותי` : `Price check ${hhmm} - no significant change`);
  CapacitorNotifications.schedule([{ id: 7100 + (now.getMinutes() % 50), title, body: lines.join("\n") }]);
  return { ran: true, results: st.trips.length };
}

if (typeof addEventListener === "function") {
  addEventListener("sync", (resolve, reject, args) => {
    try {
      const incoming = JSON.parse(args?.state ?? "null") as BgState | null;
      if (incoming) {
        // keep the snapshots and verified prices the runner learned since the last sync
        const old = kvGet<BgState | null>("state", null);
        for (const t of incoming.trips) {
          const o = old?.trips.find((x) => x.id === t.id);
          if (o) {
            t.snapshot = t.snapshot ?? o.snapshot;
            t.lastPrices = { ...o.lastPrices, ...t.lastPrices };
          }
        }
        kvSet("state", incoming);
      }
      resolve();
    } catch (e) {
      reject(e);
    }
  });
  addEventListener("checkPrices", (resolve, reject, args) => {
    runChecks(!!args?.force).then((r) => resolve(r), reject);
  });
  addEventListener("pull", (resolve) => {
    const results = kvGet<BgResult[]>("results", []);
    kvSet("results", []);
    resolve({ results, lastRun: kvGet<number | null>("lastRun", null) });
  });
}
