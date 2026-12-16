// One price check of one trip. Used by the search button and by the background runner.
import type { Http } from "./http";
import type { Offer } from "./types";
import { createSearcher, type Rules, type SearchEvents, type Sources } from "./search";
import { bestCombos, codeList, simpleLegs, type SimpleSaved, type SimpleTrip } from "./simple";
import { hubsFor, planMulti, type MultiTrip, type Plan, type Rejection } from "./groups";
import { snapshotOf, type Snapshot } from "./alerts";
import { placeName } from "./trip";

export interface CheckInput {
  kind: "simple" | "group";
  simple: SimpleTrip;
  multi: MultiTrip;
  rules: Rules;
  lastPrices: Record<string, number>;
}

export interface CheckResult {
  time: string;
  best: number | null;
  byCity: Record<string, number>;
  legs: Record<string, number>;
  simpleSaved?: SimpleSaved;
  multiSaved?: { time: string; plans: Plan[]; rejected: Rejection[] };
  observed: Record<string, number>;
  snapshot: Snapshot;
  dropped: string[];
}

const arrowOf = (lang: "he" | "en") => (lang === "he" ? " ← " : " → ");
const places = (list: string, lang: "he" | "en") => [...new Set(codeList(list).map((c) => placeName(c, lang)))].join("/");

export async function checkTrip(
  http: Http, t: CheckInput, lang: "he" | "en", sources: Sources, ev: SearchEvents & { progress?(msg: string): void; step?(done: number, total: number, label: string): void },
): Promise<CheckResult> {
  const searcher = createSearcher(http, lang, sources, ev, { rules: t.rules, previous: t.lastPrices });
  const time = new Date().toISOString();
  const byCity: Record<string, number> = {};
  const legs: Record<string, number> = {};
  const snapLegs: Record<string, Offer | null> = {};
  const all: Offer[] = [];
  let best: number | null = null;
  let simpleSaved: SimpleSaved | undefined;
  let multiSaved: CheckResult["multiSaved"];
  let dest: string[];
  if (t.kind === "simple") {
    const L = simpleLegs(t.simple);
    const total = L.back ? 2 : 1;
    let n = 0;
    const tick = <T,>(p: Promise<T>, label: string) => p.finally(() => ev.step?.(++n, total, label));
    ev.step?.(0, total, "");
    const [outbound, inbound] = await Promise.all([
      tick(searcher.legs(L.out.from, L.out.to, L.out.dates, L.out.pax), "out"),
      L.back ? tick(searcher.legs(L.back.from, L.back.to, L.back.dates, L.back.pax), "back") : Promise.resolve([] as Offer[]),
    ]);
    simpleSaved = { time, outbound, inbound };
    all.push(...outbound, ...inbound);
    const combos = bestCombos(outbound, inbound, t.simple.oneWay);
    best = combos[0] ? Math.round(combos[0].total) : null;
    const outKey = `${places(t.simple.from, lang)}${arrowOf(lang)}${places(t.simple.to, lang)}`;
    const backKey = `${places(t.simple.to, lang)}${arrowOf(lang)}${places(t.simple.from, lang)}`;
    const minBy = (l: Offer[]) => l.reduce<Offer | null>((m, o) => (!m || o.totalUsd < m.totalUsd ? o : m), null);
    snapLegs[outKey] = minBy(outbound);
    if (L.back) snapLegs[backKey] = minBy(inbound);
    for (const [k, o] of Object.entries(snapLegs)) if (o) legs[k] = Math.round(o.totalUsd);
    dest = codeList(t.simple.to);
  } else {
    ev.step?.(0, hubsFor(t.multi).length, "");
    const res = await planMulti(t.multi, searcher.legs, (h) => ev.progress?.(h.en), (h, done, total) => ev.step?.(done, total, h.en));
    multiSaved = { time, ...res };
    const complete = res.plans.filter((p) => p.complete);
    for (const p of complete) byCity[lang === "he" ? p.hub.he : p.hub.en] = Math.round(p.total);
    best = complete[0] ? Math.round(complete[0].total) : null;
    for (const p of complete) for (const l of p.legs) if (l.offer) all.push(l.offer);
    if (complete[0])
      for (const l of complete[0].legs) {
        const k = `${lang === "he" ? complete[0].hub.he : complete[0].hub.en}: ${l.from.map((c) => placeName(c, lang))[0]}${arrowOf(lang)}${l.to.map((c) => placeName(c, lang))[0]}`;
        snapLegs[k] = l.offer;
        if (l.offer) legs[k] = Math.round(l.offer.totalUsd);
      }
    dest = codeList(t.multi.dest);
  }
  return {
    time, best, byCity, legs, simpleSaved, multiSaved,
    observed: searcher.observed(),
    snapshot: snapshotOf(snapLegs, byCity, dest, all),
    dropped: searcher.dropped(),
  };
}
