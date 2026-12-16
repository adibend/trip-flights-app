import "./style.css";
import { Browser } from "@capacitor/browser";
import { getLang, setLang, shortDate, t, tLeg, usd, type Lang } from "./i18n";
import {
  BUILTIN_STOPOVERS, DEFAULT_SETTINGS, codes, enabledStopovers, legsFor, placeName, recordedFor, stopoverId, validate, type TripSettings,
} from "./trip";
import { AIRPORTS, airport, airportLabel, cityEntries, parsePlaces } from "./airports";
import { bestCombos, cheapestByDate, codeList, defaultSimple, simpleLegs, threeChoices, topOffers, validateSimple, type Choice, type Combo, type SimpleSaved, type SimpleTrip } from "./simple";
import { CURRENCIES, fetchRates, getCurrency, getRates, setCurrency, setRates, type Currency } from "./currency";
import { BUILD, checkForUpdate, type UpdateInfo } from "./update";
import { LEG_ORDER, type Itinerary, type LegId, type Offer } from "./types";
import { buildItineraries } from "./plan";
import { compareUrls, googleFlightsUrl, wizzUrl } from "./links";
import { isNative, nativeHttp } from "./http";
import { DEFAULT_RULES, DEFAULT_SOURCES, createSearcher, type Rules, type Sources } from "./search";
import { daysUntil, historyChart, hotelLinks, lastChange, onReminderTap, setDailyReminder, shareText, sparkline, type HistoryPoint, type HotelQuery } from "./extras";

// ---------------------------------------------------------------- model
interface Saved {
  time: string;
  itineraries: Itinerary[];
}
type Kind = "simple" | "group";
interface Trip {
  id: string;
  kind: Kind;
  name: string;
  simple: SimpleTrip;
  group: TripSettings;
  saved: Saved | null; // group results
  simpleSaved: SimpleSaved | null;
  history: HistoryPoint[];
  lowest: number | null;
  rules: Rules;
  lastPrices: Record<string, number>; // last verified cheapest per source/route/day, for the >5% re-check
}
interface State {
  trips: Trip[];
  activeId: string;
  view: "chart" | "table";
  sources: Sources;
  busy: boolean;
  log: string[];
  settingsOpen: boolean;
  settingsError: string | null;
  draftKind: Kind | null; // kind chosen in the form before saving
  reminder: { on: boolean; time: string };
  toast: string;
  update: UpdateInfo | null;
}

const store = {
  get<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem("tripflights." + k);
      return v ? (JSON.parse(v) as T) : d;
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem("tripflights." + k, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  },
};

const newId = () => Math.random().toString(36).slice(2, 9);

function newTrip(kind: Kind, name = ""): Trip {
  return { id: newId(), kind, name, simple: defaultSimple(), group: { ...DEFAULT_SETTINGS }, saved: null, simpleSaved: null, history: [], lowest: null, rules: { ...DEFAULT_RULES }, lastPrices: {} };
}

/** First run after this update: turn the single trip stored by older versions into the first trip. */
function loadTrips(): Trip[] {
  const trips = store.get<Trip[] | null>("trips", null);
  if (trips?.length)
    return trips.map((x) => ({ ...newTrip(x.kind), ...x, simple: { ...defaultSimple(), ...x.simple }, group: { ...DEFAULT_SETTINGS, ...x.group }, rules: { ...DEFAULT_RULES, ...x.rules } }));
  const old = store.get<Partial<TripSettings> | null>("settings", null);
  const oldSaved = store.get<Saved | null>("lastSearch", null);
  if (old || oldSaved) {
    const g = { ...DEFAULT_SETTINGS, ...old };
    return [{ ...newTrip("group", g.tripName || "London & UNTOLD"), group: g, saved: oldSaved, history: store.get("history", []), lowest: store.get("lowest", 2059) }];
  }
  const first = newTrip("simple", "");
  return [first];
}

const trips = loadTrips();
const state: State = {
  trips,
  activeId: store.get("activeTrip", trips[0].id),
  view: "chart",
  sources: { ...DEFAULT_SOURCES, ...store.get<Partial<Sources>>("sources", {}) },
  busy: false,
  log: [],
  settingsOpen: false,
  settingsError: null,
  draftKind: null,
  reminder: store.get("reminder", { on: false, time: "09:00" }),
  toast: "",
  update: null,
};
if (!state.trips.some((x) => x.id === state.activeId)) state.activeId = state.trips[0].id;
// A brand-new trip with no destination yet opens its setup.
if (trip().kind === "simple" && !codeList(trip().simple.to).length) state.settingsOpen = true;

setLang(store.get<Lang>("lang", "en"));
setCurrency(store.get<Currency>("currency", "USD"));
setRates(store.get("rates", null));

function trip(): Trip {
  return state.trips.find((x) => x.id === state.activeId)!;
}
const G = () => trip().group;
function persist() {
  store.set("trips", state.trips);
  store.set("activeTrip", state.activeId);
}

// ---------------------------------------------------------------- helpers
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cityName = (s: { he: string; en: string }) => (getLang() === "he" ? s.he : s.en);
const LEG_SLOT: Record<LegId, number> = { coupleOut: 1, coupleToStop: 2, familyToStop: 3, stopToClj: 4, return: 5 };
const place = (code: string) => placeName(code, getLang());
const places = (list: string) => [...new Set(codeList(list).map(place))].join(" / ");
const hubCode = () => codes(G().hub)[0] ?? "";
const arrow = () => (getLang() === "he" ? " ← " : " → ");
const legLabel = (id: LegId, city: string) =>
  tLeg(id, { city, home: place(G().home), hub: place(hubCode()), dest: place(G().dest) });
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString(getLang() === "he" ? "he-IL" : "en-GB", { dateStyle: "short", timeStyle: "short" });

async function openUrl(url: string) {
  if (isNative()) await Browser.open({ url });
  else window.open(url, "_blank", "noopener");
}

/** What a place input shows for stored codes: a city entry, an airport entry, or the codes. */
function placeValue(list: string): string {
  const cs = codeList(list);
  if (!cs.length) return "";
  const lang = getLang();
  const city = cityEntries(lang).find((c) => c.codes.length === cs.length && c.codes.every((x) => cs.includes(x)));
  if (city) return city.label;
  if (cs.length === 1 && airport(cs[0])) return airportLabel(airport(cs[0])!, lang);
  return cs.join(", ");
}

function placeDatalist(): string {
  const lang = getLang();
  const opts = [...cityEntries(lang).map((c) => c.label), ...AIRPORTS.map((a) => airportLabel(a, lang))];
  return `<datalist id="dl-places">${opts.map((o) => `<option value="${esc(o)}"></option>`).join("")}</datalist>`;
}

// ---------------------------------------------------------------- render
function render() {
  const app = document.getElementById("app")!;
  const tr = trip();
  app.innerHTML = `
  <header>
    <div>
      <h1>${esc(tr.name || defaultName(tr))}</h1>
      <p class="sub">${esc(subtitle())}</p>
    </div>
    <div class="head-act">${countdown()}<select id="cur" aria-label="${t("currency")}">${CURRENCIES.map((c) => `<option ${c === getCurrency() ? "selected" : ""}>${c}</option>`).join("")}</select><button class="lang" id="lang">${getLang() === "he" ? "EN" : "עב"}</button></div>
  </header>

  <div class="trips">
    <select id="trip-pick" aria-label="${t("trips")}">
      ${state.trips.map((x) => `<option value="${x.id}" ${x.id === tr.id ? "selected" : ""}>${esc(x.name || defaultName(x))}</option>`).join("")}
    </select>
    <button class="link" id="trip-new">+ ${t("newTrip")}</button>
  </div>

  ${state.update ? `<div class="update"><span>${t("updateAvail", { n: state.update.build })}</span><button class="book" data-url="${esc(state.update.apkUrl)}">${t("updateNow")}</button></div>` : ""}
  ${rateLine()}

  ${tr.kind === "simple" ? simpleView() : groupView()}

  ${legHistory()}
  ${tr.history.some((h) => h.best != null) ? `<section class="card"><h2>${t("history")}</h2>
    ${historyChart(tr.history, tr.lowest ?? Math.min(...tr.history.filter((h) => h.best != null).map((h) => h.best!)), (iso) => new Date(iso).toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB", { day: "2-digit", month: "2-digit" }))}
    <p class="muted small"><span class="ref-key"></span> ${t("record")}</p></section>` : ""}

  <section class="card">
    <h2>${t("search")}</h2>
    ${isNative() ? searchPanel() : `<p class="muted">${t("webOnly")}</p>`}
  </section>

  ${hotelsCard()}

  <p class="muted small">${t("note")}</p>
  <p class="muted small">v1.0.${BUILD} · <a href="#" data-url="https://github.com/adibend/trip-flights-app/blob/main/docs/${getLang() === "he" ? "user-guide.he.md" : "user-guide.md"}">${t("guide")}</a></p>
  ${placeDatalist()}
  <div class="tip" id="tip" hidden></div>
  ${state.toast ? `<div class="toast">${esc(state.toast)}</div>` : ""}`;
  bind();
}

/** One row per leg and per alternative: trend, last price and the change since the previous check. */
function legHistory(): string {
  const h = trip().history;
  if (h.length < 1) return "";
  const last = h[h.length - 1];
  const rowsFor = (keys: string[], pick: (p: HistoryPoint, k: string) => number | undefined) =>
    keys.map((k) => {
      const vals = h.map((p) => pick(p, k));
      const ch = lastChange(vals);
      const cur = vals[vals.length - 1];
      return `<div class="hrow"><span class="hname">${esc(k)}</span>${sparkline(vals)}<span class="hval">${cur != null ? usd(cur) : "—"}</span>
        <span class="hchg ${ch == null ? "" : ch < 0 ? "down" : ch > 0 ? "up" : ""}">${ch == null || ch === 0 ? "" : (ch < 0 ? "▼ " : "▲ ") + usd(Math.abs(ch))}</span></div>`;
    }).join("");
  const legKeys = Object.keys(last.legs ?? {});
  const cityKeys = Object.keys(last.byCity ?? {});
  if (!legKeys.length && !cityKeys.length) return "";
  return `<section class="card"><h2>${t("historyByLeg")}</h2>
    ${cityKeys.length ? `<h3 class="sub-h">${t("perAlternative")}</h3>${rowsFor(cityKeys, (p, k) => p.byCity?.[k])}` : ""}
    ${legKeys.length ? `<h3 class="sub-h">${t("perLeg")}</h3>${rowsFor(legKeys, (p, k) => p.legs?.[k])}` : ""}
    <p class="muted small">${t("historyNote", { n: h.length })}</p></section>`;
}

function defaultName(x: Trip): string {
  if (x.kind === "simple") {
    const to = places(x.simple.to);
    return to ? `${places(x.simple.from)}${arrow()}${to}` : t("newTrip");
  }
  return x.group.tripName || t("title");
}

function subtitle(): string {
  const tr = trip();
  if (tr.kind === "simple") {
    const s = tr.simple;
    if (!codeList(s.to).length) return t("setupHint");
    const dates = `${shortDate(s.departFrom)}–${shortDate(s.departTo)}` + (s.oneWay ? ` · ${t("oneWay")}` : ` · ${t("back")} ${shortDate(s.returnFrom)}–${shortDate(s.returnTo)}`);
    return `${dates} · ${travellers(s.pax)}`;
  }
  const S = G();
  return [place(S.home), place(hubCode()), t("stopover"), place(S.dest) + (S.destEventName ? ` (${S.destEventName})` : "")].join(arrow());
}

function settingsCard(): string {
  const tr = trip();
  const kind = state.draftKind ?? tr.kind;
  return `<section class="card">
    <details id="settings" ${state.settingsOpen ? "open" : ""}><summary><span>${t("tripSetup")}</span><span class="muted small">${esc(settingsSummary())}</span></summary>
    <div class="form"><div class="wide"><label class="field"><span>${t("fTripName")}</span><input type="text" id="trip-name" value="${esc(tr.name)}" placeholder="${esc(defaultName(tr))}"></label></div></div>
    <div class="seg kind">
      <button data-kind="simple" class="${kind === "simple" ? "on" : ""}">${t("kindSimple")}</button>
      <button data-kind="group" class="${kind === "group" ? "on" : ""}">${t("kindGroup")}</button>
    </div>
    <p class="muted small">${kind === "simple" ? t("kindSimpleHint") : t("kindGroupHint")}</p>
    ${kind === "simple" ? simpleForm() : groupForm()}
    ${rulesForm()}
    ${state.settingsError ? `<p class="error">${t(state.settingsError as "errMissing")}</p>` : ""}
    <div class="form-actions"><button class="primary" id="save">${t("save")}</button>
      ${kind === "group" ? `<button class="link" id="reset">${t("reset")}</button>` : ""}
      ${state.trips.length > 1 ? `<button class="link danger" id="trip-del">${t("deleteTrip")}</button>` : ""}</div>
    <div class="form-actions wrap"><button class="link" id="trip-export">${t("exportTrip")}</button>
      <label class="link file">${t("importTrip")}<input type="file" id="trip-import" accept=".json,application/json" hidden></label>
      <button class="link" id="trip-sample">${t("loadSample")}</button></div>
    </details></section>`;
}

function settingsSummary(): string {
  const tr = trip();
  if (tr.kind === "simple") return codeList(tr.simple.to).length ? `${places(tr.simple.from)}${arrow()}${places(tr.simple.to)}` : "";
  const S = G();
  return `${shortDate(S.hubOutDate)}.${S.hubOutDate.slice(2, 4)} – ${shortDate(S.returnDate)}.${S.returnDate.slice(2, 4)} · ${travellers(S.hubPax + S.homePax)}`;
}

const placeInput = (key: string, label: string, list: string, cls = "") =>
  `<label class="field ${cls}"><span>${label}</span><input type="text" list="dl-places" data-place="${key}" value="${esc(placeValue(list))}" placeholder="${t("placeHint")}" autocomplete="off" spellcheck="false"></label>`;

function rulesForm(): string {
  const r = trip().rules;
  return `<h3 class="sub-h">${t("rules")}</h3><div class="form">
    <label class="field check wide"><input type="checkbox" id="r-direct" ${r.directOnly ? "checked" : ""}> ${t("directOnly")}</label>
    <label class="field"><span>${t("maxStops")}</span><input type="number" inputmode="numeric" min="0" max="3" id="r-stops" value="${r.maxStops}"></label>
    <span></span>
    <label class="field"><span>${t("earliest")}</span><input type="time" id="r-earliest" value="${r.earliest}"></label>
    <label class="field"><span>${t("latest")}</span><input type="time" id="r-latest" value="${r.latest}"></label>
  </div>`;
}

function simpleForm(): string {
  const s = trip().simple;
  const date = (k: keyof SimpleTrip, label: string) =>
    `<label class="field"><span>${label}</span><input type="date" data-simple="${k}" value="${esc(String(s[k]))}"></label>`;
  return `<div class="form">
    <div class="wide">${placeInput("from", t("fFrom"), s.from)}</div>
    <div class="wide">${placeInput("to", t("fTo"), s.to)}</div>
    ${date("departFrom", t("fDepartFrom"))}
    ${date("departTo", t("fDepartTo"))}
    <label class="field check wide"><input type="checkbox" id="one-way" ${s.oneWay ? "checked" : ""}> ${t("oneWay")}</label>
    <div class="ret ${s.oneWay ? "hidden" : ""}">${date("returnFrom", t("fReturnFrom"))}</div>
    <div class="ret ${s.oneWay ? "hidden" : ""}">${date("returnTo", t("fReturnTo"))}</div>
    <label class="field"><span>${t("fPax")}</span><input type="number" inputmode="numeric" min="1" max="9" data-simple="pax" value="${s.pax}"></label>
  </div>
  <p class="muted small">${t("datesHint")}</p>`;
}

function groupForm(): string {
  const S = G();
  const field = (k: keyof TripSettings, label: string, type = "date", extra = "") =>
    `<label class="field"><span>${label}</span><input type="${type}" data-set="${k}" value="${esc(String(S[k]))}" ${extra}></label>`;
  const num = (k: keyof TripSettings, label: string, min: number, max: number) =>
    `<label class="field"><span>${label}</span><input type="number" inputmode="numeric" min="${min}" max="${max}" data-set="${k}" value="${S[k]}"></label>`;
  const cities = BUILTIN_STOPOVERS.map(
    (c) => `<label class="chip"><input type="checkbox" data-city="${stopoverId(c)}" ${S.stopovers.includes(stopoverId(c)) ? "checked" : ""}> ${esc(cityName(c))}</label>`,
  ).join("");
  return `<div class="form">
    ${placeInput("home", t("fHome"), S.home, "wide")}
    ${placeInput("hub", t("fHub"), S.hub, "wide")}
    ${placeInput("dest", t("fDest"), S.dest, "wide")}
    ${field("hubOutDate", t("fCoupleOut"))}
    ${field("meetFrom", t("fMeetFrom"))}
    ${field("meetTo", t("fMeetTo"))}
    ${field("destBy", t("fCljBy"), "datetime-local")}
    ${field("returnDate", t("fReturn"))}
    ${num("hubPax", t("fCouplePax"), 1, 9)}
    ${num("homePax", t("fFamilyPax"), 0, 9)}
    ${num("meetDaysMin", t("fMeetMin"), 0, 7)}
    ${num("meetDaysMax", t("fMeetMax"), 0, 7)}
    ${field("hubEventName", t("fHubEvent"), "text")}
    ${field("hubEventDate", t("fHubEventDate"))}
    ${field("destEventName", t("fDestEvent"), "text")}
  </div>
  <div class="chips"><span>${t("fCities")}</span>${cities}</div>
  <div class="form">${placeInput("extraStopovers", t("fExtra"), S.extraStopovers, "wide")}</div>`;
}

// ---------------------------------------------------------------- simple trip view
function simpleView(): string {
  const tr = trip();
  const s = tr.simple;
  const res = tr.simpleSaved;
  const combos = res ? bestCombos(res.outbound, res.inbound, s.oneWay) : [];
  const best = combos[0];
  return `
  <section class="kpis">
    <div class="kpi"><span class="label">${s.oneWay ? t("bestOneWay") : t("bestRound")}</span><span class="value">${best ? usd(best.total) : "—"}</span>
      <span class="hint">${best ? comboDates(best) : res ? t("noneSimple") : t("never")}${changeHint()}</span></div>
    <div class="kpi"><span class="label">${t("record")}</span><span class="value">${tr.lowest != null ? usd(tr.lowest) : "—"}</span>
      <span class="hint">${t("lastSearch")}: ${res ? fmtTime(res.time) : t("never")}</span></div>
  </section>
  ${settingsCard()}
  ${res ? optionsCard(threeChoices(res.outbound, res.inbound, s.oneWay)) : ""}
  ${res ? `<section class="card"><h2>${t("byDate")}</h2>${dateBars(res)}</section>` : ""}
  ${combos.length ? `<section class="card"><h2>${s.oneWay ? t("bestFlights") : t("bestCombos")}</h2>
    ${combos.map(comboCard).join("")}</section>` : ""}
  ${res ? `<section class="card"><h2>${t("allOptions")}</h2>${optionsList(t("outbound"), topOffers(res.outbound, 8))}${s.oneWay ? "" : optionsList(t("inbound"), topOffers(res.inbound, 8))}</section>` : ""}
  ${codeList(s.to).length ? `<section class="card"><h2>${t("checkSites")}</h2>${siteLinks()}</section>` : ""}`;
}

function optionsCard(choices: Choice[]): string {
  if (!choices.length) return "";
  const base = choices[0].combo.total;
  const tagText = { cheapest: t("optCheapest"), direct: t("optDirect"), alt: t("optOtherDates") };
  const leg = (o: Offer, label: string) => `<div class="opt-leg"><span>${label}: ${o.from}→${o.to} ${shortDate(o.depDate)} ${weekday(o.depDate)}${o.depTime ? " " + o.depTime : ""} · ${esc(o.airlines.join("/"))} · ${o.stops ? t("stopsN", { n: o.stops }) : t("stops0")}</span>
    <button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button></div>`;
  return `<section class="card"><div class="row-head"><h2>${t("threeOptions")}</h2><button class="link" id="share">${t("share")}</button></div>
    <div class="opts">${choices.map((c, i) => `<div class="opt ${i === 0 ? "best" : ""}">
      <div class="opt-head"><span class="opt-n">${i + 1}</span><span class="opt-tag">${tagText[c.tag]}</span><b>${usd(c.combo.total)}</b></div>
      ${i ? `<p class="muted small">${t("moreThan", { d: usd(c.combo.total - base) })}</p>` : ""}
      ${leg(c.combo.out, t("outbound"))}${c.combo.back ? leg(c.combo.back, t("inbound")) : ""}</div>`).join("")}</div></section>`;
}

function changeHint(): string {
  const ch = lastChange(trip().history.map((p) => p.best));
  return ch ? ` · <span class="hchg ${ch < 0 ? "down" : "up"}">${ch < 0 ? "▼" : "▲"} ${usd(Math.abs(ch))} ${t("sinceLast")}</span>` : "";
}

const comboDates = (c: Combo) => `${shortDate(c.out.depDate)}${c.back ? " – " + shortDate(c.back.depDate) : ""}`;

function comboCard(c: Combo, i: number): string {
  const line = (o: Offer, label: string, slot: number) => `<li><i class="sw s${slot}"></i><div class="leg"><b>${label}</b><span>${offerLine(o)}</span></div>
    <div class="leg-act"><span class="price">${usd(o.totalUsd)}</span><button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button></div></li>`;
  return `<details ${i === 0 ? "open" : ""}><summary><span>${comboDates(c)}</span><b>${usd(c.total)}</b></summary>
    <ul class="legs">${line(c.out, t("outbound"), 1)}${c.back ? line(c.back, t("inbound"), 2) : ""}</ul></details>`;
}

function dateBars(res: SimpleSaved): string {
  const s = trip().simple;
  const outs = cheapestByDate(res.outbound), backs = s.oneWay ? [] : cheapestByDate(res.inbound);
  const all = [...outs, ...backs];
  if (!all.length) return `<p class="muted">${t("noneSimple")}</p>`;
  const max = Math.max(...all.map((o) => o.totalUsd)) * 1.05;
  const minOut = Math.min(...outs.map((o) => o.totalUsd)), minBack = Math.min(...backs.map((o) => o.totalUsd));
  const rows = (list: Offer[], slot: number, min: number) =>
    list.map((o) => `<div class="bar-row">
      <div class="bar-name">${shortDate(o.depDate)} <small>${weekday(o.depDate)}</small></div>
      <div class="bar-track"><div class="segm s${slot}" style="width:${(o.totalUsd / max) * 100}%" data-tip="${shortDate(o.depDate)} ${esc(o.airlines.join("/"))}: ${usd(o.totalUsd)}"></div></div>
      <div class="bar-val">${o.totalUsd === min ? "★ " : ""}${usd(o.totalUsd)}</div></div>`).join("");
  return `<div class="legend"><span class="key"><i class="sw s1"></i>${t("outbound")}</span>${s.oneWay ? "" : `<span class="key"><i class="sw s2"></i>${t("inbound")}</span>`}<span class="key">★ ${t("cheapestDay")}</span></div>
    <h3 class="sub-h">${t("outbound")}: ${esc(places(s.from))}${arrow()}${esc(places(s.to))}</h3><div class="bars">${rows(outs, 1, minOut)}</div>
    ${backs.length ? `<h3 class="sub-h">${t("inbound")}: ${esc(places(s.to))}${arrow()}${esc(places(s.from))}</h3><div class="bars">${rows(backs, 2, minBack)}</div>` : ""}
    <p class="muted small">${s.pax === 1 ? t("perPerson") : t("totalFor", { n: s.pax })}</p>`;
}

const weekday = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB", { weekday: "short" });

function optionsList(title: string, list: Offer[]): string {
  if (!list.length) return "";
  return `<h3 class="sub-h">${title}</h3><ul class="legs plain">${list.map((o) => `<li>
    <div class="leg"><b>${esc(o.airlines.join("/"))}<span class="src">${SRC_NAME[o.source]}</span></b><span>${offerLine(o, false)}</span>${priceNote(o)}</div>
    <div class="leg-act"><span class="price">${usd(o.totalUsd)}</span><button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button></div></li>`).join("")}</ul>`;
}

/** Ready-made searches on the booking sites for the first chosen dates. */
function siteLinks(): string {
  const s = trip().simple;
  const from = codeList(s.from)[0], to = codeList(s.to)[0];
  const out = compareLine(from, to, s.departFrom, s.pax);
  const back = s.oneWay ? "" : compareLine(to, from, s.returnFrom, s.pax);
  return `<p class="small">${t("outbound")}: ${out}</p>${back ? `<p class="small">${t("inbound")}: ${back}</p>` : ""}`;
}

// ---------------------------------------------------------------- group trip view
interface Row {
  key: string;
  name: string;
  total: number;
  recorded: boolean;
  note?: string;
  segments: { leg: LegId; value: number; offer: Offer }[];
  itinerary?: Itinerary;
}

function rows(): Row[] {
  const out: Row[] = [];
  for (const it of trip().saved?.itineraries ?? []) {
    if (!it.complete) continue;
    out.push({
      key: "s-" + it.stopover.en,
      name: cityName(it.stopover),
      total: it.total,
      recorded: false,
      segments: LEG_ORDER.filter((l) => it.legs[l]).map((l) => ({ leg: l, value: it.legs[l]!.totalUsd, offer: it.legs[l]! })),
      itinerary: it,
    });
  }
  for (const r of recordedFor(G())) {
    out.push({ key: "r-" + r.en, name: cityName(r), total: r.totalUsd, recorded: true, note: getLang() === "he" ? r.noteHe : r.noteEn, segments: [] });
  }
  return out.sort((a, b) => a.total - b.total);
}

function groupView(): string {
  const tr = trip();
  const all = rows();
  const best = all[0];
  return `
  <section class="kpis">
    <div class="kpi"><span class="label">${t("bestNow")}</span><span class="value">${best ? usd(best.total) : "—"}</span>
      <span class="hint">${best ? esc(best.name) + (best.recorded ? " · " + t("recorded") : "") : ""}${changeHint()}</span></div>
    <div class="kpi"><span class="label">${t("record")}</span><span class="value">${tr.lowest != null ? usd(tr.lowest) : "—"}</span>
      <span class="hint">${t("lastSearch")}: ${tr.saved ? fmtTime(tr.saved.time) : t("never")}</span></div>
  </section>
  ${settingsCard()}
  ${groupOptions(all)}
  <section class="card">
    <h2>${t("timeline")}</h2>
    ${timeline(tr.saved?.itineraries.find((i) => i.complete) ?? null)}
  </section>
  <section class="card viz-root">
    <div class="row-head">
      <h2>${t("alternatives")}</h2>
      <div class="seg">
        <button data-view="chart" class="${state.view === "chart" ? "on" : ""}">${t("chartView")}</button>
        <button data-view="table" class="${state.view === "table" ? "on" : ""}">${t("tableView")}</button>
      </div>
    </div>
    ${state.view === "chart" ? chart(all) : table(all)}
  </section>
  <section class="card">
    <div class="row-head"><h2>${t("details")}</h2><button class="link" id="share">${t("share")}</button></div>
    ${all.map(detail).join("")}
  </section>`;
}

function groupOptions(all: Row[]): string {
  const top = all.filter((r) => !r.recorded).slice(0, 3);
  if (!top.length) return "";
  const base = top[0].total;
  return `<section class="card"><h2>${t("threeOptions")}</h2><div class="opts">${top.map((r, i) => `<div class="opt ${i === 0 ? "best" : ""}">
    <div class="opt-head"><span class="opt-n">${i + 1}</span><span class="opt-tag">${t("stopoverIn", { city: esc(r.name) })}</span><b>${usd(r.total)}</b></div>
    ${i ? `<p class="muted small">${t("moreThan", { d: usd(r.total - base) })}</p>` : ""}
    ${r.segments.map((sg) => `<div class="opt-leg"><span>${esc(legLabel(sg.leg, r.name))}: ${shortDate(sg.offer.depDate)}${sg.offer.depTime ? " " + sg.offer.depTime : ""} · ${esc(sg.offer.airlines.join("/"))} · ${usd(sg.value)}</span>
      <button class="book" data-url="${esc(sg.offer.bookUrl)}">${t("book")}</button></div>`).join("")}</div>`).join("")}</div></section>`;
}

function timeline(it: Itinerary | null): string {
  const S = G();
  const city = it ? cityName(it.stopover) : t("stopover");
  const meetMid = legsFor(S).coupleToStop.dates[0] ?? S.meetFrom;
  const d = (l: LegId, fallback: string) => it?.legs[l]?.depDate ?? fallback;
  const startIso = addDays(S.hubOutDate, -1), endIso = addDays(S.returnDate, 1);
  const start = Date.parse(startIso), end = Date.parse(endIso);
  const W = 340, x0 = 8, x1 = W - 8;
  const rtl = getLang() === "he";
  const x = (iso: string) => {
    const f = Math.min(1, Math.max(0, (Date.parse(iso) - start) / (end - start)));
    return rtl ? x1 - f * (x1 - x0) : x0 + f * (x1 - x0);
  };
  const inRange = (iso: string) => !!iso && iso > startIso && iso < endIso;
  const hubStops: [string, string][] = [[d("coupleOut", S.hubOutDate), place(hubCode())]];
  if (S.hubEventName && inRange(S.hubEventDate)) hubStops.push([S.hubEventDate, S.hubEventName]);
  hubStops.push([d("coupleToStop", meetMid), city]);
  const destDay = d("stopToClj", S.destBy.slice(0, 10));
  const lanes = [
    { y: 34, name: `${t("couple", { hub: place(hubCode()) })} (${S.hubPax})`, stops: hubStops },
    ...(S.homePax > 0 ? [{ y: 92, name: `${t("family", { home: place(S.home) })} (${S.homePax})`, stops: [[d("familyToStop", meetMid), city]] as [string, string][] }] : []),
    { y: 150, name: `${t("everyone")} (${S.hubPax + S.homePax})`, stops: [[destDay, place(S.dest)], [S.returnDate, place(S.home)]] as [string, string][] },
  ];
  const stayFrom = S.destBy.slice(0, 10);
  if (S.destEventName) lanes[lanes.length - 1].stops.splice(1, 0, [stayFrom, S.destEventName]);
  const span = Math.max(1, Math.round((end - start) / 86_400_000));
  const step = Math.max(1, Math.ceil(span / 5));
  const ticks: string[] = [];
  for (let k = 1; k < span; k += step) ticks.push(addDays(startIso, k));
  const band = `<rect x="${Math.min(x(stayFrom), x(S.returnDate))}" y="134" width="${Math.abs(x(S.returnDate) - x(stayFrom))}" height="32" rx="6" class="band"/>`;
  return `<svg viewBox="0 0 ${W} 202" class="timeline" direction="ltr" role="img" aria-label="${t("timeline")}">
    ${band}
    ${lanes
      .map(
        (ln) => `<text x="${rtl ? x1 : x0}" y="${ln.y - 14}" class="lane" direction="${rtl ? "rtl" : "ltr"}" text-anchor="start">${esc(ln.name)}</text>
      <line x1="${x0}" x2="${x1}" y1="${ln.y}" y2="${ln.y}" class="track"/>
      ${ln.stops
        .map(([iso, label], i) => `<circle cx="${x(iso)}" cy="${ln.y}" r="5" class="dot"><title>${shortDate(iso)} ${esc(label)}</title></circle>
        <text x="${x(iso)}" y="${ln.y + 18 + (i % 2) * 11}" text-anchor="middle" class="stop" direction="${rtl ? "rtl" : "ltr"}">${esc(label)}</text>`)
        .join("")}`,
      )
      .join("")}
    ${ticks.map((iso) => `<text x="${x(iso)}" y="198" text-anchor="middle" class="tick">${shortDate(iso)}</text>`).join("")}
  </svg>`;
}

function chart(all: Row[]): string {
  if (!all.length) return `<p class="muted">${t("never")}</p>`;
  const low = trip().lowest;
  const max = Math.max(...all.map((r) => r.total), low ?? 0) * 1.05;
  const pct = (v: number) => (v / max) * 100;
  const legend = LEG_ORDER.map((l) => `<span class="key"><i class="sw s${LEG_SLOT[l]}"></i>${esc(legLabel(l, t("stopover")))}</span>`).join("") +
    (all.some((r) => r.recorded) ? `<span class="key"><i class="sw rec"></i>${t("noBreakdown")}</span>` : "");
  const bars = all
    .map((r) => {
      const fill = r.recorded
        ? `<div class="segm rec" style="width:${pct(r.total)}%" data-tip="${esc(r.name)}: ${usd(r.total)}"></div>`
        : r.segments.map((s) => `<div class="segm s${LEG_SLOT[s.leg]}" style="width:${pct(s.value)}%" data-tip="${esc(legLabel(s.leg, r.name))}: ${usd(s.value)}"></div>`).join("");
      return `<div class="bar-row">
        <div class="bar-name">${esc(r.name)}${r.recorded ? ` <small>${t("recorded")}</small>` : ""}</div>
        <div class="bar-track">${fill}${low != null ? `<div class="base" style="inset-inline-start:${pct(low)}%"></div>` : ""}</div>
        <div class="bar-val">${usd(r.total)}</div>
      </div>`;
    })
    .join("");
  return `<div class="legend">${legend}</div><div class="bars">${bars}</div>
    ${low != null ? `<p class="muted small"><span class="base-key"></span> ${t("record")} ${usd(low)}</p>` : ""}`;
}

function table(all: Row[]): string {
  const head = `<tr><th>${t("stopover")}</th>${LEG_ORDER.map((l) => `<th>${esc(legLabel(l, t("stopover")))}</th>`).join("")}<th>${t("total")}</th></tr>`;
  const body = all
    .map((r) => `<tr><td>${esc(r.name)}${r.recorded ? ` <small class="muted">${t("recordedShort")}</small>` : ""}</td>${LEG_ORDER.map((l) => {
      const s = r.segments.find((x) => x.leg === l);
      return `<td class="num">${s ? usd(s.value) : "—"}</td>`;
    }).join("")}<td class="num"><b>${usd(r.total)}</b></td></tr>`)
    .join("");
  return `<div class="table-wrap"><table>${head}${body}</table></div>`;
}

const SRC_NAME: Record<string, string> = { google: "Google", wizz: "Wizz", ryanair: "Ryanair" };

/** Per person, the price as quoted with its rate and date, other sources and the check time. */
function priceNote(o: Offer): string {
  const bits = [`${usd(o.totalUsd / o.pax)} ${t("perPersonShort")}`];
  const q = o.quote;
  if (q && q.currency !== "USD") bits.push(`${q.amount.toFixed(2)} ${q.currency} × ${q.usdRate.toFixed(4)} (${shortDate(q.rateDate)}.${q.rateDate.slice(2, 4)})`);
  if (o.alsoAt?.length) bits.push(`${t("alsoAt")} ${o.alsoAt.map((a) => `${SRC_NAME[a.source]} ${usd(a.totalUsd)}`).join(", ")}`);
  if (o.fetchedAt) bits.push(`${t("checked")} ${fmtTime(o.fetchedAt)}`);
  return `<span class="note">${o.unverified ? `<b class="warn">⚠ ${t("unverified")}</b> · ` : ""}${bits.map(esc).join(" · ")}</span>`;
}

function compareLine(from: string, to: string, date: string, pax: number): string {
  const urls = compareUrls(from, to, date, pax, getLang());
  return `<span class="compare">${t("compare")}: ${Object.entries(urls).map(([n, u]) => `<a href="#" data-url="${esc(u)}">${n}</a>`).join(" · ")}</span>`;
}

function offerLine(o: Offer, withAirline = true): string {
  const time = o.depTime ? " " + o.depTime : "";
  const stops = o.stops ? t("stopsN", { n: o.stops }) : t("stops0");
  return `${o.from}→${o.to} · ${shortDate(o.depDate)} ${weekday(o.depDate)}${time}${withAirline ? ` · ${esc(o.airlines.join("/"))}` : ""} · ${stops} · ${t("pax", { n: o.pax })}`;
}
const travellers = (n: number) => `${n} ${n === 1 ? t("traveller") : t("travellers")}`;

function fallbackLinks(leg: LegId, airports: string[]): string {
  const L = legsFor(G())[leg];
  const from = L.from === "stopover" ? airports[0] : L.from[0];
  const to = L.to === "stopover" ? airports[0] : L.to[0];
  const date = leg === "stopToClj" ? L.dates[L.dates.length - 1] : L.dates[0];
  if (!date) return "";
  return `<button class="link" data-url="${esc(googleFlightsUrl(from, to, date, L.pax, getLang()))}">${t("searchLeg")}</button>
    <button class="link" data-url="${esc(wizzUrl(from, to, date, L.pax, getLang()))}">${t("searchWizz")}</button>`;
}

function detail(r: Row): string {
  const stop = r.itinerary?.stopover ?? enabledStopovers(G()).find((s) => r.name.includes(cityName(s)));
  const airports = stop?.airports ?? ["OTP"];
  if (!r.itinerary) {
    const legs = LEG_ORDER.map((l) => `<li><i class="sw s${LEG_SLOT[l]}"></i><div class="leg"><b>${esc(legLabel(l, r.name.split(" ")[0]))}</b></div>
      <div class="leg-act">${fallbackLinks(l, airports)}</div></li>`).join("");
    return `<details><summary><span>${esc(r.name)}${r.recorded ? ` <small class="muted">${t("recordedShort")}</small>` : ""}</span><b>${usd(r.total)}</b></summary>
      ${r.note ? `<p class="muted small">${esc(r.note)}</p>` : ""}<ul class="legs">${legs}</ul></details>`;
  }
  const it = r.itinerary;
  const head = [t("colLeg"), t("colWhen"), t("colAirline"), t("colPax"), t("colPerPerson"), t("colTotal"), t("colSource"), ""]
    .map((h) => `<th>${h}</th>`).join("");
  const body = LEG_ORDER.map((l) => {
    const o = it.legs[l];
    if (!o) return `<tr><td><i class="sw s${LEG_SLOT[l]}"></i> ${esc(legLabel(l, r.name))}</td><td colspan="6" class="muted">${t("missing")}</td><td>${fallbackLinks(l, airports)}</td></tr>`;
    const q = o.quote;
    return `<tr><td><i class="sw s${LEG_SLOT[l]}"></i> ${esc(legLabel(l, r.name))}<br><small class="muted">${o.from}→${o.to}</small></td>
      <td>${shortDate(o.depDate)} ${weekday(o.depDate)}${o.depTime ? "<br>" + o.depTime : ""}${o.arrTime ? "–" + o.arrTime : ""}</td>
      <td>${esc(o.airlines.join("/"))}<br><small class="muted">${o.stops ? t("stopsN", { n: o.stops }) : t("stops0")}</small></td>
      <td class="num">${o.pax}</td>
      <td class="num">${usd(o.totalUsd / o.pax)}</td>
      <td class="num"><b>${usd(o.totalUsd)}</b>${q && q.currency !== "USD" ? `<br><small class="muted">${q.amount.toFixed(2)} ${q.currency}</small>` : ""}${o.unverified ? `<br><b class="warn">⚠</b>` : ""}</td>
      <td>${SRC_NAME[o.source]}${o.alsoAt?.length ? `<br><small class="muted">${o.alsoAt.map((a) => `${SRC_NAME[a.source]} ${usd(a.totalUsd)}`).join("<br>")}</small>` : ""}</td>
      <td><button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button></td></tr>
      <tr class="sub"><td colspan="8">${compareLine(o.from, o.to, o.depDate, o.pax)}</td></tr>`;
  }).join("");
  const checked = Object.values(it.legs).find((o) => o?.fetchedAt)?.fetchedAt;
  return `<details><summary><span>${esc(r.name)}</span><b>${usd(r.total)}</b></summary>
    <div class="table-wrap"><table class="alt">${`<tr>${head}</tr>`}${body}
      <tr class="total"><td colspan="5">${t("total")}</td><td class="num"><b>${usd(r.total)}</b></td><td colspan="2"></td></tr></table></div>
    <p class="muted small">${checked ? `${t("checked")} ${fmtTime(checked)} · ` : ""}${t("usdNote")}</p></details>`;
}

// ---------------------------------------------------------------- shared cards
function rateLine(): string {
  const c = getCurrency();
  if (c === "USD") return "";
  const r = getRates();
  if (!r) return `<p class="muted small rate">${t("rateMissing")}</p>`;
  const sym = c === "EUR" ? "€" : "₪";
  return `<p class="muted small rate">${t("rateNote", { date: r.date.split("-").reverse().join("."), rate: sym + r[c].toFixed(c === "EUR" ? 3 : 2) })}</p>`;
}

function countdown(): string {
  const tr = trip();
  const n = daysUntil(tr.kind === "simple" ? tr.simple.departFrom : G().hubOutDate);
  return n > 0 && (tr.kind === "group" || codeList(tr.simple.to).length) ? `<span class="count">${t("daysLeft", { n })}</span>` : "";
}

function hotelQuery(): HotelQuery | null {
  const tr = trip();
  if (tr.kind === "simple") {
    const s = tr.simple;
    const dest = codeList(s.to)[0];
    if (!dest || s.oneWay) return null;
    return { dest, checkin: s.departFrom, checkout: s.returnFrom, adults: s.pax };
  }
  const S = G();
  return { dest: S.dest, checkin: S.destBy.slice(0, 10), checkout: S.returnDate, adults: S.hubPax + S.homePax };
}

function hotelsCard(): string {
  const q = hotelQuery();
  if (!q) return "";
  const h = hotelLinks(q, getLang());
  return `<section class="card"><h2>${t("hotels", { dest: place(q.dest) })}</h2>
    <p class="muted small">${t("hotelsHint", { from: shortDate(q.checkin), to: shortDate(q.checkout), n: q.adults, rooms: h.rooms })}</p>
    <div class="form-actions"><button class="book" data-url="${esc(h.booking)}">Booking</button>
    <button class="link" data-url="${esc(h.expedia)}">Expedia</button><button class="link" data-url="${esc(h.google)}">Google Hotels</button></div></section>`;
}

function shareSummary(): string {
  const tr = trip();
  const lines = [`${tr.name || defaultName(tr)} – ${settingsSummary()}`];
  if (tr.kind === "simple") {
    const res = tr.simpleSaved;
    for (const c of res ? bestCombos(res.outbound, res.inbound, tr.simple.oneWay, 3) : []) {
      lines.push(`• ${comboDates(c)}: ${usd(c.total)}`);
      for (const o of [c.out, c.back]) if (o) lines.push(`  ${o.from}→${o.to} ${shortDate(o.depDate)}${o.depTime ? " " + o.depTime : ""} ${o.airlines.join("/")} ${usd(o.totalUsd)}\n  ${o.bookUrl}`);
    }
    return lines.join("\n");
  }
  const it = tr.saved?.itineraries.find((i) => i.complete);
  if (it) {
    lines.push(`${t("bestNow")}: ${cityName(it.stopover)} ${usd(it.total)}`);
    for (const l of LEG_ORDER) {
      const o = it.legs[l];
      if (o) lines.push(`• ${legLabel(l, cityName(it.stopover))}: ${o.from}→${o.to} ${shortDate(o.depDate)}${o.depTime ? " " + o.depTime : ""} ${usd(o.totalUsd)}\n  ${o.bookUrl}`);
    }
  } else {
    for (const r of recordedFor(G())) lines.push(`• ${cityName(r)}: ${usd(r.totalUsd)}`);
  }
  return lines.join("\n");
}

function searchPanel(): string {
  return `<div class="sources">${t("sources")}:
      <label><input type="checkbox" data-src="google" ${state.sources.google ? "checked" : ""}> Google Flights</label>
      <label><input type="checkbox" data-src="wizz" ${state.sources.wizz ? "checked" : ""}> Wizz Air</label>
      <label><input type="checkbox" data-src="ryanair" ${state.sources.ryanair ? "checked" : ""}> Ryanair</label></div>
    <button class="primary" id="go" ${state.busy ? "disabled" : ""}>${state.busy ? t("searching") : t("searchNow")}</button>
    <div class="reminder"><label><input type="checkbox" id="rem-on" ${state.reminder.on ? "checked" : ""}> ${t("reminder")}</label>
      <input type="time" id="rem-time" value="${state.reminder.time}"></div>
    <ul class="log">${state.log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
}

// ---------------------------------------------------------------- events
function readPlace(key: string): string | null {
  const el = document.querySelector<HTMLInputElement>(`[data-place="${key}"]`);
  return el ? parsePlaces(el.value).join(",") : null;
}

function readRules(): Rules {
  const v = (id: string) => (document.getElementById(id) as HTMLInputElement | null);
  const r = trip().rules;
  return {
    directOnly: v("r-direct")?.checked ?? r.directOnly,
    maxStops: Math.max(0, Math.min(3, Number(v("r-stops")?.value ?? r.maxStops))),
    earliest: v("r-earliest")?.value || "00:00",
    latest: v("r-latest")?.value || "23:59",
  };
}

function saveSettings() {
  const tr = trip();
  const rules = readRules();
  if (JSON.stringify(rules) !== JSON.stringify(tr.rules)) {
    tr.rules = rules;
    tr.simpleSaved = null;
    tr.saved = null;
  }
  const kind = state.draftKind ?? tr.kind;
  const name = (document.getElementById("trip-name") as HTMLInputElement | null)?.value.trim() ?? tr.name;
  if (kind === "simple") {
    const s: SimpleTrip = { ...tr.simple };
    document.querySelectorAll<HTMLInputElement>("[data-simple]").forEach((inp) => {
      const k = inp.dataset.simple as keyof SimpleTrip;
      (s as any)[k] = inp.type === "number" ? Number(inp.value) : inp.value;
    });
    s.from = readPlace("from") ?? s.from;
    s.to = readPlace("to") ?? s.to;
    s.oneWay = !!(document.getElementById("one-way") as HTMLInputElement | null)?.checked;
    if (s.departTo < s.departFrom) s.departTo = s.departFrom;
    if (!s.oneWay && s.returnTo < s.returnFrom) s.returnTo = s.returnFrom;
    state.settingsError = validateSimple(s);
    if (state.settingsError) return render();
    const changed = JSON.stringify(s) !== JSON.stringify(tr.simple) || tr.kind !== kind;
    tr.simple = s;
    if (changed) {
      tr.simpleSaved = null;
      tr.history = [];
      tr.lowest = null;
    }
  } else {
    const next: TripSettings = { ...tr.group, stopovers: [] };
    document.querySelectorAll<HTMLInputElement>("[data-set]").forEach((inp) => {
      const k = inp.dataset.set as keyof TripSettings;
      (next as any)[k] = inp.type === "number" ? Number(inp.value) : inp.value;
    });
    document.querySelectorAll<HTMLInputElement>("[data-city]").forEach((c) => c.checked && next.stopovers.push(c.dataset.city!));
    next.home = (readPlace("home") ?? next.home).split(",")[0] ?? "";
    next.dest = (readPlace("dest") ?? next.dest).split(",")[0] ?? "";
    next.hub = readPlace("hub") ?? next.hub;
    next.extraStopovers = readPlace("extraStopovers") ?? next.extraStopovers;
    if (next.meetDaysMax < next.meetDaysMin) next.meetDaysMax = next.meetDaysMin;
    state.settingsError = validate(next);
    if (state.settingsError) return render();
    if (JSON.stringify(next) !== JSON.stringify(tr.group) || tr.kind !== kind) {
      tr.saved = null;
      if (tr.kind !== kind) {
        tr.history = [];
        tr.lowest = null;
      }
    }
    tr.group = next;
  }
  tr.kind = kind;
  tr.name = name;
  state.draftKind = null;
  state.settingsOpen = false;
  persist();
  render();
}

function bind() {
  const cur = document.getElementById("cur") as HTMLSelectElement | null;
  if (cur) cur.onchange = () => {
    setCurrency(cur.value as Currency);
    store.set("currency", cur.value);
    render();
    void loadRates();
  };
  document.getElementById("lang")!.onclick = () => {
    const l: Lang = getLang() === "he" ? "en" : "he";
    setLang(l);
    store.set("lang", l);
    render();
  };
  const pick = document.getElementById("trip-pick") as HTMLSelectElement | null;
  if (pick) pick.onchange = () => {
    state.activeId = pick.value;
    state.settingsError = null;
    state.draftKind = null;
    state.log = [];
    state.settingsOpen = trip().kind === "simple" && !codeList(trip().simple.to).length;
    persist();
    render();
  };
  document.getElementById("trip-new")!.onclick = () => {
    const tr = newTrip("simple");
    state.trips.push(tr);
    state.activeId = tr.id;
    state.settingsOpen = true;
    state.settingsError = null;
    state.draftKind = null;
    state.log = [];
    persist();
    render();
    document.getElementById("settings")?.scrollIntoView({ behavior: "smooth" });
  };
  const del = document.getElementById("trip-del");
  if (del) del.onclick = () => {
    if (!confirm(t("deleteConfirm"))) return;
    state.trips = state.trips.filter((x) => x.id !== state.activeId);
    state.activeId = state.trips[0].id;
    state.settingsOpen = false;
    persist();
    render();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-kind]").forEach((b) => {
    b.onclick = () => {
      state.draftKind = b.dataset.kind as Kind;
      state.settingsError = null;
      render();
    };
  });
  const oneWay = document.getElementById("one-way") as HTMLInputElement | null;
  if (oneWay) oneWay.onchange = () => document.querySelectorAll(".ret").forEach((el) => el.classList.toggle("hidden", oneWay.checked));
  document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => {
    b.onclick = () => {
      state.view = b.dataset.view as State["view"];
      render();
    };
  });
  document.querySelectorAll<HTMLElement>("[data-url]").forEach((b) => {
    b.onclick = (e) => {
      e.preventDefault();
      void openUrl(b.dataset.url!);
    };
  });
  document.querySelectorAll<HTMLInputElement>("[data-src]").forEach((c) => {
    c.onchange = () => {
      state.sources[c.dataset.src as keyof Sources] = c.checked;
      store.set("sources", state.sources);
    };
  });
  const tip = document.getElementById("tip");
  document.querySelectorAll<SVGElement | HTMLElement>("[data-tip]").forEach((el) => {
    const show = (ev: PointerEvent) => {
      if (!tip) return;
      tip.textContent = el.dataset.tip!;
      tip.hidden = false;
      tip.style.left = `${Math.max(4, Math.min(ev.clientX - 60, window.innerWidth - 180))}px`;
      tip.style.top = `${ev.clientY - 40}px`;
    };
    el.onpointerenter = show;
    el.onpointermove = show;
    el.onpointerdown = show;
    el.onpointerleave = () => tip && (tip.hidden = true);
  });
  const share = document.getElementById("share");
  if (share) share.onclick = async () => {
    const r = await shareText(trip().name || defaultName(trip()), shareSummary());
    if (r === "copied") flash(t("copied"));
  };
  const remOn = document.getElementById("rem-on") as HTMLInputElement | null;
  const remTime = document.getElementById("rem-time") as HTMLInputElement | null;
  const applyReminder = async () => {
    state.reminder = { on: !!remOn?.checked, time: remTime?.value || "09:00" };
    store.set("reminder", state.reminder);
    const ok = await setDailyReminder(state.reminder.on, state.reminder.time, t("title"), t("reminderBody"));
    if (state.reminder.on) flash(ok ? t("reminderSet", { time: state.reminder.time }) : t("reminderDenied"));
  };
  if (remOn) remOn.onchange = () => void applyReminder();
  if (remTime) remTime.onchange = () => state.reminder.on && void applyReminder();
  const form = document.getElementById("settings") as HTMLDetailsElement | null;
  if (form) form.ontoggle = () => (state.settingsOpen = form.open);
  const save = document.getElementById("save");
  if (save) save.onclick = saveSettings;
  const reset = document.getElementById("reset");
  if (reset) reset.onclick = () => {
    trip().group = { ...DEFAULT_SETTINGS };
    state.settingsError = null;
    persist();
    render();
  };
  const exp = document.getElementById("trip-export");
  if (exp) exp.onclick = async () => {
    const { saved, simpleSaved, lastPrices, ...plan } = trip();
    void saved; void simpleSaved; void lastPrices;
    const json = JSON.stringify({ format: "trip-flights/1", trip: plan }, null, 1);
    if (isNative()) await shareText(trip().name || defaultName(trip()), json);
    else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      a.download = `${(trip().name || "trip").replace(/[^\w\u0590-\u05ff -]/g, "")}.json`;
      a.click();
    }
  };
  const imp = document.getElementById("trip-import") as HTMLInputElement | null;
  if (imp) imp.onchange = async () => {
    const f = imp.files?.[0];
    if (!f) return;
    try {
      addTrip(JSON.parse(await f.text()));
      flash(t("imported"));
    } catch {
      flash(t("importFailed"));
    }
  };
  const sample = document.getElementById("trip-sample");
  if (sample) sample.onclick = async () => {
    const data = (await import("../samples/reference-trip.json")).default;
    addTrip(data);
    flash(t("imported"));
  };
  const go = document.getElementById("go");
  if (go) go.onclick = () => void runSearch();
}

/** Adds a trip from an exported file (format trip-flights/1). */
function addTrip(input: unknown) {
  const data = input as { format?: string; trip?: Partial<Trip> };
  if (data?.format !== "trip-flights/1" || !data.trip || (data.trip.kind !== "simple" && data.trip.kind !== "group")) throw new Error("bad file");
  const x = data.trip;
  const tr: Trip = {
    ...newTrip(x.kind!),
    name: String(x.name ?? ""),
    simple: { ...defaultSimple(), ...x.simple },
    group: { ...DEFAULT_SETTINGS, ...x.group },
    rules: { ...DEFAULT_RULES, ...x.rules },
    history: Array.isArray(x.history) ? x.history : [],
    lowest: typeof x.lowest === "number" ? x.lowest : null,
  };
  state.trips.push(tr);
  state.activeId = tr.id;
  state.settingsOpen = true;
  persist();
  render();
}

// ---------------------------------------------------------------- search
async function runSearch() {
  const tr = trip();
  const err = tr.kind === "simple" ? validateSimple(tr.simple) : validate(tr.group);
  if (err) {
    state.settingsError = err;
    state.settingsOpen = true;
    render();
    return;
  }
  state.busy = true;
  state.log = [];
  render();
  const say = (m: string) => {
    state.log.push(m);
    render();
  };
  const searcher = createSearcher(nativeHttp, getLang(), state.sources, {
    blocked: (src, reason) => say(t("blocked", { src, reason })),
    failed: (src, reason) => say(t("failed", { src, err: reason })),
    rechecked: (key, before, after, ok) => say(t(ok ? "recheckOk" : "recheckBad", { what: key.split("|").slice(1, 4).join(" "), before: usd(before), after: usd(after) })),
  }, { rules: tr.rules, previous: tr.lastPrices });
  const time = new Date().toISOString();
  try {
    let best: number | null = null;
    const byCity: Record<string, number> = {};
    const legs: Record<string, number> = {};
    if (tr.kind === "simple") {
      const L = simpleLegs(tr.simple);
      say(t("searchRoute", { from: places(tr.simple.from), to: places(tr.simple.to) }));
      const [outbound, inbound] = await Promise.all([
        searcher.legs(L.out.from, L.out.to, L.out.dates, L.out.pax),
        L.back ? searcher.legs(L.back.from, L.back.to, L.back.dates, L.back.pax) : Promise.resolve([] as Offer[]),
      ]);
      tr.simpleSaved = { time, outbound, inbound };
      const combos = bestCombos(outbound, inbound, tr.simple.oneWay);
      best = combos[0] ? Math.round(combos[0].total) : null;
      const minOf = (l: Offer[]) => (l.length ? Math.round(Math.min(...l.map((o) => o.totalUsd))) : undefined);
      const o = minOf(outbound), b = minOf(inbound);
      if (o != null) legs[`${places(tr.simple.from)}${arrow()}${places(tr.simple.to)}`] = o;
      if (b != null) legs[`${places(tr.simple.to)}${arrow()}${places(tr.simple.from)}`] = b;
      say(combos.length ? t("doneSimple", { n: outbound.length + inbound.length }) : t("noneSimple"));
    } else {
      const its = await buildItineraries(tr.group, searcher.legs, (s) => say(t("searchCity", { city: cityName(s) })));
      tr.saved = { time, itineraries: its };
      const complete = its.filter((i) => i.complete);
      for (const i of complete) byCity[i.stopover.en] = Math.round(i.total);
      best = complete[0] ? Math.round(complete[0].total) : null;
      if (complete[0]) for (const l of LEG_ORDER) {
        const o = complete[0].legs[l];
        if (o) legs[`${cityName(complete[0].stopover)}: ${legLabel(l, cityName(complete[0].stopover))}`] = Math.round(o.totalUsd);
      }
      say(complete.length ? t("done", { n: complete.length }) : t("noneFound"));
    }
    if (searcher.dropped().includes("Google")) say(t("googleTip"));
    tr.history = [...tr.history, { time, best, byCity, legs }].slice(-100);
    tr.lastPrices = { ...tr.lastPrices, ...searcher.observed() };
    if (best != null && (tr.lowest == null || best < tr.lowest)) {
      if (tr.lowest != null) say(t("newLow") + " " + usd(best));
      tr.lowest = best;
    }
    persist();
  } finally {
    state.busy = false;
    render();
  }
}

function flash(msg: string) {
  state.toast = msg;
  render();
  setTimeout(() => {
    state.toast = "";
    render();
  }, 2500);
}

async function loadRates() {
  const today = new Date().toISOString().slice(0, 10);
  if (getRates() && store.get("ratesFetched", "") === today) return;
  try {
    const http = isNative() ? nativeHttp : { getJson: (u: string) => fetch(u).then((r) => r.json()) };
    const r = await fetchRates(http);
    setRates(r);
    store.set("rates", r);
    store.set("ratesFetched", today);
    render();
  } catch {
    /* keep the last known rates (or USD) */
  }
}

persist();
void loadRates();
void checkForUpdate().then((u) => {
  state.update = u;
  if (u) render();
});
onReminderTap(() => {
  if (!state.busy) void runSearch();
});
render();
