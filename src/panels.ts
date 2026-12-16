// Hotels per stop, total trip cost, and tracking & alerts panels.
import { getLang, shortDate, t, usd } from "./i18n";
import { HOTEL_SITES, bestPrice, hotelSearchLinks, nights, verdict, type Hotel, type Stop } from "./hotels";
import { DEFAULT_EXTRAS, previousUsd, tripCost, type Extras, type PreviousTrip } from "./costs";
import { advice, DEFAULT_THRESHOLDS, DEFAULT_TIMES, type Alert, type Snapshot, type Thresholds } from "./alerts";
import { getRates } from "./currency";
import { placeName } from "./trip";
import { codeList } from "./simple";
import { paxOf, totalPax, type MultiTrip, type Plan } from "./groups";
import type { SimpleTrip } from "./simple";

export interface TripExtras {
  hotels: Record<string, Hotel[]>; // per stop key
  rooms: Record<string, number>; // room count override per stop key
  minScore: number;
  extras: Extras;
  previous: PreviousTrip | null;
  track: boolean;
  snapshot: Snapshot | null;
  alerts: { time: string; alert: Alert }[];
}
export const defaultTripExtras = (): TripExtras => ({
  hotels: {}, rooms: {}, minScore: 8, extras: { ...DEFAULT_EXTRAS }, previous: null, track: true, snapshot: null, alerts: [],
});

export interface Tracking {
  enabled: boolean;
  times: string[];
  thresholds: Thresholds;
  lastRun: number | null;
}
export const defaultTracking = (): Tracking => ({ enabled: false, times: [...DEFAULT_TIMES], thresholds: { ...DEFAULT_THRESHOLDS }, lastRun: null });

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const place = (c: string) => placeName(c, getLang());
const cityName = (s: { he: string; en: string }) => (getLang() === "he" ? s.he : s.en);

/** Where the trip sleeps: each group's first city, the meeting city, and the destination. */
export function stopsFor(kind: "simple" | "group", simple: SimpleTrip, multi: MultiTrip, best: Plan | null, x: TripExtras): (Stop & { title: string })[] {
  const rooms = (key: string, people: number) => x.rooms[key] ?? Math.max(1, Math.ceil(people / 3));
  if (kind === "simple") {
    const dest = codeList(simple.to)[0];
    if (!dest || simple.oneWay) return [];
    const key = `dest-${dest}`;
    return [{ key, code: dest, checkin: simple.departFrom, checkout: simple.returnFrom, adults: simple.pax, childAges: [], rooms: rooms(key, simple.pax), title: place(dest) }];
  }
  const out: (Stop & { title: string })[] = [];
  for (const g of multi.groups) {
    const via = codeList(g.via)[0];
    if (!via || !g.viaDate) continue;
    const hubLeg = best?.legs.find((l) => l.kind === "toHub" && l.groups.includes(g.name))?.offer;
    const key = `via-${g.id}-${via}`;
    out.push({ key, code: via, checkin: g.viaDate, checkout: hubLeg?.depDate ?? multi.meetFrom, adults: g.adults, childAges: g.childAges, rooms: rooms(key, paxOf(g)), title: `${place(via)} · ${g.name}` });
  }
  const allAdults = multi.groups.reduce((s, g) => s + g.adults, 0);
  const allKids = multi.groups.flatMap((g) => g.childAges);
  if (best) {
    const arrive = best.legs.filter((l) => l.kind === "toHub" && l.offer).map((l) => l.offer!.depDate).sort()[0];
    const leave = best.legs.find((l) => l.kind === "toDest")?.offer?.depDate;
    if (arrive && leave && leave > arrive) {
      const key = `hub-${best.hub.airports[0]}`;
      out.push({ key, code: best.hub.airports[0], checkin: arrive, checkout: leave, adults: allAdults, childAges: allKids, rooms: rooms(key, totalPax(multi)), title: cityName(best.hub) });
    }
  }
  const dest = codeList(multi.dest)[0];
  if (dest) {
    const key = `dest-${dest}`;
    const arrive = best?.legs.find((l) => l.kind === "toDest")?.offer?.depDate ?? multi.destBy.slice(0, 10);
    const leave = best?.legs.find((l) => l.kind === "home")?.offer?.depDate ?? multi.returnFrom;
    out.push({ key, code: dest, checkin: arrive, checkout: leave, adults: allAdults, childAges: allKids, rooms: rooms(key, totalPax(multi)), title: place(dest) });
  }
  return out;
}

const VERDICT_ICON = { verified: "✓", single: "⚠", ghost: "👻", unavailable: "✗" } as const;

export function hotelsPanel(stops: (Stop & { title: string })[], x: TripExtras): string {
  if (!stops.length) return "";
  const lang = getLang();
  const body = stops.map((s) => {
    const links = hotelSearchLinks(s, x.minScore, lang);
    const list = x.hotels[s.key] ?? [];
    const people = s.adults + s.childAges.length;
    const hotels = list.map((h) => {
      const v = verdict(h);
      const best = bestPrice(h);
      return `<div class="hotel ${v}">
        <div class="row-head"><label class="hotel-name"><input type="radio" name="pick-${s.key}" data-pick="${s.key}:${h.id}" ${h.chosen ? "checked" : ""}> <b>${esc(h.name)}</b>${h.score ? ` <small class="muted">${h.score}</small>` : ""}</label>
          <span class="verdict v-${v}">${VERDICT_ICON[v]} ${t(("hv_" + v) as "hv_verified")}</span></div>
        <table class="mini"><tr><th>${t("hSite")}</th><th>${t("hBreakfast")}</th><th>${t("hRoomOnly")}</th><th></th></tr>
        ${h.prices.map((p, i) => `<tr><td>${p.site}${p.site === "Trip.com" ? " ⚠" : ""}</td><td class="num">${p.breakfastUsd != null ? usd(p.breakfastUsd) : "—"}</td>
          <td class="num">${p.roomOnlyUsd != null ? usd(p.roomOnlyUsd) : "—"}</td><td>${p.available ? "" : t("hNotAvail")} <button class="link tiny" data-rm-price="${s.key}:${h.id}:${i}">✕</button></td></tr>`).join("")}</table>
        ${best != null ? `<p class="muted small">${t("hBest", { p: usd(best), n: nights(s) })}</p>` : ""}
        ${addPriceForm(`${s.key}:${h.id}`)}
        <button class="link tiny danger" data-rm-hotel="${s.key}:${h.id}">${t("hRemove")}</button></div>`;
    }).join("");
    return `<div class="stop">
      <h3 class="sub-h">${esc(s.title)} · ${shortDate(s.checkin)}–${shortDate(s.checkout)} (${nights(s)} ${t("nights")})</h3>
      <p class="muted small">${t("hPeople", { n: people, kids: s.childAges.length ? ` (${t("hKids")} ${s.childAges.join(", ")})` : "" })} ·
        <label>${t("hRooms")} <input type="number" class="tiny-in" min="1" max="9" data-rooms="${s.key}" value="${s.rooms}"></label></p>
      <div class="form-actions wrap">${Object.entries(links).map(([n, u], i) => `<button class="${i === 0 ? "book" : "link"}" data-url="${esc(u)}">${n}</button>`).join("")}</div>
      ${hotels}
      <div class="add-hotel"><input type="text" placeholder="${t("hNameHint")}" data-new-hotel="${s.key}"><input type="number" step="0.1" min="0" max="10" placeholder="${t("hScore")}" class="tiny-in" data-new-score="${s.key}">
        <button class="link" data-add-hotel="${s.key}">+ ${t("hAdd")}</button></div>
    </div>`;
  }).join("");
  return `<section class="card"><h2>${t("hotelsTitle")}</h2>
    <p class="muted small">${t("hotelsExplain")}</p>
    <p class="small"><label>${t("hMinScore")} <input type="number" step="0.5" min="0" max="10" class="tiny-in" id="min-score" value="${x.minScore}"></label></p>
    ${body}</section>`;
}

function addPriceForm(id: string): string {
  const cur = ["USD", "EUR", "ILS"].map((c) => `<option>${c}</option>`).join("");
  return `<div class="add-price">
    <select data-ap-site="${id}">${HOTEL_SITES.map((s) => `<option>${s}</option>`).join("")}</select>
    <input type="number" min="0" placeholder="${t("hBreakfast")}" data-ap-b="${id}" class="tiny-in w">
    <input type="number" min="0" placeholder="${t("hRoomOnly")}" data-ap-r="${id}" class="tiny-in w">
    <select data-ap-cur="${id}">${cur}</select>
    <label class="small"><input type="checkbox" data-ap-av="${id}" checked> ${t("hAvailable")}</label>
    <button class="link" data-ap="${id}">${t("hAddPrice")}</button></div>`;
}

/** Converts an amount the user typed in USD/EUR/ILS to USD with today's rate. */
export function toUsdToday(amount: number, cur: string): number | null {
  if (cur === "USD") return amount;
  const r = getRates();
  if (!r) return null;
  const perUsd = cur === "EUR" ? r.EUR : cur === "ILS" ? r.ILS : null;
  return perUsd ? amount / perUsd : null;
}

export function costPanel(flights: number | null, stops: (Stop & { title: string })[], x: TripExtras, people: number): string {
  const chosen = stops.map((s) => (x.hotels[s.key] ?? []).find((h) => h.chosen)).filter((h): h is Hotel => !!h);
  const hotels = chosen.reduce((s, h) => s + (bestPrice(h) ?? 0), 0);
  const hotelNights = stops.reduce((s, st) => s + nights(st), 0);
  const c = tripCost(flights ?? 0, hotels, people, hotelNights, x.extras);
  const e = x.extras;
  const num = (k: keyof Extras, label: string) => `<label class="field"><span>${label}</span><input type="number" min="0" data-extra="${k}" value="${e[k] || ""}"></label>`;
  const p = x.previous;
  const prev = p ? previousUsd(p) : null;
  const diff = (a: number, b: number) => {
    const d = a - b;
    return d === 0 ? "" : `<span class="hchg ${d < 0 ? "down" : "up"}">${d < 0 ? "▼" : "▲"} ${usd(Math.abs(d))}</span>`;
  };
  const row = (label: string, v: number, pv?: number) => `<tr><td>${label}</td><td class="num">${usd(v)}</td>${prev ? `<td class="num">${pv != null ? usd(pv) : ""}</td><td class="num">${pv != null ? diff(v, pv) : ""}</td>` : ""}</tr>`;
  const extrasNow = c.bags + c.cityTax + c.tickets + c.other;
  return `<section class="card"><h2>${t("costTitle")}</h2>
    <div class="table-wrap"><table>
      <tr><th></th><th>${t("costNow")}</th>${prev ? `<th>${esc(p!.label || t("prevTrip"))}</th><th></th>` : ""}</tr>
      ${row(t("costFlights") + (flights == null ? ` <small class="muted">(${t("never")})</small>` : ""), c.flights, prev?.flights)}
      ${row(`${t("costHotels")} <small class="muted">(${chosen.length}/${stops.length})</small>`, c.hotels, prev?.hotels)}
      ${row(t("costExtras"), extrasNow, prev?.extras)}
      <tr class="total"><td>${t("total")}</td><td class="num"><b>${usd(c.total)}</b></td>${prev ? `<td class="num"><b>${usd(prev.total)}</b></td><td class="num">${diff(c.total, prev.total)}</td>` : ""}</tr>
    </table></div>
    <h3 class="sub-h">${t("costExtras")}</h3>
    <div class="form">
      ${num("bagUsd", t("xBag"))}${num("bagFlights", t("xBagFlights"))}
      ${num("cityTaxUsd", t("xCityTax"))}${num("ticketsUsd", t("xTickets"))}
      ${num("otherUsd", t("xOther"))}
    </div>
    <p class="muted small">${t("xBreakdown", { bags: usd(c.bags), tax: usd(c.cityTax), n: hotelNights })}</p>
    <details><summary><span>${t("prevTrip")}</span><span class="muted small">${prev ? usd(prev.total) : ""}</span></summary>
      <div class="form">
        <label class="field"><span>${t("pLabel")}</span><input type="text" data-prev="label" value="${esc(p?.label ?? "")}"></label>
        <label class="field"><span>${t("pDate")}</span><input type="date" data-prev="date" value="${p?.date ?? ""}"></label>
        <label class="field"><span>${t("currency")}</span><select data-prev="currency">${["USD", "EUR", "ILS", "GBP", "RON"].map((cc) => `<option ${p?.currency === cc ? "selected" : ""}>${cc}</option>`).join("")}</select></label>
        <label class="field"><span>${t("costFlights")}</span><input type="number" min="0" data-prev="flights" value="${p?.flights ?? ""}"></label>
        <label class="field"><span>${t("costHotels")}</span><input type="number" min="0" data-prev="hotels" value="${p?.hotels ?? ""}"></label>
        <label class="field"><span>${t("costExtras")}</span><input type="number" min="0" data-prev="extras" value="${p?.extras ?? ""}"></label>
      </div>
      ${p && p.usdRate != null && p.currency !== "USD" ? `<p class="muted small">${t("pRate", { cur: p.currency, rate: p.usdRate.toFixed(4), date: p.date })}</p>` : ""}
      <button class="link" id="prev-save">${t("save")}</button>
    </details></section>`;
}

export function trackingPanel(tr: Tracking, x: TripExtras, first: string, current: number | null, record: number | null, native: boolean): string {
  const a = advice(first, current, record);
  const th = tr.thresholds;
  const n = (k: keyof Thresholds, label: string) => `<label class="field"><span>${label}</span><input type="number" min="0" data-th="${k}" value="${th[k]}"></label>`;
  const statusText = { good: t("advGood"), wait: t("advWait"), late: t("advLate"), unknown: t("advUnknown") }[a.status];
  return `<section class="card"><h2>${t("trackTitle")}</h2>
    <div class="advice ${a.status}"><b>${statusText}</b>
      ${a.target != null ? `<span>${t("advTarget")}: ${usd(a.target)}</span>` : ""}${a.bookBy ? `<span>${t("advBookBy")}: ${a.bookBy.split("-").reverse().join(".")}</span>` : ""}</div>
    <details><summary><span>${t("whyTimes")}</span></summary><p class="small">${t("scheduleExplain")}</p></details>
    ${native ? `
    <label class="field check wide"><input type="checkbox" id="bg-on" ${tr.enabled ? "checked" : ""}> ${t("bgEnable")}</label>
    <label class="field check wide"><input type="checkbox" id="bg-track" ${x.track ? "checked" : ""}> ${t("bgTrackThis")}</label>
    <div class="form"><label class="field wide"><span>${t("bgTimes")}</span><input type="text" id="bg-times" value="${tr.times.join(", ")}"></label></div>
    <p class="muted small">${t("bgNote")} ${tr.lastRun ? `${t("bgLast")}: ${new Date(tr.lastRun).toLocaleString(getLang() === "he" ? "he-IL" : "en-GB", { dateStyle: "short", timeStyle: "short" })}` : ""}</p>
    <h3 class="sub-h">${t("thTitle")}</h3>
    <div class="form">${n("legPct", t("thLegPct"))}${n("legUsd", t("thLegUsd"))}${n("altUsd", t("thAltUsd"))}${n("hotelPct", t("thHotelPct"))}${n("salePct", t("thSalePct"))}
      <label class="field check wide"><input type="checkbox" data-th-b="newRoute" ${th.newRoute ? "checked" : ""}> ${t("thNewRoute")}</label></div>
    <div class="form-actions wrap"><button class="primary" id="bg-save">${t("save")}</button><button class="link" id="bg-now">${t("bgNow")}</button></div>` : `<p class="muted">${t("webOnly")}</p>`}
    ${x.alerts.length ? `<h3 class="sub-h">${t("recentAlerts")}</h3><ul class="log">${x.alerts.slice(-8).reverse().map((al) =>
      `<li>${new Date(al.time).toLocaleString(getLang() === "he" ? "he-IL" : "en-GB", { dateStyle: "short", timeStyle: "short" })} · ${esc(al.alert.text[getLang()])}</li>`).join("")}</ul>` : ""}
  </section>`;
}
