import "./style.css";
import { Browser } from "@capacitor/browser";
import { getLang, setLang, shortDate, t, tLeg, usd, type Lang } from "./i18n";
import { BUILTIN_STOPOVERS, DEFAULT_SETTINGS, codes, enabledStopovers, legsFor, placeName, recordedFor, stopoverId, validate, type TripSettings } from "./trip";
import { CURRENCIES, fetchRates, getCurrency, getRates, setCurrency, setRates, type Currency } from "./currency";
import { BUILD, checkForUpdate, type UpdateInfo } from "./update";
import { LEG_ORDER, type Itinerary, type LegId, type Offer } from "./types";
import { buildItineraries } from "./plan";
import { googleFlightsUrl, wizzUrl } from "./links";
import { isNative, nativeHttp } from "./http";
import { GoogleBlocked, searchGoogle } from "./google";
import { WizzBlocked, WizzClient } from "./wizz";
import { daysUntil, historyChart, hotelLinks, onReminderTap, setDailyReminder, shareText, type HistoryPoint } from "./extras";

interface Saved {
  time: string;
  itineraries: Itinerary[];
}
interface State {
  saved: Saved | null;
  lowest: number;
  view: "chart" | "table";
  sources: { google: boolean; wizz: boolean };
  busy: boolean;
  log: string[];
  settings: TripSettings;
  settingsOpen: boolean;
  settingsError: string | null;
  history: HistoryPoint[];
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

const state: State = {
  saved: store.get<Saved | null>("lastSearch", null),
  lowest: store.get("lowest", 2059),
  view: "chart",
  sources: store.get("sources", { google: true, wizz: true }),
  busy: false,
  log: [],
  settings: { ...DEFAULT_SETTINGS, ...store.get<Partial<TripSettings>>("settings", {}) },
  settingsOpen: false,
  settingsError: null,
  history: store.get<HistoryPoint[]>("history", []),
  reminder: store.get("reminder", { on: false, time: "09:00" }),
  toast: "",
  update: null,
};
setLang(store.get<Lang>("lang", "en"));
setCurrency(store.get<Currency>("currency", "USD"));
setRates(store.get("rates", null));

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cityName = (s: { he: string; en: string }) => (getLang() === "he" ? s.he : s.en);
const LEG_SLOT: Record<LegId, number> = { coupleOut: 1, coupleToStop: 2, familyToStop: 3, stopToClj: 4, return: 5 };
const place = (code: string) => placeName(code, getLang());
const hubCode = () => codes(state.settings.hub)[0] ?? "";
const legLabel = (id: LegId, city: string) =>
  tLeg(id, { city, home: place(state.settings.home), hub: place(hubCode()), dest: place(state.settings.dest) });

async function openUrl(url: string) {
  if (isNative()) await Browser.open({ url });
  else window.open(url, "_blank", "noopener");
}

// ---------------------------------------------------------------- rows for the chart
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
  for (const it of state.saved?.itineraries ?? []) {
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
  for (const r of recordedFor(state.settings)) {
    out.push({
      key: "r-" + r.en,
      name: cityName(r),
      total: r.totalUsd,
      recorded: true,
      note: getLang() === "he" ? r.noteHe : r.noteEn,
      segments: [],
    });
  }
  return out.sort((a, b) => a.total - b.total);
}

// ---------------------------------------------------------------- render
function render() {
  const app = document.getElementById("app")!;
  const all = rows();
  const best = all[0];
  app.innerHTML = `
  <header>
    <div>
      <h1>${esc(state.settings.tripName || t("title"))}</h1>
      <p class="sub">${esc(subtitle())}</p>
    </div>
    <div class="head-act">${countdown()}<select id="cur" aria-label="${t("currency")}">${CURRENCIES.map((c) => `<option ${c === getCurrency() ? "selected" : ""}>${c}</option>`).join("")}</select><button class="lang" id="lang">${getLang() === "he" ? "EN" : "עב"}</button></div>
  </header>

  ${state.update ? `<div class="update"><span>${t("updateAvail", { n: state.update.build })}</span><button class="book" data-url="${esc(state.update.apkUrl)}">${t("updateNow")}</button></div>` : ""}

  ${rateLine()}
  <section class="kpis">
    <div class="kpi"><span class="label">${t("bestNow")}</span><span class="value">${best ? usd(best.total) : "—"}</span>
      <span class="hint">${best ? esc(best.name) + (best.recorded ? " · " + t("recorded") : "") : ""}</span></div>
    <div class="kpi"><span class="label">${t("record")}</span><span class="value">${usd(state.lowest)}</span>
      <span class="hint">${t("lastSearch")}: ${state.saved ? new Date(state.saved.time).toLocaleString(getLang() === "he" ? "he-IL" : "en-GB", { dateStyle: "short", timeStyle: "short" }) : t("never")}</span></div>
  </section>

  <section class="card">
    <details id="settings" ${state.settingsOpen ? "open" : ""}><summary><span>${t("settings")}</span><span class="muted small">${settingsSummary()}</span></summary>
    ${settingsForm()}</details>
  </section>

  <section class="card">
    <h2>${t("timeline")}</h2>
    ${timeline(state.saved?.itineraries.find((i) => i.complete) ?? null)}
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

  ${state.history.some((h) => h.best != null) ? `<section class="card"><h2>${t("history")}</h2>
    ${historyChart(state.history, state.lowest, (iso) => new Date(iso).toLocaleDateString(getLang() === "he" ? "he-IL" : "en-GB", { day: "2-digit", month: "2-digit" }))}
    <p class="muted small"><span class="ref-key"></span> ${t("record")}</p></section>` : ""}

  <section class="card">
    <div class="row-head"><h2>${t("details")}</h2><button class="link" id="share">${t("share")}</button></div>
    ${all.map(detail).join("")}
  </section>

  <section class="card">
    <h2>${t("search")}</h2>
    ${isNative() ? searchPanel() : `<p class="muted">${t("webOnly")}</p>`}
  </section>

  ${hotelsCard()}

  <p class="muted small">${t("note")}</p>
  <p class="muted small">v1.0.${BUILD}</p>
  <div class="tip" id="tip" hidden></div>
  ${state.toast ? `<div class="toast">${esc(state.toast)}</div>` : ""}`;
  bind();
}

function subtitle(): string {
  const S = state.settings;
  const arrow = getLang() === "he" ? " ← " : " → ";
  return [place(S.home), place(hubCode()), t("stopover"), place(S.dest) + (S.destEventName ? ` (${S.destEventName})` : "")].join(arrow);
}

function timeline(it: Itinerary | null): string {
  const S = state.settings;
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

function settingsSummary(): string {
  const S = state.settings;
  return `${shortDate(S.hubOutDate)}.${S.hubOutDate.slice(2, 4)} – ${shortDate(S.returnDate)}.${S.returnDate.slice(2, 4)} · ${S.hubPax + S.homePax} ${t("travellers")}`;
}

function settingsForm(): string {
  const S = state.settings;
  const field = (k: keyof TripSettings, label: string, type = "date", extra = "") =>
    `<label class="field"><span>${label}</span><input type="${type}" data-set="${k}" value="${esc(String(S[k]))}" ${extra}></label>`;
  const num = (k: keyof TripSettings, label: string, min: number, max: number) =>
    `<label class="field"><span>${label}</span><input type="number" inputmode="numeric" min="${min}" max="${max}" data-set="${k}" value="${S[k]}"></label>`;
  const code = (k: keyof TripSettings, label: string) => field(k, label, "text", 'autocapitalize="characters" spellcheck="false"');
  const cities = BUILTIN_STOPOVERS.map(
    (c) => `<label class="chip"><input type="checkbox" data-city="${stopoverId(c)}" ${S.stopovers.includes(stopoverId(c)) ? "checked" : ""}> ${esc(cityName(c))}</label>`,
  ).join("");
  return `<div class="form">
    <div class="wide">${field("tripName", t("fTripName"), "text")}</div>
    ${code("home", t("fHome"))}
    ${code("dest", t("fDest"))}
    <div class="wide">${code("hub", t("fHub"))}</div>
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
  <div class="form">${`<div class="wide">${code("extraStopovers", t("fExtra"))}</div>`}</div>
  ${state.settingsError ? `<p class="error">${t(state.settingsError as "errMissing")}</p>` : ""}
  <div class="form-actions"><button class="primary" id="save">${t("save")}</button><button class="link" id="reset">${t("reset")}</button></div>`;
}

function rateLine(): string {
  const c = getCurrency();
  if (c === "USD") return "";
  const r = getRates();
  if (!r) return `<p class="muted small rate">${t("rateMissing")}</p>`;
  const sym = c === "EUR" ? "€" : "₪";
  return `<p class="muted small rate">${t("rateNote", { date: r.date.split("-").reverse().join("."), rate: sym + r[c].toFixed(c === "EUR" ? 3 : 2) })}</p>`;
}

function countdown(): string {
  const n = daysUntil(state.settings.hubOutDate);
  return n > 0 ? `<span class="count">${t("daysLeft", { n })}</span>` : "";
}

function hotelsCard(): string {
  const S = state.settings;
  const h = hotelLinks(S, getLang());
  return `<section class="card"><h2>${t("hotels", { dest: place(S.dest) })}</h2>
    <p class="muted small">${t("hotelsHint", { from: shortDate(S.destBy.slice(0, 10)), to: shortDate(S.returnDate), n: S.hubPax + S.homePax, rooms: h.rooms })}</p>
    <div class="form-actions"><button class="book" data-url="${esc(h.booking)}">Booking</button>
    <button class="link" data-url="${esc(h.expedia)}">Expedia</button><button class="link" data-url="${esc(h.google)}">Google Hotels</button></div></section>`;
}

function shareSummary(): string {
  const it = state.saved?.itineraries.find((i) => i.complete);
  const lines = [t("title") + " - " + settingsSummary()];
  if (it) {
    lines.push(`${t("bestNow")}: ${cityName(it.stopover)} ${usd(it.total)}`);
    for (const l of LEG_ORDER) {
      const o = it.legs[l];
      if (o) lines.push(`• ${legLabel(l, cityName(it.stopover))}: ${o.from}→${o.to} ${shortDate(o.depDate)}${o.depTime ? " " + o.depTime : ""} ${usd(o.totalUsd)}\n  ${o.bookUrl}`);
    }
  } else {
    for (const r of recordedFor(state.settings)) lines.push(`• ${cityName(r)}: ${usd(r.totalUsd)}`);
  }
  return lines.join("\n");
}

function chart(all: Row[]): string {
  if (!all.length) return "";
  const max = Math.max(...all.map((r) => r.total), state.lowest) * 1.05;
  const pct = (v: number) => (v / max) * 100;
  const legend = LEG_ORDER.map(
    (l) => `<span class="key"><i class="sw s${LEG_SLOT[l]}"></i>${esc(legLabel(l, t("stopover")))}</span>`,
  ).join("") + `<span class="key"><i class="sw rec"></i>${t("noBreakdown")}</span>`;
  const bars = all
    .map((r) => {
      const fill = r.recorded
        ? `<div class="segm rec" style="width:${pct(r.total)}%" data-tip="${esc(r.name)}: ${usd(r.total)}"></div>`
        : r.segments
            .map((s) => `<div class="segm s${LEG_SLOT[s.leg]}" style="width:${pct(s.value)}%" data-tip="${esc(legLabel(s.leg, r.name))}: ${usd(s.value)}"></div>`)
            .join("");
      return `<div class="bar-row">
        <div class="bar-name">${esc(r.name)}${r.recorded ? ` <small>${t("recorded")}</small>` : ""}</div>
        <div class="bar-track">${fill}<div class="base" style="inset-inline-start:${pct(state.lowest)}%"></div></div>
        <div class="bar-val">${usd(r.total)}</div>
      </div>`;
    })
    .join("");
  return `<div class="legend">${legend}</div><div class="bars">${bars}</div>
    <p class="muted small"><span class="base-key"></span> ${t("record")} ${usd(state.lowest)}</p>`;
}

function table(all: Row[]): string {
  const head = `<tr><th>${t("stopover")}</th>${LEG_ORDER.map((l) => `<th>${esc(legLabel(l, t("stopover")))}</th>`).join("")}<th>${t("total")}</th></tr>`;
  const body = all
    .map((r) => `<tr><td>${esc(r.name)}</td>${LEG_ORDER.map((l) => {
      const s = r.segments.find((x) => x.leg === l);
      return `<td class="num">${s ? usd(s.value) : "—"}</td>`;
    }).join("")}<td class="num"><b>${usd(r.total)}</b></td></tr>`)
    .join("");
  return `<div class="table-wrap"><table>${head}${body}</table></div>`;
}

function offerLine(o: Offer): string {
  const time = o.depTime ? " " + o.depTime : "";
  const stops = o.stops ? t("stopsN", { n: o.stops }) : t("stops0");
  return `${o.from}→${o.to} · ${shortDate(o.depDate)}${time} · ${esc(o.airlines.join("/"))} · ${stops} · ${t("pax", { n: o.pax })}`;
}

/** Default search links for a leg when no priced offer exists yet. */
function fallbackLinks(leg: LegId, airports: string[]): string {
  const L = legsFor(state.settings)[leg];
  const from = L.from === "stopover" ? airports[0] : L.from[0];
  const to = L.to === "stopover" ? airports[0] : L.to[0];
  const date = leg === "stopToClj" ? L.dates[L.dates.length - 1] : L.dates[0];
  if (!date) return "";
  return `<button class="link" data-url="${esc(googleFlightsUrl(from, to, date, L.pax, getLang()))}">${t("searchLeg")}</button>
    <button class="link" data-url="${esc(wizzUrl(from, to, date, L.pax, getLang()))}">${t("searchWizz")}</button>`;
}

function detail(r: Row): string {
  const stop = r.itinerary?.stopover ?? enabledStopovers(state.settings).find((s) => r.name.includes(cityName(s)));
  const airports = stop?.airports ?? ["OTP"];
  const legs = LEG_ORDER.map((l) => {
    const o = r.itinerary?.legs[l];
    return `<li><i class="sw s${LEG_SLOT[l]}"></i><div class="leg"><b>${esc(legLabel(l, r.name.split(" ")[0]))}</b>
      <span>${o ? offerLine(o) : r.recorded ? "" : t("missing")}</span></div>
      <div class="leg-act">${o ? `<span class="price">${usd(o.totalUsd)}</span><button class="book" data-url="${esc(o.bookUrl)}">${t("book")}</button>` : fallbackLinks(l, airports)}</div></li>`;
  }).join("");
  return `<details><summary><span>${esc(r.name)}</span><b>${usd(r.total)}</b></summary>
    ${r.note ? `<p class="muted small">${esc(r.note)}</p>` : ""}<ul class="legs">${legs}</ul></details>`;
}

function searchPanel(): string {
  return `<div class="sources">${t("sources")}:
      <label><input type="checkbox" data-src="google" ${state.sources.google ? "checked" : ""}> Google Flights</label>
      <label><input type="checkbox" data-src="wizz" ${state.sources.wizz ? "checked" : ""}> Wizz Air</label></div>
    <button class="primary" id="go" ${state.busy ? "disabled" : ""}>${state.busy ? t("searching") : t("searchNow")}</button>
    <div class="reminder"><label><input type="checkbox" id="rem-on" ${state.reminder.on ? "checked" : ""}> ${t("reminder")}</label>
      <input type="time" id="rem-time" value="${state.reminder.time}"></div>
    <ul class="log">${state.log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
}

// ---------------------------------------------------------------- events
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
      state.sources[c.dataset.src as "google" | "wizz"] = c.checked;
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
    const r = await shareText(t("title"), shareSummary());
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
  if (save) save.onclick = () => {
    const next: TripSettings = { ...state.settings, stopovers: [] };
    document.querySelectorAll<HTMLInputElement>("[data-set]").forEach((inp) => {
      const k = inp.dataset.set as keyof TripSettings;
      (next as any)[k] = inp.type === "number" ? Number(inp.value) : inp.value;
    });
    document.querySelectorAll<HTMLInputElement>("[data-city]").forEach((c) => c.checked && next.stopovers.push(c.dataset.city!));
    next.home = next.home.trim().toUpperCase();
    next.dest = next.dest.trim().toUpperCase();
    next.hub = codes(next.hub).join(",");
    next.extraStopovers = codes(next.extraStopovers).join(",");
    if (next.meetDaysMax < next.meetDaysMin) next.meetDaysMax = next.meetDaysMin;
    state.settingsError = validate(next);
    if (!state.settingsError) {
      const changed = JSON.stringify(next) !== JSON.stringify(state.settings);
      state.settings = next;
      store.set("settings", next);
      if (changed) {
        state.saved = null; // results were for other dates
        store.set("lastSearch", null);
      }
      state.settingsOpen = false;
    }
    render();
  };
  const reset = document.getElementById("reset");
  if (reset) reset.onclick = () => {
    state.settings = { ...DEFAULT_SETTINGS };
    store.set("settings", state.settings);
    state.settingsError = null;
    render();
  };
  const go = document.getElementById("go");
  if (go) go.onclick = () => void runSearch();
}

async function runSearch() {
  const err = validate(state.settings);
  if (err) {
    state.settingsError = err;
    state.settingsOpen = true;
    render();
    return;
  }
  state.busy = true;
  state.log = [];
  render();
  const lang = getLang();
  const wizz = new WizzClient(nativeHttp, lang);
  const off = new Set<string>();
  const cache = new Map<string, Promise<Offer[]>>();
  const say = (m: string) => {
    state.log.push(m);
    render();
  };

  // Runs at most 4 requests at a time so a full search takes about a minute, not ten.
  let active = 0;
  const waiting: (() => void)[] = [];
  const limit = async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (active >= 4) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
  const strikes = new Map<string, number>();
  const guarded = async (name: string, fn: () => Promise<Offer[]>): Promise<Offer[]> => {
    if (off.has(name)) return [];
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await limit(fn);
        strikes.set(name, 0);
        return r;
      } catch (e) {
        if (e instanceof GoogleBlocked || e instanceof WizzBlocked) {
          // A single refusal is often a hiccup: wait and retry; give up on the source after repeated refusals.
          const n = (strikes.get(name) ?? 0) + 1;
          strikes.set(name, n);
          if (n >= 4 && !off.has(name)) {
            off.add(name);
            say(t("blocked", { src: name }));
            return [];
          }
          await new Promise((r) => setTimeout(r, 2500));
        } else if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500)); // e.g. a passing 503: try once more
        } else {
          say(t("failed", { src: name, err: (e as Error).message.slice(0, 80) }));
          return [];
        }
      }
    }
    return [];
  };
  const cached = (key: string, fn: () => Promise<Offer[]>) => {
    if (!cache.has(key)) cache.set(key, fn());
    return cache.get(key)!;
  };
  const route = async (from: string, to: string, dates: string[], pax: number): Promise<Offer[]> => {
    const jobs: Promise<Offer[]>[] = [];
    if (state.sources.google)
      for (const d of dates) jobs.push(cached(`g-${from}-${to}-${d}-${pax}`, () => guarded("Google", () => searchGoogle(nativeHttp, from, to, d, pax, lang))));
    if (state.sources.wizz) {
      const sorted = [...dates].sort();
      jobs.push(
        cached(`w-${from}-${to}-${sorted[0]}-${sorted[sorted.length - 1]}-${pax}`, () =>
          guarded("Wizz", () => wizz.search(from, to, sorted[0], pax, sorted[sorted.length - 1]))).then((o) => o.filter((x) => dates.includes(x.depDate))),
      );
    }
    return (await Promise.all(jobs)).flat();
  };

  try {
    const its = await buildItineraries(
      state.settings,
      async (froms, tos, dates, pax) => {
        const pairs: Promise<Offer[]>[] = [];
        for (const f of froms) for (const to of tos) if (f !== to) pairs.push(route(f, to, dates, pax));
        return (await Promise.all(pairs)).flat();
      },
      (s) => say(t("searchCity", { city: cityName(s) })),
    );
    state.saved = { time: new Date().toISOString(), itineraries: its };
    store.set("lastSearch", state.saved);
    const complete = its.filter((i) => i.complete);
    say(complete.length ? t("done", { n: complete.length }) : t("noneFound"));
    const byCity: Record<string, number> = {};
    for (const i of complete) byCity[i.stopover.en] = Math.round(i.total);
    state.history = [...state.history, { time: state.saved.time, best: complete[0] ? Math.round(complete[0].total) : null, byCity }].slice(-100);
    store.set("history", state.history);
    const best = complete[0]?.total;
    if (best && best < state.lowest) {
      state.lowest = Math.round(best);
      store.set("lowest", state.lowest);
      say(t("newLow") + " " + usd(best));
    }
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
  const have = getRates();
  if (have && store.get("ratesFetched", "") === today) return;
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
void loadRates();

void checkForUpdate().then((u) => {
  state.update = u;
  if (u) render();
});

onReminderTap(() => {
  if (!state.busy) void runSearch();
});
render();
