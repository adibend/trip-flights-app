// Web admin page (served at /admin/ on the app's Cloudflare server, home IP only).
// Same data and rules as the admin tab in the app: only a verified adibend@gmail.com sees anything.
import "@fontsource-variable/manrope";
import "./style.css";
import "./admin-web.css";
import { ADMIN_EMAIL, AI_LIMIT_MAX, AI_LIMIT_MIN, authMessage, today, type CloudError, type CloudTrip, type LogEntry, type LogKind, type Profile } from "./cloud";
import { FirebaseCloud } from "./cloud-firebase";
import { RELEASE_LABELS_EN, fetchReleases, fetchRuns, releasesCard, type BuildRun, type Release } from "./releases";

const root = document.getElementById("admin")!;
const cloud = new FirebaseCloud(0);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const AUTH_TEXT: Record<string, string> = {
  authWrong: "Wrong email or password.",
  authTooMany: "Too many tries. Wait a few minutes.",
  authNetwork: "No connection.",
  authCancelled: "Sign-in was cancelled.",
  authGoogleSetup: "Google sign-in isn't set up for this address yet (Firebase → Authentication → Settings → Authorized domains).",
  authBadEmail: "That email doesn't look right.",
  authFailed: "Sign-in didn't work.",
};

const state: {
  me: Profile | null;
  users: Profile[];
  open: Record<string, { trips: CloudTrip[]; errors: CloudError[] } | "loading">;
  error: string;
  note: string;
  busy: boolean;
  email: string;
  logs: LogEntry[];
  logKind: LogKind | "all";
  rel: { releases: Release[]; runs: BuildRun[]; error: string; loading: boolean };
} = { me: null, users: [], open: {}, error: "", note: "", busy: false, email: "", logs: [], logKind: "all", rel: { releases: [], runs: [], error: "", loading: false } };

const isAdmin = () => !!state.me && state.me.email === ADMIN_EMAIL && state.me.verified;

function signInView(): string {
  return `<main class="aw-narrow"><section class="card">
    <h1 class="aw-title">Trip Flights admin</h1>
    <p class="muted">Sign in with the admin account.</p>
    <button class="google" id="g">Continue with Google</button>
    <p class="or"><span>or</span></p>
    <div class="form">
      <label class="field wide"><span>Email</span><input id="email" type="email" autocomplete="email" value="${esc(state.email)}"></label>
      <label class="field wide"><span>Password</span><input id="pass" type="password" autocomplete="current-password"></label>
    </div>
    ${state.error ? `<p class="error">${esc(state.error)}</p>` : ""}
    <button class="primary" id="go" ${state.busy ? "disabled" : ""}>${state.busy ? "Please wait…" : "Sign in"}</button>
  </section></main>`;
}

function deniedView(): string {
  return `<main class="aw-narrow"><section class="card">
    <h1 class="aw-title">Admins only</h1>
    <p>${esc(state.me!.email)} isn't the admin account${state.me!.email === ADMIN_EMAIL && !state.me!.verified ? " yet: confirm the email first (link in your inbox), then reload" : ""}.</p>
    <button class="link" id="out">Sign out</button>
  </section></main>`;
}

function dashboard(): string {
  const day = today();
  const users = [...state.users].sort((a, b) => (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0) || b.lastSeen.localeCompare(a.lastSeen));
  const count = (s: string) => users.filter((u) => u.status === s).length;
  const aiToday = users.reduce((n, u) => n + (u.aiDay === day ? u.aiToday : 0), 0);
  const newest = Math.max(0, ...users.map((u) => u.build));
  const kpi = (l: string, v: number) => `<div class="akpi"><span>${l}</span><b>${v}</b></div>`;
  const row = (u: Profile) => {
    const used = u.aiDay === day ? u.aiToday : 0;
    const open = state.open[u.uid];
    const me = u.email === ADMIN_EMAIL;
    const details = open === "loading" ? `<tr class="aw-det"><td colspan="8">Loading…</td></tr>` : open ? `<tr class="aw-det"><td colspan="8">
      <div class="aw-cols"><div><h3>Trips (${open.trips.length})</h3>${open.trips.length ? `<ul class="admin-list">${open.trips.map((t) => `<li><b>${esc(t.name)}</b> <span class="muted small">${t.kind === "group" ? "group" : "simple"} · ${t.lowest != null ? "$" + Math.round(t.lowest).toLocaleString("en-US") : "—"} · ${when(t.updatedAt)}</span></li>`).join("")}</ul>` : `<p class="muted small">No trips.</p>`}</div>
      <div><h3>Errors (${open.errors.length})</h3>${open.errors.length ? `<ul class="admin-list">${open.errors.map((e) => `<li><span class="muted small">${when(e.time)} · build ${e.build} · ${esc(e.where)}</span><br>${esc(e.message)}</li>`).join("")}</ul>` : `<p class="muted small">No errors.</p>`}</div></div>
    </td></tr>` : "";
    return `<tr class="${u.status}">
      <td><b>${esc(u.name || u.email)}</b>${me ? ` <span class="ai-badge">admin</span>` : ""}<br><span class="muted small">${esc(u.email)}</span></td>
      <td><span class="chip ${u.status}">${u.status === "active" ? "Approved" : u.status === "blocked" ? "Blocked" : "Waiting"}</span></td>
      <td>${when(u.lastSeen)}</td>
      <td>${u.build ? `build ${u.build}${u.build < newest ? ` <span class="warn">old</span>` : ""}` : "—"}</td>
      <td>${u.tripCount}</td>
      <td>${used} / ${u.aiDailyLimit}<br><span class="muted small">${u.aiCalls} total</span></td>
      <td class="aw-act">${me ? "" : `
        ${u.status !== "active" ? `<button class="book" data-status="${u.uid}" data-to="active">${u.status === "blocked" ? "Unblock" : "Approve"}</button>` : ""}
        ${u.status !== "blocked" ? `<button class="link danger" data-status="${u.uid}" data-to="blocked">Block</button>` : ""}
        <span class="limit"><input type="number" min="${AI_LIMIT_MIN}" max="${AI_LIMIT_MAX}" step="5" value="${u.aiDailyLimit}" data-limit="${u.uid}"><button class="link" data-save="${u.uid}">Save limit</button></span>`}</td>
      <td><button class="link" data-open="${u.uid}">${open ? "Hide" : "Trips & errors"}</button></td>
    </tr>${details}`;
  };
  return `<main class="aw-wide">
    <header class="aw-head"><h1 class="aw-title">Trip Flights admin</h1><span class="muted small">${esc(state.me!.email)}</span><span class="sp"></span><button class="link" id="refresh">Refresh</button><button class="link" id="out">Sign out</button></header>
    <div class="akpis aw-kpis">${kpi("Users", users.length)}${kpi("Waiting", count("pending"))}${kpi("Approved", count("active"))}${kpi("Blocked", count("blocked"))}${kpi("AI today", aiToday)}${kpi("AI all time", users.reduce((n, u) => n + u.aiCalls, 0))}</div>
    <p class="muted small">${aiToday} AI requests today across everyone. Groq's free plan allows about 1,000 a day.</p>
    ${state.note ? `<p class="ok">${esc(state.note)}</p>` : ""}${state.error ? `<p class="error">${esc(state.error)}</p>` : ""}
    <section class="card aw-table"><table>
      <thead><tr><th>User</th><th>Status</th><th>Last seen</th><th>App</th><th>Trips</th><th>AI today</th><th>Actions</th><th></th></tr></thead>
      <tbody>${users.map(row).join("")}</tbody>
    </table></section>
    ${activity()}
    ${releasesCard(state.rel, RELEASE_LABELS_EN, esc, when, state.users.filter((u) => u.build > 0).map((u) => ({ name: u.name || u.email, build: u.build })))}
  </main>`;
}

const LOG_NAMES: Record<LogKind | "all", string> = { all: "All", feedback: "Feedback", alert: "Price alerts", signin: "Sign-in", search: "Search", ai: "AI", error: "Error", admin: "Admin" };
function activity(): string {
  const list = state.logs.filter((l) => state.logKind === "all" || l.kind === state.logKind);
  return `<section class="card"><div class="aw-head"><h2>Activity log</h2><span class="sp"></span><button class="link" id="aw-report" title="Everything in one file: people, activity, error reports and recent builds. Attach it in the chat to have it checked.">Download report</button>
    <div class="seg">${(Object.keys(LOG_NAMES) as (LogKind | "all")[]).map((k) => `<button data-logkind="${k}" class="${state.logKind === k ? "on" : ""}">${LOG_NAMES[k]}</button>`).join("")}</div></div>
    ${list.length ? `<ul class="log-list">${list.map((l) => `<li class="lk-${l.kind}"><span class="muted small">${when(l.time)} · ${esc(l.email)}${l.build ? ` · build ${l.build}` : ""}</span><br><b>${LOG_NAMES[l.kind]}</b> ${esc(l.message)}</li>`).join("")}</ul>` : `<p class="muted small">No activity yet.</p>`}
  </section>`;
}

/** Web sign-in errors in plain words, with the Firebase setting to fix where there is one. */
function webAuthError(e: unknown): string {
  const code = String((e as { code?: string })?.code ?? "");
  if (code === "auth/unauthorized-domain")
    return `Google sign-in isn't allowed on ${location.hostname} yet. In Firebase: Authentication → Settings → Authorized domains → Add domain → ${location.hostname}.`;
  if (code === "auth/operation-not-allowed")
    return "Google sign-in is turned off. In Firebase: Authentication → Sign-in method → Add new provider → Google → Enable → Save.";
  if (code === "auth/popup-blocked") return "The browser blocked the Google window. Allow pop-ups for this site and try again.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "The Google window was closed before signing in.";
  const key = authMessage(e);
  return key === "authFailed" ? `${AUTH_TEXT.authFailed} (${code || (e instanceof Error ? e.message.slice(0, 120) : "unknown error")})` : AUTH_TEXT[key] ?? AUTH_TEXT.authFailed;
}

/** One JSON file with people, the last 500 activity lines, each person's error reports and recent builds. */
async function downloadReport(btn: HTMLButtonElement) {
  btn.disabled = true;
  btn.textContent = "Preparing…";
  try {
    const [users, logs] = await Promise.all([cloud.listUsers(), cloud.recentLogs(500)]);
    const errors: Record<string, CloudError[]> = {};
    await Promise.all(users.map(async (u) => { errors[u.email || u.uid] = await cloud.userErrors(u.uid).catch(() => []); }));
    const report = {
      made: new Date().toISOString(),
      users: users.map(({ uid, email, name, status, verified, build, lastSeen, createdAt, aiToday, aiCalls, aiDailyLimit, tripCount }) => ({ uid, email, name, status, verified, build, lastSeen, createdAt, aiToday, aiCalls, aiDailyLimit, tripCount })),
      logs,
      errors,
      builds: state.rel.runs,
      releases: state.rel.releases.map((r) => ({ version: r.version, build: r.build, date: r.date })),
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    a.download = `trip-flights-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) {
    state.error = `Couldn't build the report: ${e instanceof Error ? e.message : String(e)}`;
  }
  render();
}

function render() {
  root.innerHTML = !state.me ? signInView() : !isAdmin() ? deniedView() : dashboard();
  bind();
}

async function loadReleases() {
  state.rel.loading = true;
  try {
    [state.rel.releases, state.rel.runs] = await Promise.all([fetchReleases(), fetchRuns()]);
    state.rel.error = "";
  } catch (e) {
    state.rel.error = `Couldn't load releases: ${e instanceof Error ? e.message : String(e)}`;
  }
  state.rel.loading = false;
}

async function load() {
  void loadReleases().then(render);
  try {
    [state.users, state.logs] = await Promise.all([cloud.listUsers(), cloud.recentLogs(200).catch(() => [] as LogEntry[])]);
    state.error = "";
  } catch (e) {
    state.error = `Couldn't load users: ${e instanceof Error ? e.message : String(e)}`;
  }
  render();
}

async function act(fn: () => Promise<void>, note: string) {
  try {
    await fn();
    state.note = note;
    state.error = "";
  } catch (e) {
    state.error = e instanceof Error ? e.message : String(e);
  }
  await load();
}

function bind() {
  const on = (id: string, fn: () => void) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? "";
  const signIn = async (fn: () => Promise<void>) => {
    state.busy = true;
    state.error = "";
    render();
    try {
      await fn();
    } catch (e) {
      state.error = webAuthError(e);
    }
    state.busy = false;
    render();
  };
  // Read the fields before signIn re-renders the form (which empties them).
  on("go", () => {
    const email = val("email").trim(), pass = val("pass");
    state.email = email;
    if (!email || !pass) { state.error = "Enter your email and password."; render(); return; }
    void signIn(() => cloud.signIn(email, pass));
  });
  on("g", () => void signIn(() => cloud.signInGoogle()));
  on("out", () => void cloud.signOut());
  on("refresh", () => void load());
  const rep = root.querySelector<HTMLButtonElement>("#aw-report");
  if (rep) rep.onclick = () => void downloadReport(rep);
  root.querySelectorAll<HTMLButtonElement>("[data-logkind]").forEach((b) => (b.onclick = () => {
    state.logKind = b.dataset.logkind as LogKind | "all";
    render();
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-status]").forEach((b) => (b.onclick = () =>
    void act(() => cloud.updateUser(b.dataset.status!, { status: b.dataset.to as "active" | "blocked" }, state.users.find((u) => u.uid === b.dataset.status)?.email), b.dataset.to === "active" ? "Approved" : "Blocked")));
  root.querySelectorAll<HTMLButtonElement>("[data-save]").forEach((b) => (b.onclick = () => {
    const inp = root.querySelector<HTMLInputElement>(`[data-limit="${b.dataset.save}"]`)!;
    void act(() => cloud.updateUser(b.dataset.save!, { aiDailyLimit: Number(inp.value) }, state.users.find((u) => u.uid === b.dataset.save)?.email), "Daily AI limit saved");
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => (b.onclick = async () => {
    const uid = b.dataset.open!;
    if (state.open[uid]) { delete state.open[uid]; render(); return; }
    state.open[uid] = "loading";
    render();
    const [trips, errors] = await Promise.all([cloud.userTrips(uid).catch(() => []), cloud.userErrors(uid).catch(() => [])]);
    state.open[uid] = { trips, errors };
    render();
  }));
}

cloud.watch((p) => {
  state.me = p;
  if (isAdmin()) void load();
  else render();
});
render();
