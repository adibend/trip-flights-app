import "@fontsource-variable/rubik";
import "@fontsource/fredoka/500.css";
import "@fontsource/fredoka/600.css";
import { RELEASE_LABELS_EN, RELEASE_LABELS_HE, fetchReleases, fetchRuns, releasesCard, type BuildRun, type Release } from "./releases";
import "./style.css";
import { Browser } from "@capacitor/browser";
import { getLang, setLang, shortDate, t, usd, type Lang } from "./i18n";
import { RECORDED, placeName, type TripSettings } from "./trip";
import {
  BUILTIN_HUBS, KIND_SLOT, defaultMulti, hubsFor, newGroup, paxOf, totalPax, validateMulti,
  type Group, type LegKind, type MultiTrip, type Plan, type PlanLeg, type Rejection,
} from "./groups";
import { routeMap, type MapPlace, type MapRoute } from "./map";
import { AIRPORTS, airport, airportLabel, cityEntries, countryEntries, groupName, parsePlaces, regionEntries, suggestPlaces } from "./airports";
import { bestCombos, cheapestByDate, codeList, defaultSimple, noFlightsAnswer, threeChoices, topOffers, validateSimple, type Choice, type Combo, type SimpleSaved, type SimpleTrip } from "./simple";
import { CURRENCIES, fetchRates, getCurrency, getRates, setCurrency, setRates, type Currency } from "./currency";
import { BUILD, VERSION, checkForUpdate, type UpdateInfo } from "./update";
import type { Offer } from "./types";
import { compareUrls } from "./links";
import { isNative, nativeHttp, type Http } from "./http";
import { relayHttp } from "./relay-http";
import { TOUR, highlight, tourCard } from "./tour";
import { icon, type IconName } from "./icons";
import { draftTrip } from "./assistant";
import { heAgree } from "./he-count";
/** AI text shown in Hebrew: numbers agree with the noun (שתי מזוודות, שני נוסעים). */
const heText = (s: string) => (getLang() === "he" ? heAgree(s) : s);
import { BUNDLED, ageDays, bagsContext, bagsPrompt, groundedText, newer, planHoliday, type BagData, type HolidayLeg, type Traveller, type UnitPlan } from "./bags";
import { AiError, askModel, proxyConfig, suggestHubs, type AiConfig, type AiRun } from "./ai";
import { ADMIN_EMAIL, ANON_EMAIL, AI_LIMIT_MAX, AI_LIMIT_MIN, FakeCloud, authMessage, today as todayIso, type Cloud, type CloudError, type CloudTrip, type LogEntry, type LogKind, type Profile } from "./cloud";
import { DEFAULT_RULES, DEFAULT_SOURCES, type Rules, type Sources } from "./search";
import { daysUntil, historyChart, lastChange, shareText, sparkline, type HistoryPoint } from "./extras";
import { LocalNotifications } from "@capacitor/local-notifications";
import { BackgroundRunner } from "@capacitor/background-runner";
import { App } from "@capacitor/app";
import { checkTrip, type CheckResult } from "./check";
import { compareSnapshots } from "./alerts";
import type { BgResult, BgState } from "./background";
import { bestPrice, type Hotel, type HotelSite } from "./hotels";
import { costPanel, defaultTracking, defaultTripExtras, hotelsPanel, stopsFor, toUsdToday, trackingPanel, type Tracking, type TripExtras } from "./panels";

// ---------------------------------------------------------------- model
interface MultiSaved {
  time: string;
  plans: Plan[];
  rejected: Rejection[];
}
type Kind = "simple" | "group";
interface Trip {
  id: string;
  kind: Kind;
  name: string;
  simple: SimpleTrip;
  multi: MultiTrip;
  multiSaved: MultiSaved | null; // meeting-city results
  simpleSaved: SimpleSaved | null;
  history: HistoryPoint[];
  lowest: number | null;
  rules: Rules;
  lastPrices: Record<string, number>; // last verified cheapest per source/route/day, for the >5% re-check
  x: TripExtras; // hotels, costs, tracking state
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
  draftMulti: MultiTrip | null; // meeting-city form being edited (groups added/removed before saving)
  tracking: Tracking;
  toast: string;
  update: UpdateInfo | null;
  profile: Profile | null;
  accountOpen: boolean;
  authMode: "signin" | "signup";
  authBusy: boolean;
  authError: string;
  authNote: string;
  screen: "home" | "trip" | "admin" | "wizard";
  startErr: string;
  askOpen: boolean;
  tab: "flights" | "hotels" | "bags" | "alerts" | "setup";
  bagData: BagData; // baggage rules and prices: bundled, replaced by a newer copy from the server
  bagAi: { tripId: string; key: string; busy: boolean; text: string; error: string } | null;
  moreOpen: boolean;
  admin: { users: Profile[]; loading: boolean; error: string; open: Record<string, { trips: CloudTrip[]; errors: CloudError[] } | "loading">; logs: LogEntry[]; logKind: LogKind | "all"; rel: { releases: Release[]; runs: BuildRun[]; error: string; loading: boolean } };
  aiBusy: boolean;
  aiError: string;
  askText: string;
  askBusy: boolean;
  askError: string;
  askNote: { summary: string; questions: string[] } | null;
  /** The conversation with the AI helper about one trip, so answers to its questions keep the context. */
  askThread: { tripId: string; turns: { who: "user" | "ai"; text: string }[] } | null;
  prog: { done: number; total: number; last: string; start: number } | null;
  summary: string; // the outcome of the last search, shown above the details
  tour: number | null; // guided tour step being shown
  fb: { open: boolean; text: string; busy: boolean; note: string; error: string };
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
  return { id: newId(), kind, name, simple: defaultSimple(), multi: defaultMulti(), multiSaved: null, simpleSaved: null, history: [], lowest: null, rules: { ...DEFAULT_RULES }, lastPrices: {}, x: defaultTripExtras() };
}

/** First run after this update: turn the single trip stored by older versions into the first trip. */
type Stored = Partial<Trip> & { kind: Kind; group?: TripSettings };
function fixTripRaw(x: Stored): Trip {
  return ({
    ...newTrip(x.kind),
    ...x,
    simple: { ...defaultSimple(), ...x.simple },
    multi: x.multi ? { ...defaultMulti(), ...x.multi } : x.group ? fromOldSettings(x.group) : defaultMulti(),
    multiSaved: x.multiSaved ?? null,
    rules: { ...DEFAULT_RULES, ...x.rules },
    x: { ...defaultTripExtras(), ...x.x },
  } as Trip);
}
function fixTrip(x: Stored): Trip {
  return fixTripRaw(x);
}
function loadTrips(): Trip[] {
  const fix = fixTrip;

  const stored = store.get<Stored[] | null>("trips", null);
  if (stored?.length) {
    const trips = stored.map(fix);
    // Once: direct flights only for every saved trip (the planned routes are all flown nonstop).
    if (!store.get<boolean>("directV1", false)) {
      for (const tr of trips) {
        tr.rules = { ...tr.rules, directOnly: true, maxStops: 0 };
        tr.multi = { ...tr.multi, hubDirect: true };
      }
      store.set("directV1", true);
      store.set("trips", trips);
    }
    return trips;
  }
  const old = store.get<TripSettings | null>("settings", null);
  if (old) return [fix({ kind: "group", name: old.tripName || "London & UNTOLD", group: old, history: store.get("history", []), lowest: store.get("lowest", 2059) })];
  return [newTrip("simple", "")];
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
  draftMulti: null,
  tracking: { ...defaultTracking(), ...store.get<Partial<Tracking>>("tracking", {}) },
  profile: null,
  accountOpen: false,
  authMode: "signin",
  authBusy: false,
  authError: "",
  authNote: "",
  screen: "trip",
  tab: "flights",
  moreOpen: false,
  admin: { users: [], loading: false, error: "", open: {}, logs: [], logKind: "all", rel: { releases: [], runs: [], error: "", loading: false } },
  aiBusy: false,
  aiError: "",
  askText: "",
  askBusy: false,
  askError: "",
  askNote: null,
  askThread: store.get<State["askThread"]>("askThread", null),
  prog: null,
  summary: "",
  tour: null,
  startErr: "",
  askOpen: true,
  bagData: BUNDLED,
  bagAi: null,
  fb: { open: false, text: "", busy: false, note: "", error: "" },
  toast: "",
  update: null,
};
if (!state.trips.some((x) => x.id === state.activeId)) state.activeId = state.trips[0].id;
// The app opens on the start screen: "where are we flying?" and the trips already planned.
state.screen = "home";

setLang(store.get<Lang>("lang", "en"));
setCurrency(store.get<Currency>("currency", "USD"));
setRates(store.get("rates", null));

function trip(): Trip {
  return state.trips.find((x) => x.id === state.activeId)!;
}
const M = () => trip().multi;
/** Trips live per account on the phone: "trips" when signed out, "trips.<uid>" for each account. */
const tripsKey = () => (state.profile ? `trips.${state.profile.uid}` : "trips");
const activeKey = () => (state.profile ? `activeTrip.${state.profile.uid}` : "activeTrip");
function persist() {
  store.set(tripsKey(), state.trips);
  store.set(activeKey(), state.activeId);
  store.set("tracking", state.tracking);
  scheduleSync();
  scheduleCloud();
}

// ---------------------------------------------------------------- account & cloud
/** Address of the shared AI server (worker/ai.js); set by the build once the Cloudflare secrets exist. */
// The workbench always talks to its own stand-in AI, even in a build made for the real server.
const AI_URL: string = localStorage.getItem("tripflights.workbench") === "1" ? "https://ai.workbench.test" : import.meta.env.VITE_AI_URL || "";
let cloudInstance: Cloud | null = null;
/** Firebase is loaded on first use, so the app starts just as fast for people who never sign in. */
async function cloud(): Promise<Cloud> {
  if (cloudInstance) return cloudInstance;
  if (localStorage.getItem("tripflights.workbench") === "1") {
    cloudInstance = new FakeCloud(BUILD);
    (window as unknown as { __fakeCloud: FakeCloud }).__fakeCloud = cloudInstance as FakeCloud;
  } else {
    const { FirebaseCloud } = await import("./cloud-firebase");
    cloudInstance = new FirebaseCloud(BUILD);
  }
  return cloudInstance;
}
const isAdmin = () => !!state.profile && state.profile.email === ADMIN_EMAIL && (state.profile.status === "active" || state.profile.verified);
const adminScreen = () => state.screen === "admin" && isAdmin();
const canAi = () => !!AI_URL && !!state.profile && (state.profile.status === "active" || isAdmin());

const tripForCloud = (x: Trip): CloudTrip => ({
  id: x.id, name: x.name || defaultName(x), kind: x.kind, updatedAt: new Date().toISOString(), lowest: x.lowest ?? null, emailAlerts: !!x.x.emailAlerts,
  data: JSON.stringify({ ...x, history: x.history.slice(-30) }),
});
let cloudTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleCloud() {
  if (!state.profile || state.profile.status === "blocked") return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => void cloud().then((c) => c.syncTrips(state.trips.map(tripForCloud))).catch((e) => console.warn("sync", e)), 2000);
}
let pulled = "";
/** After signing in on a new phone: bring back trips saved to the account. */
async function pullCloudTrips() {
  const p = state.profile;
  if (!p || p.status === "blocked" || pulled === p.uid) return;
  pulled = p.uid;
  const remote = await (await cloud()).myTrips().catch(() => [] as CloudTrip[]);
  let added = 0;
  for (const r of remote) {
    if (state.trips.some((x) => x.id === r.id)) continue;
    try {
      const x = JSON.parse(r.data) as Trip;
      if (x.kind !== "simple" && x.kind !== "group") continue;
      state.trips.push({ ...newTrip(x.kind), ...x, id: r.id, x: { ...defaultTripExtras(), ...x.x } });
      added++;
    } catch { /* skip a damaged trip */ }
  }
  if (added) flash(t("cloudPulled", { n: String(added) }));
  persist();
}
/** A line in the admin's activity log (only when signed in). */
/** Logs a line for the admin: signed-in people and anonymous sessions (searches before signing in). */
function logEvent(kind: LogKind, message: string) {
  if (state.profile || cloudInstance?.hasUser()) void cloud().then((c) => c.log(kind, message)).catch(() => undefined);
}
function report(where: string, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  void cloud().then((c) => c.reportError(where, msg)).catch(() => undefined);
}
window.addEventListener("error", (e) => (state.profile || cloudInstance?.hasUser()) && report("app", e.message));
window.addEventListener("unhandledrejection", (e) => (state.profile || cloudInstance?.hasUser()) && report("app", e.reason));

async function aiConfig(): Promise<AiConfig> {
  if (!AI_URL) throw new AiError("notConfigured");
  const token = await (await cloud()).idToken();
  if (!token) throw new AiError("signedOut");
  return proxyConfig(AI_URL, token);
}

// ---------------------------------------------------------------- helpers
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cityName = (s: { he: string; en: string }) => (getLang() === "he" ? s.he : s.en);
const place = (code: string) => placeName(code, getLang());
const places = (list: string) => [...new Set(codeList(list).map(place))].join(" / ");
const arrow = () => (getLang() === "he" ? " ← " : " → ");
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString(getLang() === "he" ? "he-IL" : "en-GB", { dateStyle: "short", timeStyle: "short" });

/** Searching needs native HTTP (no CORS). The workbench test (scripts/workbench.mjs) serves fake
 * sites with CORS headers in a desktop browser and switches the search on with this flag. */
const workbench = () => localStorage.getItem("tripflights.workbench") === "1";
/** In a browser (the web app) searches go through the server's /relay, for signed-in, approved users. */
const canSearch = () => isNative() || workbench() || (!!AI_URL && !!state.profile && (state.profile.status === "active" || isAdmin()));
let webHttp: Http | null = null;
function searchHttp(): Http {
  if (isNative() || workbench()) return nativeHttp;
  webHttp ??= relayHttp(AI_URL, async () => ({ authorization: `Bearer ${await (await cloud()).idToken()}` }));
  return webHttp;
}
/** Aviasales always goes through the server (it adds the token), on the phone too: signed-in users only. */
let aviaRelay: Http | null = null;
function aviaHttp(): Http | undefined {
  // Signed in or anonymous: the server accepts either session's token.
  if (!AI_URL || !(state.profile || cloudInstance?.hasUser())) return undefined;
  aviaRelay ??= relayHttp(AI_URL, async () => ({ authorization: `Bearer ${await (await cloud()).idToken()}` }));
  return aviaRelay;
}

async function openUrl(url: string) {
  if (isNative()) await Browser.open({ url });
  else window.open(url, "_blank", "noopener");
}

/** What a place input shows for stored codes: a city entry, an airport entry, or the codes. */
function placeValue(list: string): string {
  const cs = codeList(list);
  if (!cs.length) return "";
  const lang = getLang();
  const city = [...countryEntries(lang), ...regionEntries(lang), ...cityEntries(lang)].find((c) => c.codes.length === cs.length && c.codes.every((x) => cs.includes(x)));
  if (city) return city.label;
  if (cs.length === 1 && airport(cs[0])) return airportLabel(airport(cs[0])!, lang);
  return cs.join(", ");
}


// ---------------------------------------------------------------- hero
/** The trip as a boarding pass: route codes, dates and travellers; the stub holds the prices. */





/** "More" section: the extra detail stays one tap away instead of making the screen long. */
function moreBlock(inner: string, label: string): string {
  return inner.trim() ? `<details class="more" id="more" ${state.moreOpen ? "open" : ""}><summary>${label}</summary>${inner}</details>` : "";
}

/** Bottom tab bar of a trip: each tab is its own screen. */
function tabBar(): string {
  const tabs: [State["tab"], string, IconName][] = [["flights", t("navFlights"), "plane"], ["hotels", t("navHotels"), "bed"], ["bags", t("navBags"), "bag"], ["alerts", t("navAlerts"), "bell"]];
  return `<nav class="tabbar" style="grid-template-columns: repeat(${tabs.length}, 1fr)">${tabs.map(([id, label, ic]) => {
    const on = state.screen === "trip" && state.tab === id;
    return `<button data-go="${id}" class="${on ? "on" : ""}" ${on ? `aria-current="page"` : ""}>${icon(ic, 24)}<span>${label}</span></button>`;
  }).join("")}</nav>`;
}

// ---------------------------------------------------------------- trips list (home)
function firstDateOf(x: Trip): string {
  return x.kind === "simple" ? x.simple.departFrom : [...x.multi.groups.map((g) => g.viaDate).filter(Boolean), x.multi.meetFrom].sort()[0];
}
function routeCodes(x: Trip): string {
  if (x.kind === "simple") {
    const from = codeList(x.simple.from)[0], to = codeList(x.simple.to)[0];
    return to ? `${from} → ${to}` : "";
  }
  const homes = [...new Set(x.multi.groups.map((g) => codeList(g.home)[0]).filter(Boolean))];
  return `${homes.join("/")} → ${codeList(x.multi.dest)[0] ?? ""}`;
}
function walletCard(x: Trip, i: number): string {
  const best = x.history.length ? x.history[x.history.length - 1].best : null;
  const ch = lastChange(x.history.map((p) => p.best));
  const days = daysUntil(firstDateOf(x));
  const pax = x.kind === "simple" ? x.simple.pax : totalPax(x.multi);
  const codes = routeCodes(x);
  const sub = x.kind === "group" ? t("walletGroup", { g: x.multi.groups.length, n: pax }) : travellers(pax);
  return `<button class="wallet-card ${i === 0 ? "first" : ""}" data-open="${x.id}">
    <span class="w-top"><b dir="ltr">${esc(codes || "···")}</b>${codes && days > 0 ? `<span class="count">${t("daysLeft", { n: days })}</span>` : ""}</span>
    <span class="w-bottom"><span><span class="w-name">${esc(x.name || defaultName(x))}</span><span class="w-sub">${esc(sub)}</span></span>
      <span class="w-price">${best != null ? `<b>${usd(best)}</b>` : `<span class="muted small">${t(codes ? "walletNotSearched" : "walletNoDest")}</span>`}
      ${ch ? `<span class="hchg ${ch < 0 ? "down" : "up"}">${ch < 0 ? "▼" : "▲"} ${usd(Math.abs(ch))}</span>` : ""}</span></span>
  </button>`;
}

function footer(): string {
  return `<div class="help-row"><button class="ghost" id="tour-start">${t("tourStart")}</button><button class="ghost" id="feedback">${t("fbOpen")}</button></div>
  <p class="muted small foot">${t("note")}${state.profile ? "" : `<br>${t("anonNote")}`}<br>${VERSION} (build ${BUILD}) · <a href="#" data-url="https://github.com/adibend/trip-flights-app/blob/main/docs/${getLang() === "he" ? "user-guide.he.md" : "user-guide.md"}">${t("guide")}</a></p>`;
}

function topBar(): string {
  const back = state.screen === "admin" ? `<button class="round-btn" data-go="home" aria-label="${t("myTrips")}">${icon(getLang() === "he" ? "right" : "left", 22)}</button>` : "";
  return `<div class="topbar">
      ${back}<span class="brand">Trip Flights</span><span class="sp"></span>
      <button class="round-btn" id="feedback-top" aria-label="${t("fbOpen")}" title="${t("fbOpen")}">${icon("chat", 21)}</button>
      <button class="avatar ${state.profile ? "in" : ""}" id="acct" aria-label="${t("account")}">${state.profile ? esc((state.profile.name || state.profile.email).slice(0, 1).toUpperCase()) : icon("user", 21)}</button>
    </div>`;
}

/** One trip, one screen per tab. */
function tripScreen(): string {
  const tr = trip();
  const search = `<section class="card" id="sec-search">${canSearch() ? searchPanel() : `<p class="muted">${t("webOnly")}</p>`}</section>`;
  switch (state.tab) {
    case "hotels": {
      if (currentBest() == null) return emptyState("hotels");
      const stops = stopsFor(tr.kind, tr.simple, tr.multi, bestPlan(), tr.x);
      const people = tr.kind === "simple" ? tr.simple.pax : totalPax(tr.multi);
      return hotelsPanel(stops, tr.x) + costPanel(currentBest(), stops, tr.x, people);
    }
    case "bags":
      return bagsView();
    case "alerts":
      if (currentBest() == null && !tr.history.length) return emailCard() + emptyState("alerts");
      return emailCard() + trackingPanel(state.tracking, tr.x, firstFlightDate(), currentBest(), tr.lowest, isNative()) + legHistory() +
        (tr.history.some((h) => h.best != null) ? `<section class="card"><h2>${t("history")}</h2>
    ${historyChart(tr.history, tr.lowest ?? Math.min(...tr.history.filter((h) => h.best != null).map((h) => h.best!)), (iso) => new Date(iso).toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB", { day: "2-digit", month: "2-digit" }))}
    <p class="muted small"><span class="ref-key"></span> ${t("record")}</p></section>` : "");
    case "setup":
      // A trip just made by "Plan with AI" opens here, with the AI's notes above the form to check.
      return (state.askNote || askFollowUp() || state.askOpen ? assistantCard() : `<button class="ai-row" id="setup-ai">${icon("spark", 20)}<span>${t("setupAi")}</span></button>`) + settingsCard() + `<section class="card"><h2>${t("sources")}</h2>${sourcesLine()}</section>`;
    default:
      return rateLine() + search + (tr.kind === "simple" ? simpleView() : groupView());
  }
}

// ---------------------------------------------------------------- start screen and new-trip wizard
interface Wiz { step: 1 | 2 | 3; from: string; to: string; oneWay: boolean; depart: string; ret: string; flex: boolean; pax: number; direct: boolean; email: boolean; month: string; err: string; unknownOk?: string }
let wiz: Wiz | null = null;
const POPULAR = ["London", "Rome", "Athens", "Budapest", "Barcelona", "Paris"];
const isoAdd = (iso: string, days: number) => new Date(Date.parse(iso + "T12:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
/** A trip's place by name: the country or region it stands for, else its cities ("Rome", "London / Paris"). */
const cityOf = (codes: string) => {
  const cs = codeList(codes);
  if (!cs.length) return "";
  return groupName(cs, getLang()) ?? places(codes);
};
const planned = () => state.trips.filter((x) => (x.kind === "simple" ? codeList(x.simple.to).length > 0 : codeList(x.multi.dest).length > 0));

function startView(): string {
  const p = state.profile;
  const first = p ? esc((p.name || p.email).split(/[\s@]/)[0]) : "";
  const chips = POPULAR.map((c) => {
    const codes = parsePlaces(c);
    return codes.length ? `<button class="chip-place" data-dest="${esc(codes.join(","))}">${icon("pin", 16)}<span>${esc(place(codes[0]))}</span></button>` : "";
  }).join("");
  const trips = planned();
  return `<section class="start" id="sec-start">
    <div class="start-blob" aria-hidden="true"></div>
    ${first ? `<p class="start-hello">${t("startHello", { name: first })}</p>` : ""}
    <h1 class="start-title">${t("startTitle")}</h1>
    <label class="start-search" id="start-search">${icon("search", 24)}
      <input type="text" id="start-to" placeholder="${esc(t("startSearch"))}" autocomplete="off" spellcheck="false" aria-label="${esc(t("startSearch"))}" aria-controls="start-sugg" role="combobox" aria-expanded="false"></label>
    <ul class="start-sugg" id="start-sugg" role="listbox" hidden></ul>
    ${state.startErr ? `<p class="error">${esc(state.startErr)}</p>` : ""}
    <div class="chips">${chips}</div>
    <div class="shortcuts">
      <button class="shortcut blue" id="start-ai"><span class="sc-ic">${icon("spark", 24)}</span><b>${t("startAi")}</b><span>${t("startAiHint")}</span></button>
      <button class="shortcut green" id="start-group"><span class="sc-ic">${icon("users", 24)}</span><b>${t("startGroup")}</b><span>${t("startGroupHint")}</span></button>
    </div>
  </section>
  ${state.askOpen || state.askNote ? assistantCard() : ""}
  ${trips.length ? `<section class="wallet" id="sec-trips"><h2>${t("myTrips")}</h2>${trips.map(walletCard).join("")}</section>` : ""}
  <p class="center"><button class="link" id="trip-new">${t("fullForm")}</button></p>`;
}

function openWizard(to: string) {
  const last = planned().at(-1);
  const from = last?.kind === "simple" ? last.simple.from : "TLV";
  const start = isoAdd(todayIso(), 30);
  wiz = { step: to ? 2 : 1, from, to, oneWay: false, depart: "", ret: "", flex: false, pax: last?.kind === "simple" ? last.simple.pax : 1, direct: true, email: !!state.profile, month: start.slice(0, 7), err: "" };
  state.screen = "wizard";
  state.startErr = "";
  render();
  window.scrollTo({ top: 0 });
}

function calendar(w: Wiz): string {
  const [y, m] = w.month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = first.getUTCDay(); // Sunday first, as on Israeli calendars
  const today = todayIso();
  const title = first.toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const wd = getLang() === "he" ? ["א", "ב", "ג", "ד", "ה", "ו", "ש"] : ["S", "M", "T", "W", "T", "F", "S"];
  const cells: string[] = [];
  for (let i = 0; i < lead; i++) cells.push("<span></span>");
  for (let d = 1; d <= days; d++) {
    const iso = `${w.month}-${String(d).padStart(2, "0")}`;
    const sel = iso === w.depart || iso === w.ret;
    const mid = w.depart && w.ret && iso > w.depart && iso < w.ret;
    const past = iso <= today;
    cells.push(`<button class="day ${sel ? "sel" : ""} ${mid ? "mid" : ""}" data-day="${iso}" ${past ? "disabled" : ""} aria-pressed="${sel}">${d}</button>`);
  }
  const nights = w.depart && w.ret ? Math.round((Date.parse(w.ret) - Date.parse(w.depart)) / 86_400_000) : 0;
  return `<div class="cal">
    <div class="cal-head"><button class="cal-nav" data-month="-1" aria-label="${t("calPrev")}">${icon(getLang() === "he" ? "right" : "left", 20)}</button><b>${esc(title)}</b>${nights ? `<span class="muted">${nights} ${t("nights")}</span>` : ""}<button class="cal-nav" data-month="1" aria-label="${t("calNext")}">${icon(getLang() === "he" ? "left" : "right", 20)}</button></div>
    <div class="cal-grid wd">${wd.map((x) => `<span>${x}</span>`).join("")}</div>
    <div class="cal-grid">${cells.join("")}</div>
  </div>`;
}

const niceDate = (iso: string) => (iso ? new Date(iso + "T12:00:00Z").toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "—");

function wizardView(): string {
  const w = wiz!;
  const bar = [1, 2, 3].map((n) => `<span class="${n <= w.step ? "on" : ""}"></span>`).join("");
  const route = w.to ? `<p class="wiz-route">${esc(cityOf(w.from) || w.from)} ${getLang() === "he" ? "←" : "→"} ${esc(cityOf(w.to))}</p>` : "";
  let body = "", next = "";
  if (w.step === 1) {
    body = `<h1 class="wiz-title">${t("wizWhere")}</h1>
      <div class="form">
        <div class="wide">${placeInput("wiz-from", t("fFrom"), w.from)}</div>
        <div class="wide">${placeInput("wiz-to", t("fTo"), w.to)}</div>
      </div>`;
    next = t("wizNextWhen");
  } else if (w.step === 2) {
    body = `${route}<h1 class="wiz-title">${t("wizWhen")}</h1>
      <div class="seg big"><button data-oneway="0" class="${w.oneWay ? "" : "on"}">${t("roundTrip")}</button><button data-oneway="1" class="${w.oneWay ? "on" : ""}">${t("oneWayOnly")}</button></div>
      <div class="wiz-dates"><div class="${!w.depart || w.ret || w.oneWay ? "focus" : ""}"><span>${t("wizDepart")}</span><b>${niceDate(w.depart)}</b></div>${w.oneWay ? "" : `<div class="${w.depart && !w.ret ? "focus" : ""}"><span>${t("wizReturn")}</span><b>${niceDate(w.ret)}</b></div>`}</div>
      ${calendar(w)}
      <label class="toggle-row"><input type="checkbox" id="wiz-flex" ${w.flex ? "checked" : ""}><span class="switch" aria-hidden="true"></span><span><b>${t("wizFlex")}</b><small>${t("wizFlexHint")}</small></span></label>`;
    next = t("wizNextWho");
  } else {
    body = `${route}<h1 class="wiz-title">${t("wizWho")}</h1>
      <div class="stepper"><span>${t("wizTravellers")}</span><button id="pax-minus" aria-label="−" ${w.pax <= 1 ? "disabled" : ""}>${icon("minus", 22)}</button><b id="pax-n">${w.pax}</b><button id="pax-plus" aria-label="+" ${w.pax >= 9 ? "disabled" : ""}>${icon("plus", 22)}</button></div>
      <label class="toggle-row"><input type="checkbox" id="wiz-direct" ${w.direct ? "checked" : ""}><span class="switch" aria-hidden="true"></span><span><b>${t("directOnly")}</b><small>${t("wizDirectHint")}</small></span></label>
      ${state.profile ? `<label class="toggle-row"><input type="checkbox" id="wiz-email" ${w.email ? "checked" : ""}><span class="switch" aria-hidden="true"></span><span><b>${t("emTitle")}</b><small>${t("emTo", { email: esc(state.profile.email) })} · ${t("emTwice")}</small></span></label>` : ""}`;
    next = t("wizFind");
  }
  return `<section class="wizard" id="sec-wizard">
    <div class="wiz-top"><button class="round-btn" id="wiz-back" aria-label="${t("back")}">${icon(getLang() === "he" ? "right" : "left", 22)}</button><div class="wiz-bar">${bar}</div><span class="wiz-step">${w.step}/3</span></div>
    ${body}
    ${w.err ? `<p class="error">${esc(w.err)}</p>` : ""}
    <div class="wiz-foot"><button class="primary big" id="wiz-next">${next} ${icon(getLang() === "he" ? "arrowLeft" : "arrowRight", 20)}</button></div>
  </section>`;
}

function wizardNext() {
  const w = wiz!;
  w.err = "";
  if (w.step === 1) {
    w.from = readPlace("wiz-from") || w.from;
    w.to = readPlace("wiz-to") || "";
    if (!codeList(w.to).length || !codeList(w.from).length) w.err = t("errPlaces");
    else if (codeList(w.from).some((c) => codeList(w.to).includes(c))) w.err = t("errSamePlace");
    else {
      // A code we don't know may be a typo: say so once, and go on if they press Next again.
      const unknown = [...codeList(w.from), ...codeList(w.to)].filter((c) => !airport(c)).join(", ");
      if (unknown && w.unknownOk !== unknown) {
        w.err = t("wizUnknown", { codes: unknown });
        w.unknownOk = unknown;
      } else w.step = 2;
    }
  } else if (w.step === 2) {
    if (!w.depart || (!w.oneWay && !w.ret)) w.err = t(w.depart ? "wizPickReturn" : "wizPickDepart");
    else w.step = 3;
  } else return finishWizard();
  render();
  window.scrollTo({ top: 0 });
}

function finishWizard() {
  const w = wiz!;
  const cur = trip();
  const reuse = cur.kind === "simple" && !codeList(cur.simple.to).length && !cur.history.length;
  const tr = reuse ? cur : newTrip("simple");
  const tomorrow = isoAdd(todayIso(), 1);
  const flex = (iso: string, d: number) => (w.flex ? isoAdd(iso, d) : iso);
  const departFrom = flex(w.depart, -3) < tomorrow ? tomorrow : flex(w.depart, -3);
  const ret = w.oneWay ? isoAdd(w.depart, 7) : w.ret;
  tr.kind = "simple";
  tr.simple = { from: w.from, to: w.to, departFrom, departTo: flex(w.depart, 3), oneWay: w.oneWay, returnFrom: flex(ret, -3) < departFrom ? departFrom : flex(ret, -3), returnTo: flex(ret, 3), pax: w.pax };
  tr.rules = { ...tr.rules, directOnly: w.direct, maxStops: w.direct ? 0 : Math.max(1, tr.rules.maxStops) };
  tr.simpleSaved = null;
  tr.history = [];
  tr.lowest = null;
  if (state.profile && w.email) tr.x = { ...tr.x, emailAlerts: true, emailPerDay: tr.x.emailPerDay ?? 2, lang: getLang() };
  if (!reuse) state.trips.push(tr);
  state.activeId = tr.id;
  wiz = null;
  state.screen = "trip";
  state.tab = "flights";
  state.settingsOpen = false;
  persist();
  render();
  window.scrollTo({ top: 0 });
  if (canSearch()) void runSearch();
}

function bindStart() {
  const on = (id: string, fn: () => void) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  const inp = document.getElementById("start-to") as HTMLInputElement | null;
  if (inp) {
    const go = () => {
      const codes = parsePlaces(inp.value);
      if (codes.length) openWizard(codes.join(","));
      else if (inp.value.trim()) {
        state.startErr = t("startPick");
        render();
      }
    };
    // Our own list of matches under the box (the phone's built-in list showed in odd places and a
    // tap on it didn't open the trip): a tap on a match goes straight to the next step.
    const list = document.getElementById("start-sugg") as HTMLUListElement | null;
    const show = () => {
      if (!list) return;
      const found = suggestPlaces(inp.value, getLang());
      list.innerHTML = found.map((f) => `<li role="option"><button type="button" data-sugg="${esc(f.codes.join(","))}">${icon("pin", 16)}<span>${esc(f.label)}</span></button></li>`).join("");
      list.hidden = !found.length;
      inp.setAttribute("aria-expanded", String(found.length > 0));
      list.querySelectorAll<HTMLButtonElement>("[data-sugg]").forEach((b) => {
        // pointerdown, so the tap counts before the box loses focus
        b.onpointerdown = (e) => {
          e.preventDefault();
          openWizard(b.dataset.sugg!);
        };
        b.onclick = () => openWizard(b.dataset.sugg!);
      });
    };
    inp.oninput = () => {
      if (state.startErr) {
        state.startErr = "";
        document.querySelector("#sec-start .error")?.remove();
      }
      show();
    };
    inp.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      // Enter takes the first match, or what was typed if it is a place on its own.
      const first = list?.querySelector<HTMLButtonElement>("[data-sugg]");
      if (first && !parsePlaces(inp.value).length) openWizard(first.dataset.sugg!);
      else go();
    };
  }
  document.querySelectorAll<HTMLButtonElement>("[data-dest]").forEach((b) => (b.onclick = () => openWizard(b.dataset.dest!)));
  on("start-ai", () => {
    state.askOpen = true;
    render();
    const ta = document.getElementById("ask-text");
    ta?.scrollIntoView({ behavior: "smooth", block: "center" });
    ta?.focus();
  });
  on("start-group", () => {
    const tr = newTrip("group");
    state.trips.push(tr);
    state.activeId = tr.id;
    state.settingsOpen = true;
    state.screen = "trip";
    state.tab = "setup";
    persist();
    render();
    window.scrollTo({ top: 0 });
  });
  if (!wiz) return;
  const w = wiz;
  on("wiz-back", () => {
    if (w.step === 1) {
      wiz = null;
      state.screen = "home";
    } else w.step = (w.step - 1) as Wiz["step"];
    render();
  });
  on("wiz-next", wizardNext);
  document.querySelectorAll<HTMLButtonElement>("[data-oneway]").forEach((b) => (b.onclick = () => {
    w.oneWay = b.dataset.oneway === "1";
    if (w.oneWay) w.ret = "";
    render();
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-month]").forEach((b) => (b.onclick = () => {
    const [y, m] = w.month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + Number(b.dataset.month), 1));
    const next = d.toISOString().slice(0, 7);
    if (next >= todayIso().slice(0, 7)) w.month = next;
    render();
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-day]").forEach((b) => (b.onclick = () => {
    const d = b.dataset.day!;
    if (w.oneWay || !w.depart || w.ret || d < w.depart) {
      w.depart = d;
      w.ret = "";
    } else w.ret = d;
    w.err = "";
    render();
  }));
  const flex = document.getElementById("wiz-flex") as HTMLInputElement | null;
  if (flex) flex.onchange = () => { w.flex = flex.checked; };
  const wEmail = document.getElementById("wiz-email") as HTMLInputElement | null;
  if (wEmail) wEmail.onchange = () => { w.email = wEmail.checked; };
  const direct = document.getElementById("wiz-direct") as HTMLInputElement | null;
  if (direct) direct.onchange = () => { w.direct = direct.checked; };
  on("pax-minus", () => { w.pax = Math.max(1, w.pax - 1); render(); });
  on("pax-plus", () => { w.pax = Math.min(9, w.pax + 1); render(); });
}

// ---------------------------------------------------------------- trip header and empty states
function tripHeader(): string {
  const tr = trip();
  const title = tr.name || (tr.kind === "simple" ? cityOf(tr.simple.to) : cityOf(tr.multi.dest)) || t("newTrip");
  const best = currentBest();
  const ch = lastChange(tr.history.map((p) => p.best));
  const big = state.tab === "flights";
  const label = tr.kind === "simple" ? (tr.simple.oneWay ? t("bestOneWay") : t("bestRound")) : t("bestNow");
  return `<header class="trip-head ${big ? "" : "slim"}">
    <div class="th-row">
      <button class="round-btn light" data-go="home" aria-label="${t("myTrips")}">${icon(getLang() === "he" ? "right" : "left", 22)}</button>
      <div class="th-title"><h1>${esc(title)}</h1><p>${esc(subtitle())}</p></div>
      ${state.tab === "setup" ? "" : `<button class="pill-btn" data-go="setup">${icon("pencil", 16)}<span>${t("editTrip")}</span></button>`}
    </div>
    ${big && best != null ? `<div class="th-price"><div><span>${label}</span><b>${usd(best)}</b></div>${ch ? `<span class="th-change ${ch < 0 ? "down" : "up"}">${icon(ch < 0 ? "down" : "up", 15)} ${usd(Math.abs(ch))}</span>` : ""}</div>` : ""}
    ${!big && best != null ? `<div class="th-mini"><span>${label}</span><b>${usd(best)}</b></div>` : ""}
  </header>`;
}

function emptyState(kind: "hotels" | "alerts"): string {
  const ic = kind === "hotels" ? icon("bed", 56) : icon("bell", 52);
  return `<section class="empty" id="sec-empty">
    <div class="empty-art"><div class="empty-disc">${ic}</div><span class="empty-badge">${icon("plane", 22)}</span></div>
    <h2>${t(kind === "hotels" ? "emptyHotelsTitle" : "emptyPriceTitle")}</h2>
    <p>${t(kind === "hotels" ? "emptyHotelsText" : "emptyPriceText")}</p>
    <button class="primary big" data-go="flights">${t("emptyCta")} ${icon(getLang() === "he" ? "arrowLeft" : "arrowRight", 20)}</button>
  </section>`;
}

// ---------------------------------------------------------------- bags
const ALL = "*"; // the one group of a plain trip

/** Every flight of the holiday with the groups on it: a plain trip's cheapest option, or the
 * best plan of a trip with a meeting city (each group's own flights and the shared ones). */
function bagLegs(): HolidayLeg[] {
  const tr = trip();
  if (tr.kind === "simple") {
    if (!tr.simpleSaved) return [];
    const c = threeChoices(tr.simpleSaved.outbound, tr.simpleSaved.inbound, tr.simple.oneWay)[0]?.combo;
    if (!c) return [];
    const leg = (o: Offer, label: string): HolidayLeg => ({ label: `${label}: ${places(o.from)}${arrow()}${places(o.to)}`, airline: o.airlines[0] ?? "?", date: o.depDate, groups: [ALL], stops: o.stops, airlines: o.airlines });
    return [leg(c.out, t("outbound")), ...(c.back ? [leg(c.back, t("inbound"))] : [])];
  }
  const p = bestPlan();
  if (!p) return [];
  return p.legs.filter((l) => l.offer).map((l) => ({ label: legName(l), airline: l.offer!.airlines[0] ?? "?", date: l.offer!.depDate, groups: l.groups, stops: l.offer!.stops, airlines: l.offer!.airlines }));
}

/** The travellers, group by group, with their luggage (kept with the trip). */
function bagTravellers(): { list: Traveller[]; share: boolean; names: string[] } {
  const tr = trip();
  const groups = tr.kind === "simple" ? [{ name: ALL, n: tr.simple.pax }] : tr.multi.groups.map((g) => ({ name: g.name, n: paxOf(g) }));
  const b = tr.x.bags;
  const list: Traveller[] = [];
  for (const g of groups) for (let i = 0; i < g.n; i++) {
    const k = list.length;
    list.push({ group: g.name, kg: b?.kg[k] ?? 20, trolley: b?.trolley[k] ?? false });
  }
  return { list, share: b?.share ?? true, names: groups.map((g) => g.name) };
}
/** Plans are recomputed on every screen draw; keep the last few. */
const holidayCache = new Map<string, ReturnType<typeof planHoliday>>();
function holiday(legs: HolidayLeg[], list: Traveller[], share: boolean) {
  const key = JSON.stringify([legs, list, share, state.bagData.version]);
  let p = holidayCache.get(key);
  if (!p) {
    p = planHoliday(state.bagData, legs, list, share);
    if (holidayCache.size > 20) holidayCache.clear();
    holidayCache.set(key, p);
  }
  return p;
}
const groupLabel = (g: string) => (g === ALL ? t("bagsEveryone") : g);
const unitLabel = (u: UnitPlan, share: boolean) => (share ? groupLabel(u.group) : `${u.group === ALL ? "" : u.group + " · "}${t("bagsPerson", { n: Number(u.name.split(" · ").pop()) })}`);

const range = (min: number, max: number | null) => (max == null ? t("bagsFrom", { min: usd(min) }) : Math.round(min) === Math.round(max) ? usd(min) : ltr(`${usd(min)}–${usd(max)}`));
/** A range or date span kept left-to-right inside Hebrew text ("$70–$467", not "$467–$70"). */
const ltr = (s: string) => `\u2066${s}\u2069`;
const kgList = (bags: number[]) => {
  const n = new Map<number, number>();
  for (const k of bags) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n].map(([k, c]) => (c > 1 ? `${c} × ${k} ${t("kg")}` : `${k} ${t("kg")}`)).join(" + ");
};

function bagsView(): string {
  const tr = trip();
  const legs = bagLegs();
  if (!legs.length) return `<section class="empty" id="sec-empty">
    <div class="empty-art"><div class="empty-disc">${icon("bag", 52)}</div><span class="empty-badge">${icon("plane", 22)}</span></div>
    <h2>${t("bagsTitle")}</h2><p>${t(tr.kind === "simple" ? "bagsEmpty" : "bagsEmptyGroup")}</p>
    <button class="primary big" data-go="flights">${t("emptyCta")} ${icon(getLang() === "he" ? "arrowLeft" : "arrowRight", 20)}</button></section>`;
  const { list, share, names } = bagTravellers();
  const lang = getLang();
  const plan = holiday(legs, list, share);
  const alone = share && list.length > 1 ? holiday(legs, list, false) : null;
  const saving = alone && !alone.tooHeavy.length && !plan.tooHeavy.length ? alone.est - plan.est : 0;
  let k = -1;
  const who = `<section class="card" id="sec-bags-who"><h2>${t("bagsWho")}</h2><p class="muted small">${t("bagsWhoHint")}</p>
    ${names.map((g) => `${names.length > 1 ? `<h3 class="sub-h">${esc(groupLabel(g))}</h3>` : ""}${list.filter((x) => x.group === g).map((x, i) => {
      k++;
      return `<div class="bag-row"><span class="bag-name">${t("bagsPerson", { n: i + 1 })}</span>
      <label class="bag-kg"><input type="number" inputmode="numeric" min="0" max="96" step="1" data-bag-kg="${k}" value="${x.kg}" aria-label="${esc(groupLabel(g))} ${esc(t("bagsKgOf", { n: i + 1 }))}"><span>${t("kg")}</span></label>
      <label class="bag-tr"><input type="checkbox" data-bag-trolley="${k}" ${x.trolley ? "checked" : ""}> ${t("bagsTrolley")}</label></div>`;
    }).join("")}`).join("")}
    ${list.length > 1 ? `<label class="toggle-row"><input type="checkbox" id="bag-share" ${share ? "checked" : ""}><span class="switch" aria-hidden="true"></span><span><b>${t("bagsShare")}</b><small>${t(names.length > 1 ? "bagsShareGroups" : "bagsShareHint")}</small></span></label>` : ""}</section>`;
  // No airline on this trip is in the baggage data: say so, instead of a plan of "no suitcase, $0".
  const known = plan.legs.some((l) => l.policy);
  // What to take: the suitcases of each group (or each traveller).
  const take = `<section class="card" id="sec-bags-take"><h2>${t("bagsTake")}</h2>
    ${plan.units.map((u) => `<div class="take-row"><div><b>${esc(unitLabel(u, share))}</b><small class="muted">${t("bagsLuggage", { kg: u.kg })}</small></div>
      <div class="take-bags">${!u.known ? `<span class="muted">${t("bagsNoData")}</span>` : !u.ok ? `<span class="error">${t("bagsTooHeavyUnit", { cap: u.cap })}</span>` : u.bags.length ? `<b>${t("bagsSuitcases", { n: u.bags.length })}</b><span>${kgList(u.bags)}</span>` : `<span class="muted">${t("bagsNone")}</span>`}</div></div>
      ${u.capBy ? `<p class="muted small bag-cap">${icon("check", 14)} ${t("bagsCap", { kg: u.cap, airline: esc(u.capBy) })}</p>` : ""}`).join("")}
    ${known ? `<div class="bag-total"><span>${t("bagsTotal")}</span><b>≈ ${usd(plan.est)}</b><small>${t("bagsRange", { r: range(plan.min, plan.max) })}</small></div>`
      : `<p class="muted">${t("bagsNoDataAll", { airlines: esc(plan.unknown.join(", ")) })}</p>`}
    ${saving > 0.5 ? `<p class="bag-save">${icon("star", 16)} ${t("bagsSaving", { usd: usd(saving) })}</p>` : ""}
    ${known && plan.unknown.length ? `<p class="muted small">${t("bagsTotalPartial")}</p>` : ""}</section>`;
  // What to buy on each flight.
  const legCards = plan.legs.map((l) => {
    const p = l.policy;
    const head = `<h3 class="sub-h">${esc(l.leg.label)} <small class="muted">${esc(p?.name ?? l.leg.airline)} · ${shortDate(l.leg.date)}</small></h3>`;
    // A flight with a stop: one ticket, so the bag is bought once, under the main airline's rules.
    const via = (l.leg.stops ?? 0) > 0 ? `<p class="muted small">${t("bagsVia", { airlines: esc([...new Set(l.leg.airlines ?? [l.leg.airline])].join(", ")) })}</p>` : "";
    if (!p) return `<div class="bag-leg">${head}<p class="muted">${t("bagsUnknown", { airline: esc(l.leg.airline) })}</p>${via}</div>`;
    const age = ageDays(p, todayIso());
    const rows = l.buys.filter((b) => b.options.length).map((b) => `<li><span>${esc(unitLabel(plan.units.find((u) => u.name === b.unit)!, share))}</span><b>${b.options.map((o) => kgList(o.bags)).join(" + ")}</b><span class="price">${range(b.min, b.max)}</span></li>`).join("");
    const trolley = l.trolleys && p.trolley ? `<li><span>${esc(p.trolley[lang])} × ${l.trolleys}</span><b></b><span class="price">${range(l.trolleyRange?.min ?? 0, l.trolleyRange?.max ?? null)}</span></li>` : "";
    return `<div class="bag-leg">${head}${via}
      <ul class="bag-list">${rows || `<li><span>${t("bagsNone")}</span><b></b><span class="price"></span></li>`}${trolley}</ul>
      <p class="bag-sum"><span>${t("bagsLeg")}</span><b>${range(l.min, l.max)}</b></p>
      <p class="muted small">${icon("check", 14)} ${t("bagsFree")}: ${esc(p.free[lang])}</p>
      ${l.included ? `<p class="muted small">${t("bagsIncluded")}</p>` : ""}
      ${p.notes[lang].length ? `<ul class="bag-notes">${p.notes[lang].map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      <p class="bag-src small">${p.dynamic ? `<span class="tag">${t("bagsDynamic")}</span>` : ""}${age > 30 ? `<span class="tag warn">${t("bagsOld")}</span>` : ""}${p.status !== "reviewed" ? `<span class="tag">${t(p.status === "press" ? "bagsPress" : "bagsSecondary")}</span>` : ""}
        <a href="#" data-url="${esc(p.priceSource ?? p.source)}">${t("bagsSource")}</a> · ${t("bagsChecked", { date: shortDate(p.checkedAt) })}</p></div>`;
  }).join("");
  const key = JSON.stringify([tr.id, legs, list, share, state.bagData.version]);
  const ai = state.bagAi && state.bagAi.key === key ? state.bagAi : null;
  const aiCard = `<section class="card" id="sec-bags-ai">
    ${ai?.text ? `<div class="bubble">${icon("spark", 18)}<p>${esc(ai.text)}</p></div>` : ""}
    ${ai?.error ? `<p class="error">${esc(ai.error)}</p>` : ""}
    ${!known ? "" : canAi() ? `<button class="ghost" id="bags-ai" ${ai?.busy ? "disabled" : ""}>${icon("spark", 16)} ${ai?.busy ? t("bagsAiBusy") : t("bagsAi")}</button>` : `<p class="muted small">${t("bagsAiLocked")}</p>`}
    <p class="muted small">${t("bagsFinal")}</p></section>`;
  return who + take + `<section class="card" id="sec-bags"><h2>${t("bagsPerFlight")}</h2>${legCards}</section>` + aiCard;
}

async function explainBags() {
  const tr = trip();
  const legs = bagLegs(), { list, share } = bagTravellers();
  const key = JSON.stringify([tr.id, legs, list, share, state.bagData.version]);
  state.bagAi = { tripId: tr.id, key, busy: true, text: "", error: "" };
  render();
  try {
    const ctx = bagsContext(holiday(legs, list, share), getLang());
    const { system, user } = bagsPrompt(ctx, getLang());
    const answer = await askModel(nativeHttp, await aiConfig(), system, user);
    const grounded = groundedText(answer, ctx);
    const text = grounded && getLang() === "he" ? heAgree(grounded) : grounded;
    state.bagAi = { ...state.bagAi, busy: false, text: text ?? "", error: text ? "" : t("bagsAiUngrounded") };
    logEvent("ai", `Bags explained${text ? "" : " (answer not shown: numbers not in the data)"}: ${[...new Set(legs.map((l) => l.airline))].join(" / ")}`);
  } catch (e) {
    state.bagAi = { ...state.bagAi!, busy: false, error: t(("aiErr_" + (e instanceof AiError ? e.kind : "http")) as "aiErr_http", { detail: e instanceof Error ? e.message.slice(0, 120) : String(e), n: e instanceof AiError ? e.detail : "" }) };
  }
  render();
}

function bindBags() {
  const tr = trip();
  const save = (f: (b: { kg: number[]; trolley: boolean[]; share: boolean }) => { kg: number[]; trolley: boolean[]; share: boolean }) => {
    const { list, share } = bagTravellers();
    tr.x = { ...tr.x, bags: f({ kg: list.map((x) => x.kg), trolley: list.map((x) => x.trolley), share }) };
    persist();
    render();
  };
  document.querySelectorAll<HTMLInputElement>("[data-bag-kg]").forEach((el) => (el.onchange = () => save((b) => {
    const kg = [...b.kg];
    kg[Number(el.dataset.bagKg)] = Math.max(0, Math.min(96, Math.round(Number(el.value) || 0)));
    return { ...b, kg };
  })));
  document.querySelectorAll<HTMLInputElement>("[data-bag-trolley]").forEach((el) => (el.onchange = () => save((b) => {
    const trolley = [...b.trolley];
    trolley[Number(el.dataset.bagTrolley)] = el.checked;
    return { ...b, trolley };
  })));
  const share = document.getElementById("bag-share") as HTMLInputElement | null;
  if (share) share.onchange = () => save((b) => ({ ...b, share: share.checked }));
  const ai = document.getElementById("bags-ai");
  if (ai) ai.onclick = () => void explainBags();
}

/** The newest baggage rules: data/bags.json on main, refreshed weekly and approved by the admin,
 * reaches the app without a new version (the bundled copy is used when it is newer or offline). */
const BAGS_URL = "https://raw.githubusercontent.com/adibend/trip-flights-app/main/data/bags.json";
async function loadBags() {
  try {
    const r = await fetch(BAGS_URL, { cache: "no-cache" });
    if (r.ok) state.bagData = newer(state.bagData, (await r.json()) as BagData);
  } catch {
    /* keep the bundled rules */
  }
}

/** Price-drop emails for this trip: checked on the server 1, 2 or 3 times a day, sent to the user's email. */
function emailCard(): string {
  const x = trip().x;
  const p = state.profile;
  const on = !!x.emailAlerts;
  const n = x.emailPerDay ?? 2;
  const gate = !p ? `<p class="muted small">${t("emSignIn")}</p><button class="link" data-open-account>${t("signIn")}</button>`
    : p.status === "blocked" ? `<p class="error">${t("acctBlocked")}</p>`
    : p.status !== "active" && !isAdmin() ? `<p class="pending-note">${icon("bell", 18)}<span>${t("emPending")}</span></p>` : "";
  return `<section class="card" id="sec-email">
    <label class="toggle-row"><input type="checkbox" id="em-on" ${on ? "checked" : ""} ${p ? "" : "disabled"}><span class="switch" aria-hidden="true"></span><span><b>${t("emTitle")}</b><small>${p ? t("emTo", { email: esc(p.email) }) : t("emHint")}</small></span></label>
    ${on ? `<div class="em-times"><span>${t("emHowOften")}</span><div class="seg big">${[1, 2, 3].map((k) => `<button data-em-n="${k}" class="${k === n ? "on" : ""}">${t(k === 1 ? "emOnce" : k === 2 ? "emTwice" : "emThrice")}</button>`).join("")}</div><p class="muted small">${t(n === 1 ? "emWhen1" : n === 2 ? "emWhen2" : "emWhen3")}</p></div>` : ""}
    ${gate}
  </section>`;
}

function settingsBlock(): string {
  return `<div class="acct-settings">
    <h3 class="sub-h">${t("acctSettings")}</h3>
    <label class="set-row"><span>${t("currency")}</span><select id="cur" aria-label="${t("currency")}">${CURRENCIES.map((c) => `<option ${c === getCurrency() ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <div class="set-row"><span>${t("acctLanguage")}</span><button class="ghost" id="lang">${getLang() === "he" ? "English" : "עברית"}</button></div>
    <div class="set-row"><span>${t("tourStart")}</span><button class="ghost" id="tour-start-acct">${t("tourGo")}</button></div>
  </div>`;
}

// ---------------------------------------------------------------- render
function render() {
  const app = document.getElementById("app")!;
  // A redraw while the user types (a sync or a search finishing) must not take the text box away:
  // keep the focused box's text, cursor and focus, so the keyboard and its delete key keep working.
  const typing = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  const kept = typing && typing.id && (typing.tagName === "TEXTAREA" || (typing.tagName === "INPUT" && /^(text|search|email|number|)$/.test((typing as HTMLInputElement).type)))
    ? { id: typing.id, value: typing.value, start: typing.selectionStart, end: typing.selectionEnd } : null;
  const scr = state.screen;
  const home = scr === "home";
  const inTrip = scr === "trip";
  if (scr === "wizard" && !wiz) state.screen = "home";
  if (inTrip && state.tab === "setup") state.settingsOpen = true;
  const main = adminScreen() ? adminView()
    : state.screen === "wizard" ? wizardView()
    : home ? startView() + footer()
    : tripScreen() + (state.tab === "setup" ? footer() : "");
  app.innerHTML = `
  ${home || adminScreen() ? `<header class="hero">${topBar()}</header>` : inTrip ? tripHeader() : ""}
  ${state.update ? `<div class="update"><span>${t("updateAvail", { n: state.update.version })}</span><button class="book" data-url="${esc(state.update.apkUrl)}">${t("updateNow")}</button></div>` : ""}
  ${state.accountOpen ? accountCard() : ""}
  ${state.fb.open ? feedbackCard() : ""}
  <main class="screen screen-${state.screen}">${main}</main>
  ${inTrip && state.tab === "flights" ? "" : progressHtml(true)}
  ${inTrip ? tabBar() : ""}
  <div class="tip" id="tip" hidden></div>
  ${state.tour != null ? tourCard(state.tour) : ""}
`;
  bind();
  bindHelp();
  bindStart();
  bindPlaceSuggest();
  showDates();
  if (kept) {
    const again = document.getElementById(kept.id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (again && again !== document.activeElement) {
      if (again.value !== kept.value) {
        again.value = kept.value;
        again.dispatchEvent(new Event("input", { bubbles: true }));
      }
      again.focus({ preventScroll: true });
      try {
        again.setSelectionRange(kept.start, kept.end);
      } catch {
        /* number boxes have no cursor */
      }
    }
  }
  // Every redraw keeps the tour's highlight; the page only scrolls when the step changes.
  if (state.tour != null) {
    highlight(state.tour, tourScrolled !== state.tour);
    tourScrolled = state.tour;
  }
}

// ---------------------------------------------------------------- guided tour and feedback
let tourScrolled: number | null = null;
function showTourStep(i: number) {
  if (i < 0 || i >= TOUR.length) {
    state.tour = null;
    store.set("tourSeen", true);
    document.querySelectorAll(".tour-hi").forEach((e) => e.classList.remove("tour-hi"));
    render();
    return;
  }
  const step = TOUR[i];
  state.tour = i;
  state.accountOpen = false;
  if (step.screen === "home") state.screen = "home";
  else {
    state.screen = "trip";
    state.tab = step.screen;
  }
  render();
}

function feedbackCard(): string {
  const f = state.fb;
  return `<section class="card fb-card" id="sec-feedback">
    <h2>${t("fbTitle")}</h2>
    ${state.profile ? `<textarea id="fb-text" rows="4" dir="auto" maxlength="2000" placeholder="${esc(t("fbHint"))}">${esc(f.text)}</textarea>
    ${f.error ? `<p class="error">${esc(f.error)}</p>` : ""}${f.note ? `<p class="ok">${esc(f.note)}</p>` : ""}
    <div class="row-btns"><button class="primary" id="fb-send" ${f.busy ? "disabled" : ""}>${t("fbSend")}</button><button class="ghost" id="fb-cancel">${t("fbCancel")}</button></div>`
    : `<p class="muted">${t("fbSignIn")}</p><div class="row-btns"><button class="primary" id="fb-signin">${t("account")}</button><button class="ghost" id="fb-cancel">${t("fbCancel")}</button></div>`}
  </section>`;
}

async function sendFeedback() {
  const text = state.fb.text.trim();
  if (!text) return;
  state.fb.busy = true;
  state.fb.error = "";
  render();
  try {
    const where = `${state.screen}${state.screen === "trip" ? "/" + state.tab : ""}`;
    logEvent("feedback", `[${VERSION} ${isNative() ? "android" : "web"} ${where}] ${text}`.slice(0, 500));
    if (AI_URL && !workbench()) {
      const token = await (await cloud()).idToken();
      const r = await fetch(`${AI_URL.replace(/\/$/, "")}/feedback`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ text, where, version: VERSION, build: BUILD, platform: isNative() ? "android" : navigator.userAgent.slice(0, 160) }),
      });
      if (!r.ok) throw new Error(`feedback ${r.status}`);
    }
    state.fb = { open: true, text: "", busy: false, note: t("fbThanks"), error: "" };
  } catch {
    state.fb.busy = false;
    state.fb.error = t("fbFailed");
  }
  render();
}

function bindHelp() {
  const on = (id: string, fn: () => void) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  on("tour-start", () => showTourStep(0));
  on("tour-start-acct", () => showTourStep(0));
  on("tour-next", () => showTourStep((state.tour ?? 0) + 1));
  on("tour-back", () => showTourStep((state.tour ?? 0) - 1));
  on("tour-skip", () => showTourStep(-1));
  const openFeedback = () => {
    state.fb = { open: true, text: state.fb.text, busy: false, note: "", error: "" };
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
    document.getElementById("fb-text")?.focus();
  };
  on("feedback", openFeedback);
  on("feedback-top", openFeedback);
  on("fb-cancel", () => {
    state.fb.open = false;
    render();
  });
  on("fb-signin", () => {
    state.fb.open = false;
    state.accountOpen = true;
    render();
  });
  on("fb-send", () => void sendFeedback());
  const ta = document.getElementById("fb-text") as HTMLTextAreaElement | null;
  if (ta) ta.oninput = () => {
    state.fb.text = ta.value;
    state.fb.note = "";
  };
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
  const dest = places(x.multi.dest);
  return dest ? `${x.multi.groups.map((g) => g.name).join(" + ")}${arrow()}${dest}` : t("title");
}

function subtitle(): string {
  const tr = trip();
  if (tr.kind === "simple") {
    const s = tr.simple;
    if (!codeList(s.to).length) return t("setupHint");
    const span = (a: string, b: string) => (a === b ? shortDate(a) : ltr(`${shortDate(a)}–${shortDate(b)}`));
    const dates = s.oneWay ? `${span(s.departFrom, s.departTo)} · ${t("oneWay")}` : s.departFrom === s.departTo && s.returnFrom === s.returnTo ? ltr(`${shortDate(s.departFrom)}–${shortDate(s.returnFrom)}`) : `${span(s.departFrom, s.departTo)} · ${t("back")} ${span(s.returnFrom, s.returnTo)}`;
    return `${dates} · ${travellers(s.pax)}`;
  }
  const m = M();
  return `${shortDate(m.meetFrom)}.${m.meetFrom.slice(2, 4)} – ${shortDate(m.returnTo)}.${m.returnTo.slice(2, 4)} · ${m.groups.length} ${t("groups")} · ${travellers(totalPax(m))}${m.destEvent ? ` · ${m.destEvent}` : ""}`;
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
  return `${places(M().groups.map((g) => g.home).join(","))}${arrow()}${t("stopover")}${arrow()}${places(M().dest)}`;
}

const placeInput = (key: string, label: string, list: string, cls = "") =>
  `<label class="field place-field ${cls}"><span>${label}</span><input type="text" data-place="${key}" value="${esc(placeValue(list))}" placeholder="${t("placeHint")}" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false"><ul class="start-sugg place-sugg" role="listbox" hidden></ul></label>`;

/** The part being typed in a place box: after the last comma outside parentheses. */
function lastPlacePart(v: string): number {
  let depth = 0, cut = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === "(") depth++;
    else if (v[i] === ")") depth = Math.max(0, depth - 1);
    else if (v[i] === "," && depth === 0) cut = i + 1;
  }
  return cut;
}

/**
 * Every place box (trip settings, the wizard): matches appear under it as you type, and a tap puts
 * the place in (a box can hold several places, separated by commas; a tap replaces the one being typed).
 */
function bindPlaceSuggest() {
  document.querySelectorAll<HTMLInputElement>("input[data-place]").forEach((inp) => {
    const list = inp.parentElement?.querySelector<HTMLUListElement>(".place-sugg");
    if (!list) return;
    const hide = () => {
      list.hidden = true;
      inp.setAttribute("aria-expanded", "false");
    };
    const show = () => {
      const cut = lastPlacePart(inp.value);
      const found = suggestPlaces(inp.value.slice(cut), getLang());
      list.innerHTML = found.map((f) => `<li role="option"><button type="button" data-label="${esc(f.label)}">${icon("pin", 16)}<span>${esc(f.label)}</span></button></li>`).join("");
      list.hidden = !found.length;
      inp.setAttribute("aria-expanded", String(found.length > 0));
      list.querySelectorAll<HTMLButtonElement>("[data-label]").forEach((b) => {
        const pick = (e: Event) => {
          e.preventDefault();
          const before = inp.value.slice(0, lastPlacePart(inp.value)).trim();
          inp.value = `${before ? `${before.replace(/,?$/, ",")} ` : ""}${b.dataset.label}`;
          hide();
          inp.dispatchEvent(new Event("change", { bubbles: true }));
          inp.focus();
        };
        b.onpointerdown = pick;
        b.onclick = pick;
      });
    };
    inp.addEventListener("input", show);
    inp.addEventListener("blur", () => setTimeout(hide, 150));
  });
}

function rulesForm(): string {
  const r = trip().rules;
  return `<h3 class="sub-h">${t("rules")}</h3><div class="form">
    <label class="field check wide"><input type="checkbox" id="r-direct" ${r.directOnly ? "checked" : ""}> ${t("directOnly")}</label>
    <label class="field"><span>${t("maxStops")}</span><input type="number" inputmode="numeric" min="0" max="3" id="r-stops" value="${r.directOnly ? 0 : r.maxStops}" ${r.directOnly ? "disabled" : ""}></label>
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
  <p class="muted small">${trip().history.length ? "" : `<b>${t("datesExample")}</b> `}${t("datesHint")}</p>`;
}

function groupForm(): string {
  const m = state.draftMulti ?? M();
  const g = (gr: Group, i: number) => {
    const f = (k: keyof Group, label: string, type = "text", extra = "") =>
      `<label class="field"><span>${label}</span><input type="${type}" data-g="${gr.id}:${k}" value="${esc(String(gr[k]))}" ${extra}></label>`;
    return `<div class="group-card">
      <div class="row-head"><b>${t("groupN", { n: i + 1 })}</b>${m.groups.length > 1 ? `<button class="link danger" data-rm-group="${gr.id}">${t("removeGroup")}</button>` : ""}</div>
      <div class="form">
        ${f("name", t("gName"))}
        ${f("adults", t("gAdults"), "number", 'inputmode="numeric" min="0" max="9"')}
        <label class="field wide"><span>${t("gChildren")}</span><input type="text" inputmode="numeric" data-g="${gr.id}:childAges" value="${esc(gr.childAges.join(", "))}" placeholder="${t("gChildrenHint")}"></label>
        ${placeInput(`g:${gr.id}:home`, t("gHome"), gr.home, "wide")}
        ${placeInput(`g:${gr.id}:via`, t("gVia"), gr.via, "wide")}
        ${f("viaDate", t("gViaDate"), "date")}
        <span></span>
        ${f("viaEvent", t("gViaEvent"))}
        ${f("viaEventDate", t("gViaEventDate"), "date")}
      </div></div>`;
  };
  const d = (k: keyof MultiTrip, label: string, type = "date") =>
    `<label class="field"><span>${label}</span><input type="${type}" data-m="${k}" value="${esc(String(m[k]))}"></label>`;
  const n = (k: keyof MultiTrip, label: string) =>
    `<label class="field"><span>${label}</span><input type="number" inputmode="numeric" min="0" max="7" data-m="${k}" value="${m[k]}"></label>`;
  const hubs = BUILTIN_HUBS.map((h) => `<label class="chip"><input type="checkbox" data-hub="${h.airports[0]}" ${m.hubs.includes(h.airports[0]) ? "checked" : ""}> ${esc(cityName(h))}</label>`).join("");
  return `${m.groups.map(g).join("")}
  <button class="link" id="add-group">+ ${t("addGroup")}</button>
  <h3 class="sub-h">${t("together")}</h3>
  <div class="form">
    ${placeInput("m:dest", t("fDest"), m.dest, "wide")}
    ${d("meetFrom", t("fMeetFrom"))}
    ${d("meetTo", t("fMeetTo"))}
    ${n("meetDaysMin", t("fMeetMin"))}
    ${n("meetDaysMax", t("fMeetMax"))}
    ${d("destBy", t("fCljBy"), "datetime-local")}
    ${d("destEvent", t("fDestEvent"), "text")}
    ${d("returnFrom", t("fReturnFrom"))}
    ${d("returnTo", t("fReturnTo"))}
  </div>
  <h3 class="sub-h">${t("fCities")}</h3>
  <div class="chips">${hubs}</div>
  <div class="form">${placeInput("m:extraHubs", t("fExtra"), m.extraHubs, "wide")}
    <label class="field check wide"><input type="checkbox" data-mb="autoHubs" ${m.autoHubs ? "checked" : ""}> ${t("autoHubs")}</label>
    <label class="field check wide"><input type="checkbox" data-mb="hubDirect" ${m.hubDirect ? "checked" : ""}> ${t("hubDirect")}</label></div>`;
}

/** Reads the meeting-city form (also used before adding/removing a group, so typing isn't lost). */
function readMulti(): MultiTrip {
  const base = state.draftMulti ?? M();
  const next: MultiTrip = { ...base, groups: base.groups.map((g) => ({ ...g, childAges: [...g.childAges] })), hubs: [] };
  document.querySelectorAll<HTMLInputElement>("[data-g]").forEach((inp) => {
    const [id, k] = inp.dataset.g!.split(":");
    const g = next.groups.find((x) => x.id === id);
    if (!g) return;
    if (k === "adults") g.adults = Number(inp.value) || 0;
    else if (k === "childAges") g.childAges = inp.value.split(/[\s,;]+/).filter(Boolean).map(Number).filter((n) => !Number.isNaN(n));
    else (g as any)[k] = inp.value;
  });
  document.querySelectorAll<HTMLInputElement>("[data-place^='g:']").forEach((inp) => {
    const [, id, k] = inp.dataset.place!.split(":");
    const g = next.groups.find((x) => x.id === id);
    if (g) (g as any)[k] = parsePlaces(inp.value).join(",");
  });
  document.querySelectorAll<HTMLInputElement>("[data-m]").forEach((inp) => {
    const k = inp.dataset.m as keyof MultiTrip;
    (next as any)[k] = inp.type === "number" ? Number(inp.value) : inp.value;
  });
  document.querySelectorAll<HTMLInputElement>("[data-mb]").forEach((inp) => ((next as any)[inp.dataset.mb!] = inp.checked));
  document.querySelectorAll<HTMLInputElement>("[data-hub]").forEach((c) => c.checked && next.hubs.push(c.dataset.hub!));
  next.dest = readPlace("m:dest") ?? next.dest;
  next.extraHubs = readPlace("m:extraHubs") ?? next.extraHubs;
  if (next.meetDaysMax < next.meetDaysMin) next.meetDaysMax = next.meetDaysMin;
  if (next.returnTo < next.returnFrom) next.returnTo = next.returnFrom;
  return next;
}

/** Turns a trip saved by older versions (two fixed groups) into the groups model. */
function fromOldSettings(o: TripSettings): MultiTrip {
  const base = defaultMulti();
  return {
    ...base,
    groups: [
      newGroup(1, { name: "Group 1", adults: o.hubPax, home: o.home, via: o.hub, viaDate: o.hubOutDate, viaEvent: o.hubEventName, viaEventDate: o.hubEventDate }),
      ...(o.homePax > 0 ? [newGroup(2, { name: "Group 2", adults: o.homePax, home: o.home })] : []),
    ],
    dest: o.dest, meetFrom: o.meetFrom, meetTo: o.meetTo, meetDaysMin: o.meetDaysMin, meetDaysMax: o.meetDaysMax,
    destBy: o.destBy, returnFrom: o.returnDate, returnTo: o.returnDate, hubs: o.stopovers, extraHubs: o.extraStopovers, destEvent: o.destEventName,
  };
}

// ---------------------------------------------------------------- simple trip view
function simpleView(): string {
  const tr = trip();
  const s = tr.simple;
  const res = tr.simpleSaved;
  const combos = res ? bestCombos(res.outbound, res.inbound, s.oneWay) : [];
  const more = `
  ${res ? `<section class="card"><h2>${t("byDate")}</h2>${dateBars(res)}</section>` : ""}
  ${combos.length ? `<section class="card"><h2>${s.oneWay ? t("bestFlights") : t("bestCombos")}</h2>
    ${combos.map(comboCard).join("")}</section>` : ""}
  ${res ? `<section class="card"><h2>${t("allOptions")}</h2>${optionsList(t("outbound"), topOffers(res.outbound, 8))}${s.oneWay ? "" : optionsList(t("inbound"), topOffers(res.inbound, 8))}</section>` : ""}
  ${codeList(s.to).length ? `<section class="card"><h2>${t("checkSites")}</h2>${siteLinks()}</section>` : ""}`;
  return `
  ${res && !combos.length ? noDirectCard(res) : ""}
  ${res ? optionsCard(threeChoices(res.outbound, res.inbound, s.oneWay)) : ""}
  ${moreBlock(more, t("moreSimple"))}`;
}

/** Nothing matched the rules: say what was found just outside them, with one tap to use it. */
function noDirectCard(res: SimpleSaved): string {
  const tr = trip();
  const fb = res.fallback;
  const to = places(tr.simple.to);
  const a = noFlightsAnswer(fb, tr.rules.directOnly);
  const stops = a.stops && fb
    ? `<div class="alt-row stack"><div><b>${t("fbStops", { n: fb.stops.count, price: usd(fb.stops.best!) })}</b></div>
       <button class="primary" id="fb-stops">${t("fbShowStops")}</button></div>` : "";
  const near = a.nearby && fb
    ? `<h3 class="sub-h">${t(tr.rules.directOnly ? "fbNearbyDirect" : "fbNearby")}</h3>${fb.nearby.map((n) => `<div class="alt-row"><div><b>${esc(place(n.code))} (${n.code})</b>
       <small class="muted">${t("fbKm", { km: n.km, to })}</small></div><span class="price">${usd(n.best)}</span>
       <button class="ghost" data-near="${n.code}">${t("fbAdd")}</button></div>`).join("")}` : "";
  const note = a.note ? `<p class="muted" id="fb-note">${t(a.note, { src: (fb?.refused ?? []).join(", ") })}</p>
    ${a.note !== "fbNothing" ? `<button class="ghost" id="fb-again">${t("fbAgain")}</button>` : ""}` : "";
  return `<section class="card" id="sec-nodirect"><h2>${t(a.title, { to })}</h2>${stops}${near}${note}
    ${codeList(tr.simple.to).length ? `<p class="muted small">${t("fbSites")}</p>${siteLinks()}` : ""}</section>`;
}

function optionsCard(choices: Choice[]): string {
  if (!choices.length) return "";
  const base = choices[0].combo.total;
  const tagText = { cheapest: t("optCheapest"), direct: t("optDirect"), alt: t("optOtherDates") };
  const leg = (o: Offer, label: string) => flightRow(o, label);
  return `<section class="card" id="sec-flights"><div class="row-head"><h2>${t("threeOptions")}</h2><button class="link" id="share">${t("share")}</button></div>
    <div class="opts">${choices.map((c, i) => `<div class="opt ${i === 0 ? "best" : ""}">
      <div class="opt-head"><span class="opt-n">${i + 1}</span><span class="opt-tag">${tagText[c.tag]}</span><b>${usd(c.combo.total)}</b></div>
      ${i ? `<p class="muted small">${t("moreThan", { d: usd(c.combo.total - base) })}</p>` : ""}
      ${leg(c.combo.out, t("outbound"))}${c.combo.back ? leg(c.combo.back, t("inbound")) : ""}</div>`).join("")}</div></section>`;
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

// ---------------------------------------------------------------- multi-group trip view
interface Row {
  key: string;
  name: string;
  total: number;
  recorded: boolean;
  note?: string;
  plan?: Plan;
}

const placesOf = (codes: string[]) => [...new Set(codes.map(place))].join("/");
const allGroups = (l: PlanLeg) => l.groups.length === M().groups.length && M().groups.length > 1;
/** A flight as travel apps show it: times and codes on a route line, stops in the middle, then airline and price. */
function flightRow(o: Offer, label: string, price = false): string {
  const end = (time: string | undefined, code: string) => `<div class="f-end"><b>${time ?? ""}</b><span>${esc(code)}</span></div>`;
  return `<div class="opt-leg flight">
    <div class="f-top"><span class="f-who">${esc(label)}</span><span class="f-date">${weekday(o.depDate)} ${shortDate(o.depDate)}</span></div>
    <div class="f-row">${end(o.depTime, o.from)}<div class="f-path ${o.stops ? "stops" : ""}"><i></i><span>${o.stops ? t("stopsN", { n: o.stops }) : t("stops0")}</span></div>${end(o.arrTime, o.to)}</div>
    <div class="f-foot"><span class="f-air">${esc(o.airlines.join(" / "))}</span>${price ? `<b class="f-price">${usd(o.totalUsd)}</b>` : ""}<button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button></div>
  </div>`;
}

/** One line for a tap/hover tip: who flies where, when, with whom, stops and price. */
const legTip = (l: PlanLeg) => {
  const o = l.offer!;
  return `${legName(l)} · ${shortDate(o.depDate)}${o.depTime ? " " + o.depTime : ""} · ${o.airlines.join("/")} · ${o.stops ? t("stopsN", { n: o.stops }) : t("stops0")} · ${usd(o.totalUsd)}`;
};
const legName = (l: PlanLeg) => `${allGroups(l) ? t("everyone") : l.groups.join(" + ")}: ${placesOf(l.from)}${arrow()}${placesOf(l.to)}`;
const KIND_LABEL = (k: LegKind) => t(({ via: "kindVia", toHub: "kindToHub", toDest: "kindToDest", home: "kindHome" } as const)[k]);

/** The recorded 13.12 totals only describe the reference London + UNTOLD trip. */
function isReference(m: MultiTrip): boolean {
  return codeList(m.dest).join() === "CLJ" && m.groups.length === 2 && m.groups[0].viaDate === "2027-07-29" && m.returnFrom === "2027-08-09" && totalPax(m) === 5;
}

function rows(): Row[] {
  const out: Row[] = [];
  for (const p of trip().multiSaved?.plans ?? []) {
    if (!p.complete) continue;
    out.push({ key: "p-" + p.hub.en, name: cityName(p.hub), total: p.total, recorded: false, plan: p });
  }
  if (isReference(M()))
    for (const r of RECORDED) out.push({ key: "r-" + r.en, name: cityName(r), total: r.totalUsd, recorded: true, note: getLang() === "he" ? r.noteHe : r.noteEn });
  return out.sort((a, b) => a.total - b.total);
}

function groupView(): string {
  const tr = trip();
  const all = rows();
  const res = tr.multiSaved;
  return `
  ${mapCard()}
  ${groupOptions(all)}
  <section class="card">
    <h2>${t("timeline")}</h2>
    ${timeline(res?.plans.find((p) => p.complete) ?? null)}
  </section>
  ${aiCard()}
  ${moreBlock(`<section class="card viz-root">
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
  </section>
  ${rejectedCard()}`, t("moreGroup"))}`;
}

function groupOptions(all: Row[]): string {
  const top = all.filter((r) => r.plan).slice(0, 3);
  if (!top.length) return "";
  const base = top[0].total;
  return `<section class="card" id="sec-flights"><h2>${t("threeOptions")}</h2><div class="opts">${top.map((r, i) => `<div class="opt ${i === 0 ? "best" : ""}">
    <div class="opt-head"><span class="opt-n">${i + 1}</span><span class="opt-tag">${t("stopoverIn", { city: esc(r.name) })}${isAiHub(r.plan!.hub.airports) ? ` <span class="ai-badge">AI</span>` : ""}</span><b>${usd(r.total)}</b></div>
    ${i ? `<p class="muted small">${t("moreThan", { d: usd(r.total - base) })}</p>` : ""}
    ${r.plan!.legs.filter((l) => l.offer).map((l) => flightRow(l.offer!, legName(l), true)).join("")}</div>`).join("")}</div></section>`;
}

/** Route map of the three best alternatives, one color each, with their totals and check time. */
function mapCard(): string {
  const res = trip().multiSaved;
  const top = (res?.plans ?? []).filter((p) => p.complete).slice(0, 3);
  const m = M();
  const routes: MapRoute[] = [];
  const marks: MapPlace[] = [];
  const mark = (codes: string[]) => codes.slice(0, 1).forEach((c) => marks.push({ code: c, label: place(c) }));
  if (top.length) {
    top.forEach((p, i) => p.legs.forEach((l) => {
      if (!l.offer) return;
      routes.push({ from: l.offer.from, to: l.offer.to, slot: i + 1, dashed: l.kind === "home", tip: `${cityName(p.hub)}: ${legTip(l)}` });
      mark([l.offer.from]);
      mark([l.offer.to]);
    }));
  } else {
    // Before any search: the plan's shape through the chosen hubs.
    const hubs = hubsFor(m).slice(0, 3);
    hubs.forEach((h, i) => m.groups.forEach((g) => {
      const home = codeList(g.home)[0], via = codeList(g.via)[0], dest = codeList(m.dest)[0];
      if (via) routes.push({ from: home, to: via, slot: i + 1 });
      routes.push({ from: via ?? home, to: h.airports[0], slot: i + 1 });
      routes.push({ from: h.airports[0], to: dest, slot: i + 1 });
      routes.push({ from: dest, to: home, slot: i + 1, dashed: true });
      [home, via, h.airports[0], dest].filter(Boolean).forEach((c) => mark([c!]));
    }));
  }
  const svg = routeMap(routes, marks);
  if (!svg) return "";
  const legend = top.length
    ? top.map((p, i) => `<span class="key"><i class="sw s${i + 1}"></i>${esc(cityName(p.hub))} ${usd(p.total)}</span>`).join("")
    : hubsFor(m).slice(0, 3).map((h, i) => `<span class="key"><i class="sw s${i + 1}"></i>${esc(cityName(h))}</span>`).join("");
  return `<section class="card"><h2>${t("routeMap")}</h2><div class="legend">${legend}<span class="key"><i class="dash"></i>${t("kindHome")}</span></div>${svg}
    <p class="muted small">${res ? `${t("checked")} ${fmtTime(res.time)}` : t("mapPlanned")}</p></section>`;
}

function timeline(p: Plan | null): string {
  const m = M();
  const city = p ? cityName(p.hub) : t("stopover");
  const legOf = (kind: LegKind, gName?: string) => p?.legs.find((l) => l.kind === kind && (!gName || l.groups.includes(gName)))?.offer;
  const legFull = (kind: LegKind, gName?: string) => p?.legs.find((l) => l.kind === kind && l.offer && (!gName || l.groups.includes(gName)));
  const tipOf = (kind: LegKind, gName?: string) => { const l = legFull(kind, gName); return l ? legTip(l) : ""; };
  const firstVia = m.groups.map((g) => g.viaDate).filter(Boolean).sort()[0];
  const startIso = addDays(firstVia && firstVia < m.meetFrom ? firstVia : m.meetFrom, -1), endIso = addDays(m.returnTo, 1);
  const start = Date.parse(startIso), end = Date.parse(endIso);
  const rtl = getLang() === "he";
  const W = 340, x0 = 14, x1 = W - 14, laneH = 76;
  const x = (iso: string) => {
    const f = Math.min(1, Math.max(0, (Date.parse(iso) - start) / (end - start)));
    return rtl ? x1 - f * (x1 - x0) : x0 + f * (x1 - x0);
  };
  const inRange = (iso: string) => !!iso && iso > startIso && iso < endIso;
  const meetMid = m.meetFrom;
  type Stop = [iso: string, label: string, tip: string];
  const lanes = m.groups.map((g, i) => {
    const stops: Stop[] = [];
    if (codeList(g.via).length) {
      stops.push([legOf("via", g.name)?.depDate ?? g.viaDate, placesOf(codeList(g.via)), tipOf("via", g.name)]);
      if (g.viaEvent && inRange(g.viaEventDate)) stops.push([g.viaEventDate, g.viaEvent, `${g.viaEvent} · ${shortDate(g.viaEventDate)}`]);
    }
    stops.push([legOf("toHub", g.name)?.depDate ?? meetMid, city, tipOf("toHub", g.name)]);
    return { y: 34 + i * laneH, name: `${g.name} (${paxOf(g)})`, stops };
  });
  const yAll = 34 + m.groups.length * laneH;
  const destDay = legOf("toDest")?.depDate ?? m.destBy.slice(0, 10);
  const homeDay = legOf("home")?.depDate ?? m.returnFrom;
  const allStops: Stop[] = [[destDay, placesOf(codeList(m.dest)), tipOf("toDest")]];
  if (m.destEvent) allStops.push([m.destBy.slice(0, 10), m.destEvent, `${m.destEvent} · ${shortDate(m.destBy.slice(0, 10))}`]);
  allStops.push([homeDay, t("home"), tipOf("home")]);
  // "Everyone" is the groups together, so show the sum: 7 = 2 + 5.
  const sum = m.groups.length > 1 ? ` = ${m.groups.map((g) => paxOf(g)).join(" + ")}` : "";
  lanes.push({ y: yAll, name: `${t("everyone")} (${totalPax(m)}${sum})`, stops: allStops });
  const H = yAll + 76;
  const span = Math.max(1, Math.round((end - start) / 86_400_000));
  const step = Math.max(1, Math.ceil(span / 5));
  const ticks: string[] = [];
  for (let k = 1; k < span; k += step) ticks.push(addDays(startIso, k));
  const stayFrom = m.destBy.slice(0, 10);
  const band = `<rect x="${Math.min(x(stayFrom), x(homeDay))}" y="${yAll - 16}" width="${Math.abs(x(homeDay) - x(stayFrom))}" height="32" rx="6" class="band"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="timeline" direction="ltr" role="img" aria-label="${t("timeline")}">
    ${band}
    ${lanes.map((ln) => `<text x="${rtl ? x1 : x0}" y="${ln.y - 14}" class="lane" direction="${rtl ? "rtl" : "ltr"}" text-anchor="start">${esc(ln.name)}</text>
      <line x1="${x0}" x2="${x1}" y1="${ln.y}" y2="${ln.y}" class="track"/>
      ${ln.stops.map(([iso, label, tip], i) => `<circle cx="${x(iso)}" cy="${ln.y}" r="5" class="dot"/>
        <text x="${x(iso)}" y="${ln.y + 17 + (i % 2) * 22}" text-anchor="middle" class="stop-date">${shortDate(iso)}</text>
        <text x="${x(iso)}" y="${ln.y + 28 + (i % 2) * 22}" text-anchor="middle" class="stop" direction="${rtl ? "rtl" : "ltr"}">${esc(label)}</text>
        <circle cx="${x(iso)}" cy="${ln.y}" r="14" class="hit" data-tip="${esc(tip || `${shortDate(iso)} ${label}`)}"/>`).join("")}`).join("")}
    ${ticks.map((iso) => `<text x="${x(iso)}" y="${H - 4}" text-anchor="middle" class="tick">${shortDate(iso)}</text>`).join("")}
  </svg>`;
}

function chart(all: Row[]): string {
  if (!all.length) return `<p class="muted">${t("never")}</p>`;
  const low = trip().lowest;
  const max = Math.max(...all.map((r) => r.total), low ?? 0) * 1.05;
  const pct = (v: number) => (v / max) * 100;
  const kinds: LegKind[] = ["via", "toHub", "toDest", "home"];
  const legend = kinds.map((k) => `<span class="key"><i class="sw s${KIND_SLOT[k]}"></i>${KIND_LABEL(k)}</span>`).join("") +
    (all.some((r) => r.recorded) ? `<span class="key"><i class="sw rec"></i>${t("noBreakdown")}</span>` : "");
  const bars = all.map((r) => {
    const fill = !r.plan
      ? `<div class="segm rec" style="width:${pct(r.total)}%" data-tip="${esc(r.name)}: ${usd(r.total)}"></div>`
      : r.plan.legs.filter((l) => l.offer).map((l) => `<div class="segm s${KIND_SLOT[l.kind]}" style="width:${pct(l.offer!.totalUsd)}%" data-tip="${esc(legName(l))}: ${usd(l.offer!.totalUsd)}"></div>`).join("");
    return `<div class="bar-row">
      <div class="bar-name">${esc(r.name)}${r.recorded ? ` <small>${t("recorded")}</small>` : ""}</div>
      <div class="bar-track">${fill}${low != null ? `<div class="base" style="inset-inline-start:${pct(low)}%"></div>` : ""}</div>
      <div class="bar-val">${usd(r.total)}</div></div>`;
  }).join("");
  return `<div class="legend">${legend}</div><div class="bars">${bars}</div>
    ${low != null ? `<p class="muted small"><span class="base-key"></span> ${t("record")} ${usd(low)}</p>` : ""}`;
}

function table(all: Row[]): string {
  const kinds: LegKind[] = ["via", "toHub", "toDest", "home"];
  const head = `<tr><th>${t("stopover")}</th>${kinds.map((k) => `<th>${KIND_LABEL(k)}</th>`).join("")}<th>${t("total")}</th></tr>`;
  const body = all.map((r) => `<tr><td>${esc(r.name)}${r.recorded ? ` <small class="muted">${t("recordedShort")}</small>` : ""}</td>${kinds.map((k) => {
    const sum = r.plan?.legs.filter((l) => l.kind === k && l.offer).reduce((s, l) => s + l.offer!.totalUsd, 0);
    return `<td class="num">${sum ? usd(sum) : "—"}</td>`;
  }).join("")}<td class="num"><b>${usd(r.total)}</b></td></tr>`).join("");
  return `<div class="table-wrap"><table>${head}${body}</table></div>`;
}

const SRC_NAME: Record<string, string> = { google: "Google", wizz: "Wizz", ryanair: "Ryanair", aviasales: "Aviasales" };

/** Per person, the price as quoted with its rate and date, other sources and the check time. */
function priceNote(o: Offer): string {
  const bits = [`${usd(o.totalUsd / o.pax)} ${t("perPersonShort")}`];
  const q = o.quote;
  if (q && q.currency !== "USD") bits.push(`${q.amount.toFixed(2)} ${q.currency} × ${q.usdRate.toFixed(4)} (${shortDate(q.rateDate)}.${q.rateDate.slice(2, 4)})`);
  if (o.alsoAt?.length) bits.push(`${t("alsoAt")} ${o.alsoAt.map((a) => `${SRC_NAME[a.source]} ${usd(a.totalUsd)}`).join(", ")}`);
  if (o.fetchedAt) bits.push(`${t("checked")} ${fmtTime(o.fetchedAt)}`);
  if (o.source === "aviasales") bits.push(t("aviaSeen"));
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

/** One table per alternative: leg, when, airline, travellers, per person, total, source, book, compare. */
function detail(r: Row): string {
  if (!r.plan)
    return `<details><summary><span>${esc(r.name)} <small class="muted">${t("recordedShort")}</small></span><b>${usd(r.total)}</b></summary>
      ${r.note ? `<p class="muted small">${esc(r.note)}</p>` : ""}<p class="muted small">${t("recordedOnly")}</p></details>`;
  const head = [t("colLeg"), t("colWhen"), t("colAirline"), t("colPax"), t("colPerPerson"), t("colTotal"), t("colSource"), ""].map((h) => `<th>${h}</th>`).join("");
  const body = r.plan.legs.map((l) => {
    const o = l.offer;
    const label = `<i class="sw s${KIND_SLOT[l.kind]}"></i> ${esc(legName(l))}`;
    if (!o) {
      const d = l.kind === "home" ? M().returnFrom : M().meetFrom;
      return `<tr><td>${label}</td><td colspan="7" class="muted">${t("missing")} · ${compareLine(l.from[0], l.to[0], d, l.pax)}</td></tr>`;
    }
    const q = o.quote;
    return `<tr><td>${label}<br><small class="muted">${o.from}→${o.to}</small></td>
      <td>${shortDate(o.depDate)} ${weekday(o.depDate)}${o.depTime ? "<br>" + o.depTime : ""}${o.arrTime ? "–" + o.arrTime : ""}</td>
      <td>${esc(o.airlines.join("/"))}<br><small class="muted">${o.stops ? t("stopsN", { n: o.stops }) : t("stops0")}</small></td>
      <td class="num">${o.pax}</td>
      <td class="num">${usd(o.totalUsd / o.pax)}</td>
      <td class="num"><b>${usd(o.totalUsd)}</b>${q && q.currency !== "USD" ? `<br><small class="muted">${q.amount.toFixed(2)} ${q.currency}<br>@${q.usdRate.toFixed(4)} ${shortDate(q.rateDate)}</small>` : ""}${o.unverified ? `<br><b class="warn">⚠</b>` : ""}</td>
      <td>${SRC_NAME[o.source]}${o.alsoAt?.length ? `<br><small class="muted">${o.alsoAt.map((a) => `${SRC_NAME[a.source]} ${usd(a.totalUsd)}`).join("<br>")}</small>` : ""}</td>
      <td><button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button></td></tr>
      <tr class="sub"><td colspan="8">${compareLine(o.from, o.to, o.depDate, o.pax)}</td></tr>`;
  }).join("");
  const checked = r.plan.legs.find((l) => l.offer?.fetchedAt)?.offer?.fetchedAt;
  return `<details><summary><span>${esc(r.name)}</span><b>${usd(r.total)}</b></summary>
    <div class="table-wrap"><table class="alt"><tr>${head}</tr>${body}
      <tr class="total"><td colspan="5">${t("total")}</td><td class="num"><b>${usd(r.total)}</b></td><td colspan="2"></td></tr></table></div>
    <p class="muted small">${checked ? `${t("checked")} ${fmtTime(checked)} · ` : ""}${t("usdNote")}</p></details>`;
}

// ---------------------------------------------------------------- smart routes (AI)
const aiRunOf = (): AiRun | null => (trip().x as TripExtras & { ai?: AiRun | null }).ai ?? null;
const isAiHub = (airports: string[]) => codeList(M().aiHubs ?? "").some((c) => airports.includes(c));

/** What happened to an AI suggestion once priced: its total and rank, or why it was rejected. */
function aiOutcome(code: string): string {
  const res = trip().multiSaved;
  if (!res) return t("aiNotPriced");
  const ranked = res.plans.filter((p) => p.complete);
  const i = ranked.findIndex((p) => p.hub.airports.includes(code));
  if (i >= 0) return t("aiPriced", { total: usd(ranked[i].total), rank: String(i + 1), n: String(ranked.length) });
  const rej = res.rejected.find((r) => r.hub.airports.includes(code));
  if (rej) return t(("rej_" + rej.reason) as "rej_noToDest", { ...rej.vars, hub: cityName(rej.hub), dest: places(rej.vars.dest ?? ""), from: places(rej.vars.from ?? "") });
  return t("aiNotPriced");
}

// ---------------------------------------------------------------- account screen
function accountCard(): string {
  const p = state.profile;
  const err = state.authError ? `<p class="error">${esc(state.authError)}</p>` : "";
  const note = state.authNote ? `<p class="ok small">${esc(state.authNote)}</p>` : "";
  if (!p) {
    const up = state.authMode === "signup";
    return `<section class="card acct-card" id="sec-account">
      <div class="row-head"><h2>${up ? t("createAccountTitle") : t("signInTitle")}</h2><button class="link" id="acct-close">${t("close")}</button></div>
      <p class="muted small">${t("acctWhy")}</p>
      <button class="google" id="au-google" ${state.authBusy ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"/></svg>${t("withGoogle")}</button>
      <p class="or"><span>${t("or")}</span></p>
      <div class="form">
        ${up ? `<label class="field wide"><span>${t("yourName")}</span><input type="text" id="au-name" autocomplete="name"></label>` : ""}
        <label class="field wide"><span>${t("email")}</span><input type="email" id="au-email" autocomplete="email" inputmode="email"></label>
        <label class="field wide"><span>${t("password")}</span><input type="password" id="au-pass" autocomplete="${up ? "new-password" : "current-password"}"></label>
      </div>
      ${err}${note}
      <button class="primary" id="au-go" ${state.authBusy ? "disabled" : ""}>${state.authBusy ? t("wait") : up ? t("createAccount") : t("signIn")}</button>
      <div class="form-actions wrap">
        <button class="link" id="au-mode">${up ? t("haveAccount") : t("noAccount")}</button>
        ${up ? "" : `<button class="link" id="au-forgot">${t("forgot")}</button>`}
      </div>
      ${settingsBlock()}
    </section>`;
  }
  const status = isAdmin() ? t("acctAdmin") : p.status === "active" ? t("acctActive") : p.status === "blocked" ? t("acctBlocked") : t("acctPending");
  return `<section class="card acct-card" id="sec-account">
    <div class="row-head"><h2>${t("account")}</h2><button class="link" id="acct-close">${t("close")}</button></div>
    <div class="acct-who"><span class="avatar in big">${esc((p.name || p.email).slice(0, 1).toUpperCase())}</span><div><b>${esc(p.name || p.email)}</b><p class="muted small">${esc(p.email)}</p></div></div>
    <p class="chip ${p.status}">${status}</p>
    ${!p.verified ? `<p class="muted small">${t("verifyNote")}</p><div class="form-actions wrap"><button class="link" id="au-verify">${t("verifyResend")}</button><button class="link" id="au-refresh">${t("verifyDone")}</button></div>` : ""}
    ${p.problem ? `<p class="error small">${t("acctProblem", { detail: esc(p.problem) })}</p><div class="form-actions wrap"><button class="link" id="au-retry">${t("acctRetry")}</button></div>` : ""}
    ${aiLeft()}
    ${err}${note}
    <div class="form-actions wrap">
      ${isAdmin() ? `<button class="primary slim" id="go-admin">${t("adminOpen")}</button>` : ""}
      <button class="link" id="au-out">${t("signOut")}</button>
    </div>
    ${settingsBlock()}
  </section>`;
}

// ---------------------------------------------------------------- admin dashboard
function adminView(): string {
  const a = state.admin;
  const users = [...a.users].sort((x, y) => (x.status === "pending" ? -1 : 0) - (y.status === "pending" ? -1 : 0) || y.lastSeen.localeCompare(x.lastSeen));
  const day = todayIso();
  const aiToday = users.reduce((n, u) => n + (u.aiDay === day ? u.aiToday : 0), 0);
  const aiAll = users.reduce((n, u) => n + u.aiCalls, 0);
  const count = (st: string) => users.filter((u) => u.status === st).length;
  const kpi = (label: string, value: string | number) => `<div class="akpi"><span>${label}</span><b>${value}</b></div>`;
  const ago = (iso: string) => (iso ? fmtTime(iso) : "—");
  const userCard = (u: Profile) => {
    const open = a.open[u.uid];
    const behind = u.build && u.build < BUILD ? `<span class="warn">${t("adminBehind", { n: String(u.build) })}</span>` : u.build ? t("adminUpToDate", { n: String(u.build) }) : "—";
    const usedToday = u.aiDay === day ? u.aiToday : 0;
    const extra = open === "loading" ? `<p class="muted small">${t("wait")}</p>` : open ? `
      <h3>${t("adminTrips")} (${open.trips.length})</h3>
      ${open.trips.length ? `<ul class="admin-list">${open.trips.map((x) => `<li><b>${esc(x.name)}</b> <span class="muted small">${x.kind === "group" ? t("kindGroup") : t("kindSimple")} · ${x.lowest != null ? usd(x.lowest) : "—"} · ${ago(x.updatedAt)}</span></li>`).join("")}</ul>` : `<p class="muted small">${t("adminNoTrips")}</p>`}
      <h3>${t("adminErrors")} (${open.errors.length})</h3>
      ${open.errors.length ? `<ul class="admin-list">${open.errors.map((x) => `<li><span class="muted small">${ago(x.time)} · ${t("build")} ${x.build} · ${esc(x.where)}</span><br>${esc(x.message)}</li>`).join("")}</ul>` : `<p class="muted small">${t("adminNoErrors")}</p>`}` : "";
    return `<div class="admin-user ${u.status}">
      <div class="row-head"><div><b>${esc(u.name || u.email)}</b>${u.email === ADMIN_EMAIL ? ` <span class="ai-badge">admin</span>` : ""}<p class="muted small">${esc(u.email)}</p></div><span class="chip ${u.status}">${t(("st_" + u.status) as "st_active")}</span></div>
      <div class="admin-facts">
        <span>${t("adminSeen")}: ${ago(u.lastSeen)}</span><span>${behind}</span>
        <span>${t("adminTripsN", { n: String(u.tripCount) })}</span>
        <span>${t("adminAi", { today: String(usedToday), limit: String(u.aiDailyLimit), total: String(u.aiCalls) })}</span>
      </div>
      ${u.email === ADMIN_EMAIL ? "" : `<div class="admin-actions">
        ${u.status !== "active" ? `<button class="book" data-ustatus="${u.uid}" data-to="active">${u.status === "blocked" ? t("adminUnblock") : t("adminApprove")}</button>` : ""}
        ${u.status !== "blocked" ? `<button class="link danger" data-ustatus="${u.uid}" data-to="blocked">${t("adminBlock")}</button>` : ""}
        <label class="limit">${t("adminLimit")} <input type="number" min="${AI_LIMIT_MIN}" max="${AI_LIMIT_MAX}" step="5" value="${u.aiDailyLimit}" data-ulimit="${u.uid}"></label>
        <button class="link" data-ulimit-save="${u.uid}">${t("adminLimitSave")}</button>
      </div>`}
      <button class="link" data-uopen="${u.uid}">${open ? t("adminHide") : t("adminDetails")}</button>
      ${extra}
    </div>`;
  };
  return `<section class="card admin" id="sec-admin">
    <div class="row-head"><h2>${t("adminTitle")}</h2><div class="form-actions wrap"><button class="link" id="admin-refresh">${t("refresh")}</button><button class="link" id="admin-close">${t("adminBack")}</button></div></div>
    <div class="akpis">${kpi(t("adminUsers"), users.length)}${kpi(t("st_pending"), count("pending"))}${kpi(t("st_active"), count("active"))}${kpi(t("st_blocked"), count("blocked"))}${kpi(t("adminAiToday"), aiToday)}${kpi(t("adminAiAll"), aiAll)}</div>
    <p class="muted small">${t("adminFree", { n: String(aiToday) })}</p>
    ${a.error ? `<p class="error">${esc(a.error)}</p>` : ""}
    ${a.loading && !users.length ? `<p class="muted">${t("wait")}</p>` : users.map(userCard).join("")}
  </section>
  ${activityCard()}
  ${releasesCard(state.admin.rel, getLang() === "he" ? RELEASE_LABELS_HE : RELEASE_LABELS_EN, (x) => esc(String(x ?? "")), fmtTime, state.admin.users.filter((u) => u.build > 0).map((u) => ({ name: u.name || u.email, build: u.build })))}`;
}

/**
 * Who a log line is about. An anonymous session shows as "anonymous a1b2c3"; once that person signed
 * in (the same account, or one that noted the anonymous id), as their email "(before signing in)".
 */
function logWho(l: LogEntry): string {
  if (l.email !== ANON_EMAIL) return l.email;
  const owner = state.admin.users.find((u) => u.uid === l.uid || u.anonUids?.includes(l.uid));
  return owner ? `${owner.email} ${t("logBeforeSignIn")}` : `${t("logAnon")} ${l.uid.slice(0, 6)}`;
}

/** The activity log: newest first, filtered by kind. */
function activityCard(): string {
  const a = state.admin;
  const kinds: (LogKind | "all")[] = ["all", "feedback", "alert", "signin", "search", "ai", "error", "admin"];
  const list = a.logs.filter((l) => a.logKind === "all" || l.kind === a.logKind);
  return `<section class="card admin" id="sec-activity">
    <h2>${t("adminActivity")}</h2>
    <div class="seg">${kinds.map((k) => `<button data-logkind="${k}" class="${a.logKind === k ? "on" : ""}">${t(("log_" + k) as "log_all")}</button>`).join("")}</div>
    ${list.length ? `<ul class="log-list">${list.map((l) => `<li class="lk-${l.kind}"><span class="muted small">${fmtTime(l.time)} · ${esc(logWho(l))}${l.build ? ` · ${t("build")} ${l.build}` : ""}</span><br><b>${t(("log_" + l.kind) as "log_all")}</b> ${esc(l.message)}</li>`).join("")}</ul>` : `<p class="muted small">${t("adminNoActivity")}</p>`}
  </section>`;
}

async function loadReleases() {
  const r = state.admin.rel;
  r.loading = true;
  try {
    [r.releases, r.runs] = await Promise.all([fetchReleases(), fetchRuns()]);
    r.error = "";
  } catch (e) {
    r.error = e instanceof Error ? e.message : String(e);
  }
  r.loading = false;
  render();
}

async function loadAdmin() {
  void loadReleases();
  state.admin.loading = true;
  state.admin.error = "";
  render();
  try {
    const c = await cloud();
    [state.admin.users, state.admin.logs] = await Promise.all([c.listUsers(), c.recentLogs(100).catch(() => [] as LogEntry[])]);
  } catch (e) {
    state.admin.error = t("adminLoadFailed", { detail: e instanceof Error ? e.message.slice(0, 100) : String(e) });
  }
  state.admin.loading = false;
  render();
}

async function authAction(fn: (c: Cloud) => Promise<void>, note = "") {
  state.authBusy = true;
  state.authError = "";
  state.authNote = "";
  render();
  try {
    await fn(await cloud());
    state.authNote = note;
  } catch (e) {
    const k = authMessage(e);
    // For setup problems and unknown failures, show the underlying reason too, so it can be fixed.
    const detail = String((e as { code?: string })?.code || (e as Error)?.message || e).slice(0, 160);
    state.authError = t(k as "authFailed") + (k === "authFailed" || k === "authGoogleSetup" ? ` (${detail})` : "");
    void logEvent("error", `sign-in failed: ${detail}`);
  }
  state.authBusy = false;
  render();
}

/** A trip someone actually set up (not the empty one a fresh phone starts with). */
const isUsed = (x: Trip) => x.kind === "group" || codeList(x.simple.to).length > 0 || x.history.length > 0;

/**
 * Signing in shows that account's trips and settings; trips made on this phone before signing in
 * move into the account. Signing out goes back to the phone's own trips.
 */
function switchAccount(p: Profile | null) {
  const load = (key: string) => (store.get<Stored[] | null>(key, null) ?? []).map(fixTrip);
  if (p) {
    const mine = load(`trips.${p.uid}`);
    const local = load("trips").filter(isUsed).filter((x) => !mine.some((m) => m.id === x.id));
    const trips = [...mine, ...local];
    if (local.length) {
      store.set("trips", []);
      flash(t("tripsMoved", { n: String(local.length) }));
    }
    state.trips = trips.length ? trips : [newTrip("simple", "")];
    // Stay on the trip that was open if it just moved into the account.
    const open = local.some((x) => x.id === state.activeId) ? state.activeId : undefined;
    const active = open ?? store.get<string>(`activeTrip.${p.uid}`, state.trips[0].id);
    state.activeId = state.trips.some((x) => x.id === active) ? active : state.trips[0].id;
    if (p.prefs.lang && p.prefs.lang !== getLang()) { setLang(p.prefs.lang); store.set("lang", p.prefs.lang); }
    if (p.prefs.currency && (CURRENCIES as readonly string[]).includes(p.prefs.currency) && p.prefs.currency !== getCurrency()) {
      setCurrency(p.prefs.currency as Currency);
      store.set("currency", p.prefs.currency);
    }
    store.set(`trips.${p.uid}`, state.trips);
    store.set(`activeTrip.${p.uid}`, state.activeId);
  } else {
    const trips = load("trips");
    state.trips = trips.length ? trips : [newTrip("simple", "")];
    const active = store.get<string>("activeTrip", state.trips[0].id);
    state.activeId = state.trips.some((x) => x.id === active) ? active : state.trips[0].id;
  }
  state.settingsOpen = trip().kind === "simple" && !codeList(trip().simple.to).length;
  state.tab = state.settingsOpen ? "setup" : "flights";
  state.log = [];
  state.summary = "";
}
const savePrefs = () => {
  if (state.profile) void cloud().then((c) => c.savePrefs({ lang: getLang(), currency: getCurrency() })).catch(() => undefined);
};

let watching = false;
/** Native date fields show the phone's format (01/26/2027 on many phones); show DD/MM/YYYY over them. */
function showDates() {
  const fmt = (v: string) => {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/);
    return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ""}` : t("pickDate");
  };
  document.querySelectorAll<HTMLInputElement>('input[type="date"], input[type="datetime-local"]').forEach((inp) => {
    if (inp.parentElement?.classList.contains("date-wrap")) return;
    const wrap = document.createElement("span");
    wrap.className = "date-wrap";
    const show = document.createElement("span");
    show.className = "date-show";
    show.textContent = fmt(inp.value);
    inp.replaceWith(wrap);
    wrap.append(show, inp);
    const upd = () => (show.textContent = fmt(inp.value));
    inp.addEventListener("input", upd);
    inp.addEventListener("change", upd);
  });
}

/** A new account waiting for approval: the server emails the admin (once a day at most). */
async function tellAdminWaiting(uid: string) {
  const key = `tripflights.waitNotice.${uid}`;
  const today = new Date().toISOString().slice(0, 10);
  if (!AI_URL || workbench() || localStorage.getItem(key) === today) return;
  try {
    const token = await (await cloud()).idToken();
    const r = await fetch(`${AI_URL.replace(/\/$/, "")}/signup-notice`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    // Until the email is set up on the server ("not_configured"), ask again the next time.
    const out = (await r.json().catch(() => ({}))) as { sent?: boolean; reason?: string };
    if (r.ok && out.reason !== "not_configured") localStorage.setItem(key, today);
  } catch {
    /* tried again the next time the app opens */
  }
}

/** Starts following the sign-in state (Firebase loads here). */
async function startAccount() {
  if (watching) return;
  watching = true;
  (await cloud()).watch((p) => {
    const was = state.profile;
    if (p?.uid !== was?.uid) switchAccount(p);
    state.profile = p;
    store.set("signedIn", !!p);
    if (p?.status === "pending") void tellAdminWaiting(p.uid);
    if (!p) {
      pulled = "";
      if (state.screen === "admin") state.screen = "trip";
      // Nobody signed in (first visit, or after signing out): an anonymous session logs the searches.
      void cloud().then((c) => c.startAnonymous());
    }
    if (p && p.status !== "blocked") void pullCloudTrips().then(() => scheduleCloud());
    // Close the account card after signing in, unless the email still needs confirming.
    if (p && !was && p.verified) state.accountOpen = false;
    render();
  });
}

/** Why the AI can't be used right now, with the button that fixes it. Empty when it can. */
function aiGate(): string {
  const p = state.profile;
  if (!AI_URL) return `<p class="muted small">${t("aiNotReady")}</p>`;
  if (!p) return `<p class="muted small">${t("aiSignIn")}</p><button class="link" data-open-account>${t("signIn")}</button>`;
  if (p.status === "blocked") return `<p class="error">${t("acctBlocked")}</p>`;
  if (p.status !== "active" && !isAdmin()) return `<p class="pending-note">${icon("bell", 18)}<span>${t("aiPendingNote")}</span></p>`;
  return "";
}
const aiLeft = () => {
  const p = state.profile;
  if (!p || !canAi()) return "";
  const used = p.aiDay === todayIso() ? p.aiToday : 0;
  return `<p class="muted small">${t("aiLeft", { n: String(Math.max(0, p.aiDailyLimit - used)), limit: String(p.aiDailyLimit) })}</p>`;
};

function aiCard(): string {
  const run = aiRunOf();
  const list = run ? `<p class="small"><b>${esc(run.note || t("aiSuggested"))}</b></p>
    <ul class="ai-list">${run.suggestions.map((sg) => `<li><div class="row-head"><b>${esc(place(sg.code))} <small class="muted">${sg.code}</small></b><span class="ai-out">${esc(aiOutcome(sg.code))}</span></div><p class="muted small">${esc(heText(sg.why))}</p></li>`).join("")}</ul>
    ${run.suggestions.length ? "" : `<p class="muted small">${t("aiNone")}</p>`}
    <p class="muted small">${esc(run.model)} · ${fmtTime(run.time)}</p>` : `<p class="muted small">${t("aiIntro")}</p>`;
  return `<section class="card ai-card" id="sec-ai">
    <div class="row-head"><h2>${t("aiTitle")}</h2>${codeList(M().aiHubs ?? "").length ? `<button class="link" id="ai-clear">${t("aiClear")}</button>` : ""}</div>
    ${list}
    ${state.aiError ? `<p class="error">${esc(state.aiError)}</p>` : ""}
    ${aiGate() || aiLeft()}
    <button class="primary" id="ai-go" ${state.aiBusy || state.busy || !canAi() ? "disabled" : ""}>${state.aiBusy ? t("aiAsking") : run ? t("aiAgain") : t("aiGo")}</button>
  </section>`;
}

/** "Plan with AI": a request in the user's own words becomes a trip form to check and save. */
/** The helper's conversation continues while its trip is open; elsewhere a message starts a new trip. */
function askFollowUp(): boolean {
  const th = state.askThread;
  return !!th && state.screen === "trip" && state.activeId === th.tripId && state.trips.some((x) => x.id === th.tripId);
}

function assistantCard(): string {
  const n = state.askNote;
  const follow = askFollowUp();
  const turns = follow ? state.askThread!.turns : [];
  return `<section class="card ask-card" id="sec-ask">
    <h2>${t("askTitle")}</h2>
    ${turns.length ? `<div class="ask-thread">${turns.map((x) => `<p class="bubble ${x.who}" dir="auto">${esc(x.text)}</p>`).join("")}</div>` : ""}
    ${n && !follow ? `<div class="ask-note"><p><b>${esc(t("askDone"))}</b></p>${n.summary ? `<p dir="auto">${esc(heText(n.summary))}</p>` : ""}${n.questions.length ? `<p class="small muted">${t("askCheck")}</p><ul>${n.questions.map((q) => `<li dir="auto">${esc(heText(q))}</li>`).join("")}</ul>` : ""}</div>` : ""}
    ${follow && n ? `<p class="small muted">${t("askDone")}</p>` : ""}
    <textarea id="ask-text" rows="3" dir="auto" placeholder="${esc(follow ? t("askReplyHint") : t("askHint"))}">${esc(state.askText)}</textarea>
    ${state.askError ? `<p class="error">${esc(state.askError)}</p>` : ""}
    ${aiGate() || aiLeft()}
    <div class="row-btns"><button class="primary" id="ask-go" ${state.askBusy || !canAi() || !state.askText.trim() ? "disabled" : ""}>${state.askBusy ? t("askBusy") : follow ? t("askReply") : t("askGo")}</button>
    ${follow ? `<button class="link" id="ask-new">${t("askNew")}</button>` : ""}</div>
  </section>`;
}

async function runAssistant() {
  const text = state.askText.trim();
  if (!text) return;
  const follow = askFollowUp();
  state.askBusy = true;
  state.askError = "";
  render();
  try {
    const cur = follow ? state.trips.find((x) => x.id === state.askThread!.tripId)! : null;
    const ctx = cur ? { turns: state.askThread!.turns, current: cur.kind === "simple" ? { kind: "simple", name: cur.name, simple: cur.simple, directOnly: cur.rules.directOnly } : { kind: "group", name: cur.name, group: cur.multi, directOnly: cur.rules.directOnly } } : undefined;
    const d = await draftTrip(nativeHttp, await aiConfig(), text, undefined, ctx);
    logEvent("ai", `Plan with AI${cur ? " (answer)" : ""}: "${text.slice(0, 120)}" → ${d.kind} trip ${d.name || ""}`);
    const tr = cur ?? newTrip(d.kind);
    tr.kind = d.kind;
    tr.name = d.name || tr.name;
    tr.simple = d.simple;
    tr.multi = d.multi;
    tr.rules = { ...tr.rules, directOnly: d.directOnly, maxStops: d.directOnly ? 0 : Math.max(1, tr.rules.maxStops) };
    if (!cur) state.trips.push(tr);
    state.activeId = tr.id;
    state.settingsOpen = true; state.tab = "setup"; state.screen = "trip";
    state.settingsError = d.problem;
    state.draftKind = null;
    state.draftMulti = null;
    state.log = [];
    state.askNote = { summary: d.summary, questions: d.questions };
    const reply = [d.summary, ...d.questions].filter(Boolean).join("\n");
    const turns = [...(cur ? state.askThread!.turns : []), { who: "user" as const, text }, { who: "ai" as const, text: reply }].slice(-12);
    state.askThread = { tripId: tr.id, turns };
    store.set("askThread", state.askThread);
    state.askText = "";
    persist();
  } catch (e) {
    const k = e instanceof AiError ? e.kind : "http";
    state.askError = t(("aiErr_" + k) as "aiErr_http", { detail: e instanceof Error ? e.message.slice(0, 120) : String(e), n: e instanceof AiError ? e.detail : "" });
    if (k === "http" || k === "badAnswer") report("ai-plan", e);
  } finally {
    state.askBusy = false;
    render();
    if (state.askNote && !follow) document.getElementById("settings")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function runAi() {
  const tr = trip();
  state.aiBusy = true;
  state.aiError = "";
  render();
  try {
    const run = await suggestHubs(nativeHttp, await aiConfig(), tr.multi, tr.rules, tr.multiSaved ?? null);
    logEvent("ai", `Smart routes for ${tr.name || defaultName(tr)}: ${run.suggestions.map((x) => x.code).join(", ") || "no new cities"}`);
    (tr.x as TripExtras & { ai?: AiRun | null }).ai = run;
    if (run.suggestions.length) {
      tr.multi = { ...tr.multi, aiHubs: [...new Set([...codeList(tr.multi.aiHubs ?? ""), ...run.suggestions.map((sg) => sg.code)])].join(",") };
    }
    persist();
    state.aiBusy = false;
    if (run.suggestions.length) {
      flash(t("aiPricing", { n: String(run.suggestions.length) }));
      await runSearch();
    } else render();
  } catch (e) {
    const k = e instanceof AiError ? e.kind : "http";
    state.aiError = t(("aiErr_" + k) as "aiErr_http", { detail: e instanceof Error ? e.message.slice(0, 120) : String(e), n: e instanceof AiError ? e.detail : "" });
    if (k === "http" || k === "badAnswer") report("ai-routes", e);
    state.aiBusy = false;
    render();
  }
}

function rejectedCard(): string {
  const rej = trip().multiSaved?.rejected ?? [];
  if (!rej.length) return "";
  return `<section class="card"><h2>${t("alsoTried")}</h2><ul class="rej">${rej.map((r) =>
    `<li><b>${esc(cityName(r.hub))}</b> – ${esc(t(("rej_" + r.reason) as "rej_noToDest", { ...r.vars, hub: cityName(r.hub), dest: places(r.vars.dest ?? ""), from: places(r.vars.from ?? "") }))}</li>`).join("")}</ul></section>`;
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


function bestPlan(): Plan | null {
  return trip().multiSaved?.plans.find((p) => p.complete) ?? null;
}
const currentBest = () => trip().history.length ? trip().history[trip().history.length - 1].best : null;
const firstFlightDate = () => trip().kind === "simple" ? trip().simple.departFrom : [...M().groups.map((g) => g.viaDate).filter(Boolean), M().meetFrom].sort()[0];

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
  const top = (tr.multiSaved?.plans ?? []).filter((p) => p.complete).slice(0, 3);
  top.forEach((p, i) => {
    lines.push(`${i + 1}. ${t("stopoverIn", { city: cityName(p.hub) })}: ${usd(p.total)}`);
    for (const l of p.legs) {
      const o = l.offer;
      if (o) lines.push(`  • ${legName(l)}: ${o.from}→${o.to} ${shortDate(o.depDate)}${o.depTime ? " " + o.depTime : ""} ${o.airlines.join("/")} ${usd(o.totalUsd)}\n    ${o.bookUrl}`);
    }
  });
  if (!top.length && isReference(M())) for (const r of RECORDED) lines.push(`• ${cityName(r)}: ${usd(r.totalUsd)}`);
  return lines.join("\n");
}

/** Progress while searching: how much is done, what was checked last, and the time so far. */
/** A meeting city's English name in the app's language. */
function cityOfName(en: string): string {
  const a = AIRPORTS.find((x) => x.city.en === en);
  return a ? a.city[getLang()] : en;
}

function progressHtml(compact = false): string {
  const p = state.prog;
  if (!state.busy || !p) return "";
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  const group = trip().kind === "group";
  const what = p.total ? t(group ? "progCities" : "progDirs", { done: String(p.done), total: String(p.total) }) : t("searching");
  const last = p.last ? (group ? p.last : t(p.last === "out" ? "outbound" : "inbound")) : "";
  return `<div class="prog ${compact ? "float" : ""}" ${compact ? `data-go="flights"` : ""} role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
    <div class="prog-top"><b>${what}</b><span class="prog-time" data-start="${p.start}">${Math.round((Date.now() - p.start) / 1000)}s</span></div>
    <div class="prog-bar ${p.total && p.done < p.total ? "" : "indet"}"><i style="width:${Math.max(6, pct)}%"></i></div>
    ${!compact && last ? `<p class="muted small">${t("progLast", { what: esc(last) })}</p>` : ""}
  </div>`;
}

function sourcesLine(): string {
  return `<div class="sources">
      <label><input type="checkbox" data-src="google" ${state.sources.google ? "checked" : ""}> Google Flights</label>
      <label><input type="checkbox" data-src="wizz" ${state.sources.wizz ? "checked" : ""}> Wizz Air</label>
      <label><input type="checkbox" data-src="ryanair" ${state.sources.ryanair ? "checked" : ""}> Ryanair</label>
      <label><input type="checkbox" data-src="aviasales" ${state.sources.aviasales ? "checked" : ""}> Aviasales</label></div>`;
}

function searchPanel(): string {
  const log = state.log;
  const lastLine = state.summary;
  const notes = log.filter((l) => /🔔|refused|failed|נכשל|סירב/.test(l));
  return `<button class="primary" id="go" ${state.busy ? "disabled" : ""}>${state.busy ? t("searching") : t("searchNow")}</button>
    ${state.busy ? progressHtml() : lastLine ? `<p class="search-done">${esc(lastLine)}</p>${notes.length ? `<ul class="log">${notes.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}` : ""}
    ${log.length ? `<details class="log-details"><summary>${t("searchDetails")}</summary><ul class="log">${log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></details>` : ""}`;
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
    maxStops: (v("r-direct")?.checked ?? r.directOnly) ? 0 : Math.max(0, Math.min(3, Number(v("r-stops")?.value ?? r.maxStops))),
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
    tr.multiSaved = null;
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
    const next = readMulti();
    state.settingsError = validateMulti(next);
    if (state.settingsError) {
      state.draftMulti = next;
      return render();
    }
    if (JSON.stringify(next) !== JSON.stringify(tr.multi) || tr.kind !== kind) {
      tr.multiSaved = null;
      if (tr.kind !== kind) {
        tr.history = [];
        tr.lowest = null;
      }
    }
    tr.multi = next;
    state.draftMulti = null;
  }
  tr.kind = kind;
  tr.name = name;
  state.draftKind = null;
  state.askNote = null;
  state.settingsOpen = false;
  state.tab = "flights";
  persist();
  render();
}

function bind() {
  const cur = document.getElementById("cur") as HTMLSelectElement | null;
  if (cur) cur.onchange = () => {
    setCurrency(cur.value as Currency);
    store.set("currency", cur.value);
    savePrefs();
    render();
    void loadRates();
  };
  const langBtn = document.getElementById("lang");
  if (langBtn) langBtn.onclick = () => {
    const l: Lang = getLang() === "he" ? "en" : "he";
    setLang(l);
    store.set("lang", l);
    savePrefs();
    render();
  };
  const pick = document.getElementById("trip-pick") as HTMLSelectElement | null;
  if (pick) pick.onchange = () => {
    state.activeId = pick.value;
    state.settingsError = null;
    state.draftKind = null;
    state.draftMulti = null;
    state.log = [];
    state.settingsOpen = trip().kind === "simple" && !codeList(trip().simple.to).length;
  state.tab = state.settingsOpen ? "setup" : "flights";
    persist();
    render();
  };
  const tnew = document.getElementById("trip-new");
  if (tnew) tnew.onclick = () => {
    const tr = newTrip("simple");
    state.trips.push(tr);
    state.activeId = tr.id;
    state.settingsOpen = true; state.tab = "setup"; state.screen = "trip";
    state.settingsError = null;
    state.draftKind = null;
    state.log = [];
    state.screen = "trip";
    persist();
    render();
    window.scrollTo({ top: 0 });
  };
  const del = document.getElementById("trip-del");
  if (del) del.onclick = () => {
    if (!confirm(t("deleteConfirm"))) return;
    state.trips = state.trips.filter((x) => x.id !== state.activeId);
    state.activeId = state.trips[0].id;
    state.settingsOpen = false;
    state.tab = "flights";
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
  const addG = document.getElementById("add-group");
  if (addG) addG.onclick = () => {
    const m = readMulti();
    m.groups.push(newGroup(m.groups.length + 1, { name: `${t("groupN", { n: m.groups.length + 1 })}` }));
    state.draftMulti = m;
    render();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-rm-group]").forEach((b) => {
    b.onclick = () => {
      const m = readMulti();
      m.groups = m.groups.filter((g) => g.id !== b.dataset.rmGroup);
      state.draftMulti = m;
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
  const rDirect = document.getElementById("r-direct") as HTMLInputElement | null;
  const rStops = document.getElementById("r-stops") as HTMLInputElement | null;
  if (rDirect && rStops) rDirect.onchange = () => {
    rStops.disabled = rDirect.checked;
    if (rDirect.checked) rStops.value = "0";
    else if (rStops.value === "0") rStops.value = "1";
  };
  const on = (id: string, fn: () => void) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? "";
  on("acct", () => {
    state.accountOpen = !state.accountOpen;
    state.authError = "";
    state.authNote = "";
    render();
    if (state.accountOpen) { void startAccount(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  });
  document.querySelectorAll<HTMLElement>("[data-open-account]").forEach((el) => (el.onclick = () => {
    state.accountOpen = true;
    void startAccount();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  on("acct-close", () => { state.accountOpen = false; render(); });
  on("au-mode", () => { state.authMode = state.authMode === "signin" ? "signup" : "signin"; state.authError = ""; render(); });
  on("au-go", () => {
    const email = val("au-email"), pass = val("au-pass"), name = val("au-name");
    if (!email || !pass) { state.authError = t("authMissing"); render(); return; }
    void authAction((c) => (state.authMode === "signup" ? c.signUp(email, pass, name) : c.signIn(email, pass)), state.authMode === "signup" ? t("verifySent") : "");
  });
  on("au-google", () => void authAction((c) => c.signInGoogle()));
  on("au-forgot", () => {
    const email = val("au-email");
    if (!email) { state.authError = t("authNeedEmail"); render(); return; }
    void authAction((c) => c.resetPassword(email), t("resetSent"));
  });
  on("au-verify", () => void authAction((c) => c.resendVerification(), t("verifySent")));
  on("au-refresh", () => void authAction(async (c) => { await c.refresh(); watching = false; await startAccount(); }));
  on("au-retry", () => location.reload());
  on("au-out", () => void authAction((c) => c.signOut()).then(() => { state.accountOpen = false; render(); }));
  on("go-admin", () => { state.screen = "admin"; state.accountOpen = false; void loadAdmin(); });
  on("admin-close", () => { state.screen = "trip"; render(); });
  on("admin-refresh", () => void loadAdmin());
  document.querySelectorAll<HTMLButtonElement>("[data-logkind]").forEach((b) => (b.onclick = () => {
    state.admin.logKind = b.dataset.logkind as LogKind | "all";
    render();
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-ustatus]").forEach((b) => (b.onclick = async () => {
    await (await cloud()).updateUser(b.dataset.ustatus!, { status: b.dataset.to as "active" | "blocked" }, state.admin.users.find((u) => u.uid === b.dataset.ustatus)?.email);
    flash(b.dataset.to === "active" ? t("adminApproved") : t("adminBlocked"));
    await loadAdmin();
  }));
  document.querySelectorAll<HTMLInputElement>("[data-ulimit]").forEach((inp) => (inp.onkeydown = (e) => {
    if (e.key === "Enter") inp.blur(); // saves through the change event below
  }));
  const saveLimit = async (uid: string) => {
    const inp = document.querySelector<HTMLInputElement>(`[data-ulimit="${uid}"]`);
    if (!inp) return;
    await (await cloud()).updateUser(uid, { aiDailyLimit: Number(inp.value) }, state.admin.users.find((u) => u.uid === uid)?.email);
    flash(t("adminLimitSaved"));
    await loadAdmin();
  };
  document.querySelectorAll<HTMLInputElement>("[data-ulimit]").forEach((inp) => (inp.onchange = () => void saveLimit(inp.dataset.ulimit!)));
  // Phones don't always fire "change" when the keyboard closes, so there's an explicit button too.
  document.querySelectorAll<HTMLButtonElement>("[data-ulimit-save]").forEach((b) => (b.onclick = () => void saveLimit(b.dataset.ulimitSave!)));
  document.querySelectorAll<HTMLButtonElement>("[data-uopen]").forEach((b) => (b.onclick = async () => {
    const uid = b.dataset.uopen!;
    if (state.admin.open[uid]) { delete state.admin.open[uid]; render(); return; }
    state.admin.open[uid] = "loading";
    render();
    const c = await cloud();
    const [trips, errors] = await Promise.all([c.userTrips(uid).catch(() => []), c.userErrors(uid).catch(() => [])]);
    state.admin.open[uid] = { trips, errors };
    render();
  }));
  const askText = document.getElementById("ask-text") as HTMLTextAreaElement | null;
  if (askText) askText.oninput = () => {
    state.askText = askText.value;
    const btn = document.getElementById("ask-go") as HTMLButtonElement | null;
    if (btn) btn.disabled = state.askBusy || !canAi() || !askText.value.trim();
  };
  const emOn = document.getElementById("em-on") as HTMLInputElement | null;
  if (emOn) emOn.onchange = () => {
    const x = trip().x;
    x.emailAlerts = emOn.checked;
    x.emailPerDay = x.emailPerDay ?? 2;
    x.lang = getLang();
    logEvent("alert", `${emOn.checked ? "Email alerts on" : "Email alerts off"}: ${trip().name || trip().id} (${x.emailPerDay} a day)`);
    persist();
    render();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-em-n]").forEach((b) => (b.onclick = () => {
    const x = trip().x;
    x.emailPerDay = Number(b.dataset.emN);
    x.lang = getLang();
    persist();
    render();
  }));
  const setupAi = document.getElementById("setup-ai");
  if (setupAi) setupAi.onclick = () => {
    state.askOpen = true;
    render();
    document.getElementById("ask-text")?.focus();
  };
  const askNew = document.getElementById("ask-new");
  if (askNew) askNew.onclick = () => {
    state.askThread = null;
    state.askNote = null;
    store.set("askThread", null);
    state.screen = "home";
    state.askOpen = true;
    render();
    document.getElementById("ask-text")?.focus();
  };
  const askGo = document.getElementById("ask-go");
  if (askGo) askGo.onclick = () => void runAssistant();
  const aiGo = document.getElementById("ai-go");
  if (aiGo) aiGo.onclick = () => void runAi();
  const aiClear = document.getElementById("ai-clear");
  if (aiClear) aiClear.onclick = () => {
    const tr = trip();
    tr.multi = { ...tr.multi, aiHubs: "" };
    (tr.x as TripExtras & { ai?: AiRun | null }).ai = null;
    persist();
    render();
  };
  document.querySelectorAll<HTMLElement>("[data-go]").forEach((b) => (b.onclick = () => {
    const id = b.dataset.go!;
    state.accountOpen = false;
    if (id === "admin") {
      state.screen = "admin";
      void loadAdmin();
    } else if (id === "home") {
      state.screen = "home";
    } else {
      state.screen = "trip";
      state.tab = id as State["tab"];
      if (id !== "setup") state.settingsOpen = false;
    }
    render();
    window.scrollTo({ top: 0 });
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => (b.onclick = () => {
    state.activeId = b.dataset.open!;
    state.screen = "trip";
    state.settingsError = null;
    state.draftKind = null;
    state.draftMulti = null;
    state.log = [];
    state.settingsOpen = trip().kind === "simple" && !codeList(trip().simple.to).length;
    state.tab = state.settingsOpen ? "setup" : "flights";
    persist();
    render();
    window.scrollTo({ top: 0 });
  }));
  const tip = document.getElementById("tip");
  // A tip stays until the next tap elsewhere or a scroll (touch screens have no "leave").
  document.onpointerdown = (e) => { if (tip && !(e.target as Element).closest?.("[data-tip]")) tip.hidden = true; };
  window.onscroll = () => tip && (tip.hidden = true);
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
  const fbAgain = document.getElementById("fb-again");
  if (fbAgain) fbAgain.onclick = () => void runSearch();
  const fbStops = document.getElementById("fb-stops");
  if (fbStops) fbStops.onclick = () => {
    const tr = trip();
    tr.rules = { ...tr.rules, directOnly: false, maxStops: Math.max(1, tr.rules.maxStops) };
    persist();
    void runSearch();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-near]").forEach((b) => (b.onclick = () => {
    const tr = trip();
    tr.simple = { ...tr.simple, to: [...new Set([...codeList(tr.simple.to), b.dataset.near!])].join(",") };
    persist();
    void runSearch();
  }));
  const share = document.getElementById("share");
  if (share) share.onclick = async () => {
    const r = await shareText(trip().name || defaultName(trip()), shareSummary());
    if (r === "copied") flash(t("copied"));
  };
  bindPanels();
  bindBags();
  const more = document.getElementById("more") as HTMLDetailsElement | null;
  if (more) more.ontoggle = () => (state.moreOpen = more.open);
  const form = document.getElementById("settings") as HTMLDetailsElement | null;
  if (form) form.ontoggle = () => (state.settingsOpen = form.open);
  const save = document.getElementById("save");
  if (save) save.onclick = saveSettings;
  const reset = document.getElementById("reset");
  if (reset) reset.onclick = () => {
    trip().multi = defaultMulti();
    state.draftMulti = null;
    state.settingsError = null;
    persist();
    render();
  };
  const exp = document.getElementById("trip-export");
  if (exp) exp.onclick = async () => {
    const { multiSaved, simpleSaved, lastPrices, ...plan } = trip();
    void multiSaved; void simpleSaved; void lastPrices;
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
    multi: x.multi ? { ...defaultMulti(), ...x.multi } : (x as { group?: TripSettings }).group ? fromOldSettings((x as { group: TripSettings }).group) : defaultMulti(),
    rules: { ...DEFAULT_RULES, ...x.rules },
    history: Array.isArray(x.history) ? x.history : [],
    lowest: typeof x.lowest === "number" ? x.lowest : null,
  };
  state.trips.push(tr);
  state.activeId = tr.id;
  state.settingsOpen = true; state.tab = "setup"; state.screen = "trip";
  persist();
  render();
}

// ---------------------------------------------------------------- search
async function runSearch() {
  const tr = trip();
  const err = tr.kind === "simple" ? validateSimple(tr.simple) : validateMulti(tr.multi);
  if (err) {
    state.settingsError = err;
    state.settingsOpen = true; state.tab = "setup"; state.screen = "trip";
    render();
    return;
  }
  state.busy = true;
  state.log = [];
  state.prog = { done: 0, total: 0, last: "", start: Date.now() };
  state.summary = "";
  render();
  const say = (m: string) => {
    state.log.push(m);
    render();
  };
  try {
    if (tr.kind === "simple") say(t("searchRoute", { from: places(tr.simple.from), to: places(tr.simple.to) }));
    const r = await checkTrip(searchHttp(), tr, getLang(), state.sources, {
      retrying: (src) => say(t("retrying", { src: src.join(", ") })),
      blocked: (src, reason) => say(t("blocked", { src, reason })),
      failed: (src, reason) => say(t("failed", { src, err: reason })),
      rechecked: (key, before, after, ok) => say(t(ok ? "recheckOk" : "recheckBad", { what: key.split("|").slice(1, 4).join(" "), before: usd(before), after: usd(after) })),
      progress: (hub) => { state.log.push(t("searchCity", { city: place(hub) === hub ? hub : place(hub) })); },
      step: (done, total, label) => {
        state.prog = { ...(state.prog ?? { start: Date.now(), last: "" }), done, total, last: label ? (trip().kind === "group" ? cityOfName(label) : label) : state.prog?.last ?? "" };
        render();
      },
    }, { fallback: true, avia: aviaHttp() });
    if (tr.kind === "simple") {
      const n = (r.simpleSaved?.outbound.length ?? 0) + (r.simpleSaved?.inbound.length ?? 0);
      const fb = r.simpleSaved?.fallback;
      const ans = noFlightsAnswer(fb, tr.rules.directOnly);
      state.summary = r.best != null ? t("doneSimple", { n }) : ans.stops || ans.nearby ? t("fbSummary") : t(ans.title, { to: places(tr.simple.to) });
      // The log says why there was no price: what the rules left out and what was found nearby.
      const why = fb ? [
        tr.rules.directOnly ? `0 direct, ${fb.stops.count} with a stop${fb.stops.best != null ? ` from $${fb.stops.best}` : ""}` : "",
        fb.nearby.length ? `nearby ${fb.nearby.map((x) => `${x.code} $${x.best}`).join(", ")}` : "nearby: none",
        fb.refused?.length ? `no answer from ${fb.refused.join(", ")}` : "",
      ].filter(Boolean).join("; ") : "";
      logEvent("search", `${tr.name || defaultName(tr)}: ${r.best != null ? `cheapest $${Math.round(r.best)}` : `no flights${why ? ` (${why})` : ""}`}${r.missing.length && r.best != null ? ` (partial: no answer from ${r.missing.join(", ")})` : ""} (${Math.round((Date.now() - (state.prog?.start ?? Date.now())) / 1000)}s)`);
      say(state.summary);
    } else {
      const ok = r.multiSaved?.plans.filter((p) => p.complete).length ?? 0;
      state.summary = ok ? t("done", { n: ok }) : t("noneFound");
      logEvent("search", `${tr.name || defaultName(tr)}: ${ok} itineraries${r.missing.length ? ` (partial: no answer from ${r.missing.join(", ")})` : ""} (${Math.round((Date.now() - (state.prog?.start ?? Date.now())) / 1000)}s)`);
      say(state.summary);
      if (r.multiSaved?.rejected.length) say(t("rejectedN", { n: r.multiSaved.rejected.length }));
    }
    // Sources that didn't answer even on the second pass: say which did and which didn't.
    if (r.missing.length) {
      const asked = (["google", "wizz", "ryanair", "aviasales"] as const).filter((k) => state.sources[k] && (k !== "aviasales" || aviaHttp())).map((k) => SRC_NAME[k]);
      const answered = asked.filter((n) => !r.missing.includes(n));
      const note = t("partial", { missing: r.missing.join(", "), answered: answered.join(", ") || "—" });
      state.summary = `${state.summary} ${note}`.trim();
      say(note);
    }
    if (keepsLast(tr, r)) {
      state.summary = t("keptLast", { src: r.dropped.join(", ") });
      say(state.summary);
    }
    const alerts = applyResult(tr, r);
    for (const a of alerts) say("🔔 " + a.text[getLang()]);
    if (alerts.length) void notify(t("alertTitle", { n: alerts.length }), alerts.map((a) => a.text[getLang()]).join("\n"));
    persist();
  } finally {
    state.busy = false;
    state.prog = null;
    if (/failed|refused|blocked/i.test(state.log.join(" "))) report("search", state.log.filter((l) => /failed|refused|blocked/i.test(l)).join(" | "));
    render();
  }
}

/** Stores a check's results on the trip (search button or background) and returns its alerts. */
/** True when a search found nothing only because sources refused, and the trip has earlier prices. */
const keepsLast = (tr: Trip, r: CheckResult) =>
  r.best == null && r.dropped.length > 0 && (tr.kind === "simple" ? tr.simpleSaved?.outbound.length : tr.multiSaved?.plans.some((p) => p.complete));

function applyResult(tr: Trip, r: CheckResult) {
  // Sources refused and nothing was found: the earlier prices stay on screen (with their date),
  // instead of a blank "nothing found" that isn't true.
  if (keepsLast(tr, r)) return [];
  // A background check doesn't look for alternatives: keep the last ones it would otherwise erase.
  if (r.simpleSaved && r.best == null && !r.simpleSaved.fallback && tr.simpleSaved?.fallback) r.simpleSaved.fallback = tr.simpleSaved.fallback;
  if (r.simpleSaved) tr.simpleSaved = r.simpleSaved;
  if (r.multiSaved) tr.multiSaved = r.multiSaved;
  tr.history = [...tr.history, { time: r.time, best: r.best, byCity: r.byCity, legs: r.legs }].slice(-100);
  tr.lastPrices = { ...tr.lastPrices, ...r.observed };
  const alerts = compareSnapshots(tr.x.snapshot, r.snapshot, state.tracking.thresholds);
  tr.x.snapshot = r.snapshot;
  if (r.best != null && (tr.lowest == null || r.best < tr.lowest)) tr.lowest = r.best;
  tr.x.alerts = [...tr.x.alerts, ...alerts.map((alert) => ({ time: r.time, alert }))].slice(-30);
  return alerts;
}

async function notify(title: string, body: string) {
  if (!isNative()) return;
  try {
    const p = await LocalNotifications.checkPermissions();
    if (p.display !== "granted") return;
    await LocalNotifications.schedule({ notifications: [{ id: Math.floor(Date.now() / 1000) % 100000, title, body }] });
  } catch {
    /* notifications unavailable */
  }
}

// ---------------------------------------------------------------- background runner
const RUNNER = "com.adibend.tripflights.check";
let syncTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSync() {
  if (!isNative()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncRunner(), 800);
}
async function syncRunner() {
  const bg: BgState = {
    enabled: state.tracking.enabled,
    times: state.tracking.times,
    thresholds: state.tracking.thresholds,
    lang: getLang(),
    sources: state.sources,
    trips: state.trips.filter((x) => x.x.track).map((x) => {
      // Background checks keep to the three best meeting cities so they finish quickly.
      const top = (x.multiSaved?.plans ?? []).filter((p) => p.complete).slice(0, 3).map((p) => p.hub.airports[0]);
      const multi = top.length ? { ...x.multi, hubs: [], autoHubs: false, extraHubs: top.join(",") } : x.multi;
      return { id: x.id, name: x.name || defaultName(x), kind: x.kind, simple: x.simple, multi, rules: x.rules, lastPrices: x.lastPrices, snapshot: x.x.snapshot };
    }),
  };
  try {
    await BackgroundRunner.dispatchEvent({ label: RUNNER, event: "sync", details: { state: JSON.stringify(bg) } });
  } catch {
    /* runner unavailable */
  }
}
async function pullRunner() {
  if (!isNative()) return;
  try {
    const r = await BackgroundRunner.dispatchEvent<{ results: BgResult[]; lastRun: number | null }>({ label: RUNNER, event: "pull", details: {} });
    if (!r) return;
    if (r.lastRun) state.tracking.lastRun = r.lastRun;
    for (const res of r.results ?? []) {
      const tr = state.trips.find((x) => x.id === res.tripId);
      if (tr) applyResult(tr, res);
    }
    if (r.results?.length) {
      persist();
      flash(t("bgPulled", { n: r.results.length }));
    }
    store.set("tracking", state.tracking);
    render();
  } catch {
    /* runner unavailable */
  }
}

function bindPanels() {
  const tr = trip();
  const x = tr.x;
  const key = (s: string) => s.split(":");
  const findHotel = (stop: string, id: string) => (x.hotels[stop] ?? []).find((h) => h.id === id);
  document.querySelectorAll<HTMLButtonElement>("[data-add-hotel]").forEach((b) => (b.onclick = () => {
    const stop = b.dataset.addHotel!;
    const name = document.querySelector<HTMLInputElement>(`[data-new-hotel="${stop}"]`)?.value.trim();
    const score = Number(document.querySelector<HTMLInputElement>(`[data-new-score="${stop}"]`)?.value) || null;
    if (!name) return;
    x.hotels[stop] = [...(x.hotels[stop] ?? []), { id: newId(), name, score, prices: [], chosen: !(x.hotels[stop] ?? []).length }];
    persist();
    render();
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-ap]").forEach((b) => (b.onclick = () => {
    const id = b.dataset.ap!;
    const [stop, hid] = key(id);
    const h = findHotel(stop, hid);
    if (!h) return;
    const v = (sel: string) => document.querySelector<HTMLInputElement>(`[${sel}="${id}"]`);
    const cur = (document.querySelector<HTMLSelectElement>(`[data-ap-cur="${id}"]`)?.value) ?? "USD";
    const conv = (raw: string | undefined) => (raw ? toUsdToday(Number(raw), cur) : null);
    const site = (document.querySelector<HTMLSelectElement>(`[data-ap-site="${id}"]`)?.value ?? "Booking") as HotelSite;
    const entry = { site, breakfastUsd: conv(v("data-ap-b")?.value), roomOnlyUsd: conv(v("data-ap-r")?.value), available: !!v("data-ap-av")?.checked, checkedAt: new Date().toISOString() };
    if (cur !== "USD" && (v("data-ap-b")?.value || v("data-ap-r")?.value) && entry.breakfastUsd == null && entry.roomOnlyUsd == null) return flash(t("rateMissing"));
    const before = bestPrice(h);
    h.prices = [...h.prices.filter((p) => p.site !== site), entry];
    const after = bestPrice(h);
    if (before != null && after != null && (before - after) / before * 100 >= state.tracking.thresholds.hotelPct) {
      const alert = { kind: "leg" as const, text: { en: `${h.name}: ${usd(before)} → ${usd(after)}`, he: `${h.name}: ${usd(before)} ← ${usd(after)}` } };
      x.alerts = [...x.alerts, { time: entry.checkedAt, alert }].slice(-30);
      flash("🔔 " + alert.text[getLang()]);
    }
    persist();
    render();
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-rm-price]").forEach((b) => (b.onclick = () => {
    const [stop, hid, i] = key(b.dataset.rmPrice!);
    const h = findHotel(stop, hid);
    if (h) h.prices.splice(Number(i), 1);
    persist();
    render();
  }));
  document.querySelectorAll<HTMLButtonElement>("[data-rm-hotel]").forEach((b) => (b.onclick = () => {
    const [stop, hid] = key(b.dataset.rmHotel!);
    x.hotels[stop] = (x.hotels[stop] ?? []).filter((h: Hotel) => h.id !== hid);
    persist();
    render();
  }));
  document.querySelectorAll<HTMLInputElement>("[data-pick]").forEach((r) => (r.onchange = () => {
    const [stop, hid] = key(r.dataset.pick!);
    (x.hotels[stop] ?? []).forEach((h) => (h.chosen = h.id === hid));
    persist();
    render();
  }));
  document.querySelectorAll<HTMLInputElement>("[data-rooms]").forEach((inp) => (inp.onchange = () => {
    x.rooms[inp.dataset.rooms!] = Math.max(1, Number(inp.value) || 1);
    persist();
    render();
  }));
  const ms = document.getElementById("min-score") as HTMLInputElement | null;
  if (ms) ms.onchange = () => {
    x.minScore = Math.max(0, Math.min(10, Number(ms.value) || 0));
    persist();
    render();
  };
  document.querySelectorAll<HTMLInputElement>("[data-extra]").forEach((inp) => (inp.onchange = () => {
    (x.extras as any)[inp.dataset.extra!] = Math.max(0, Number(inp.value) || 0);
    persist();
    render();
  }));
  const bgSave = document.getElementById("bg-save");
  const readTracking = () => {
    const times = (document.getElementById("bg-times") as HTMLInputElement | null)?.value.split(/[\s,;]+/).filter((v) => /^\d{1,2}:\d{2}$/.test(v)).map((v) => v.padStart(5, "0")) ?? state.tracking.times;
    document.querySelectorAll<HTMLInputElement>("[data-th]").forEach((inp) => ((state.tracking.thresholds as any)[inp.dataset.th!] = Math.max(0, Number(inp.value) || 0)));
    document.querySelectorAll<HTMLInputElement>("[data-th-b]").forEach((inp) => ((state.tracking.thresholds as any)[inp.dataset.thB!] = inp.checked));
    state.tracking.times = times.length ? times : state.tracking.times;
    state.tracking.enabled = !!(document.getElementById("bg-on") as HTMLInputElement | null)?.checked;
    x.track = !!(document.getElementById("bg-track") as HTMLInputElement | null)?.checked;
  };
  if (bgSave) bgSave.onclick = async () => {
    readTracking();
    if (state.tracking.enabled) {
      const perm = await LocalNotifications.requestPermissions().catch(() => ({ display: "denied" }));
      await BackgroundRunner.requestPermissions({ apis: ["notifications"] }).catch(() => undefined);
      if (perm.display !== "granted") flash(t("reminderDenied"));
      else flash(t("bgSaved", { times: state.tracking.times.join(", ") }));
    }
    persist();
    render();
  };
  const bgNow = document.getElementById("bg-now");
  if (bgNow) bgNow.onclick = async () => {
    readTracking();
    persist();
    await syncRunner();
    flash(t("bgRunning"));
    try {
      await BackgroundRunner.dispatchEvent({ label: RUNNER, event: "checkPrices", details: { force: true } });
    } catch (e) {
      flash(String((e as Error).message ?? e).slice(0, 80));
    }
    await pullRunner();
  };
}

setInterval(() => {
  document.querySelectorAll<HTMLElement>(".prog-time").forEach((el) => (el.textContent = `${Math.round((Date.now() - Number(el.dataset.start)) / 1000)}s`));
}, 1000);

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** Shows a short message. Hiding it doesn't re-render the page, so text being typed isn't lost. */
function flash(msg: string) {
  render();
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el && (el.hidden = true), 2500);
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
// Signed in before: start at once. Otherwise a moment after the first screen, so searches made
// before signing in are logged under an anonymous session (and kept when the person signs in).
if (store.get<boolean>("signedIn", false) || localStorage.getItem("tripflights.workbench") === "1") void startAccount();
else setTimeout(() => void startAccount(), 1500);
void loadRates();
void loadBags();
// New version check: at start and every time the app comes back to the front (Android often keeps
// the app alive for days, so a start-only check can miss a release).
let lastUpdateCheck = 0;
function updateCheck() {
  if (Date.now() - lastUpdateCheck < 10 * 60_000) return;
  lastUpdateCheck = Date.now();
  void checkForUpdate().then((u) => {
    const changed = (u?.build ?? 0) !== (state.update?.build ?? 0);
    state.update = u;
    if (changed) render();
  });
}
updateCheck();
if (isNative()) {
  void App.addListener("resume", () => {
    updateCheck();
    void pullRunner();
  });
  void syncRunner().then(() => pullRunner());
  // Android's back button: close what is open, go back a step, and leave the app from the start screen.
  void App.addListener("backButton", () => {
    if (!backStep()) void App.exitApp();
  });
}

/** One step back inside the app; false when there is nowhere to go back to (the start screen). */
function backStep(): boolean {
  if (state.tour != null) {
    showTourStep(-1);
    return true;
  }
  if (state.accountOpen || state.fb.open) {
    state.accountOpen = false;
    state.fb.open = false;
    render();
    return true;
  }
  if (state.screen === "wizard" && wiz) {
    if (wiz.step === 1) {
      wiz = null;
      state.screen = "home";
    } else wiz.step = (wiz.step - 1) as Wiz["step"];
    render();
    return true;
  }
  if (state.screen !== "home") {
    state.screen = "home";
    render();
    window.scrollTo({ top: 0 });
    return true;
  }
  return false;
}
render();
// First visit to the web app: start the guided tour once (it can be replayed from the bottom of any screen).
if (!isNative() && !workbench() && !store.get<boolean>("tourSeen", false)) showTourStep(0);
// Workbench test hooks (scripts/workbench.mjs only): how many trips there are and which one is open.
if (workbench()) (window as unknown as { __tf: unknown }).__tf = {
  trips: () => state.trips.map((x) => ({ id: x.id, name: x.name, to: x.simple.to, emailAlerts: x.x.emailAlerts, emailPerDay: x.x.emailPerDay })),
  active: () => state.activeId,
  open: () => { state.screen = "trip"; state.tab = "flights"; render(); },
  home: () => { state.screen = "home"; render(); },
  redraw: () => render(),
  back: () => backStep(),
};
