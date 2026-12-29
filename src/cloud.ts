// Accounts, trip sync, error reports and the admin data, on Firebase (Auth + Firestore, free plan).
// The app works fully without signing in; an account adds sync, the shared AI and the admin view.
// Security is in firestore.rules: people see only their own data, the admin sees everyone's.
export const ADMIN_EMAIL = "adibend@gmail.com";
export const DEFAULT_AI_LIMIT = 30;
export const AI_LIMIT_MIN = 5;
export const AI_LIMIT_MAX = 200;

export type Status = "pending" | "active" | "blocked";
export interface Profile {
  uid: string;
  email: string;
  name: string;
  status: Status;
  admin: boolean;
  verified: boolean;
  /** Set when the account data couldn't be loaded or saved (shown on the account card). */
  problem?: string;
  createdAt: string;
  lastSeen: string;
  build: number;
  aiDailyLimit: number;
  aiDay: string;
  aiToday: number;
  aiCalls: number;
  aiTokens: number;
  tripCount: number;
  prefs: Prefs;
  /** Anonymous ids this person used before signing in (their searches then are theirs). */
  anonUids?: string[];
}
/** Settings that follow the person to any phone they sign in on. */
export interface Prefs { lang?: "en" | "he"; currency?: string }
export interface CloudTrip { id: string; name: string; kind: string; updatedAt: string; lowest: number | null; emailAlerts?: boolean; data: string }
export interface CloudError { time: string; build: number; where: string; message: string }
/** The email that log lines of an anonymous session carry. */
export const ANON_EMAIL = "anonymous";
/** One line of the activity log the admin sees: sign-ins, searches, AI use, errors, admin actions. */
export type LogKind = "signin" | "search" | "ai" | "error" | "admin" | "feedback" | "alert";
export interface LogEntry { time: string; uid: string; email: string; build: number; kind: LogKind; message: string }

export interface Cloud {
  /** Called with the signed-in profile (or null) whenever it changes. */
  watch(cb: (p: Profile | null) => void): void;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string, name: string): Promise<void>;
  signInGoogle(): Promise<void>;
  resetPassword(email: string): Promise<void>;
  resendVerification(): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  idToken(): Promise<string | null>;
  /** Uploads changed trips and removes deleted ones (everyone except blocked people). */
  syncTrips(trips: CloudTrip[]): Promise<void>;
  /** Trips stored for this account (used after signing in on a new phone). */
  myTrips(): Promise<CloudTrip[]>;
  reportError(where: string, message: string): void;
  savePrefs(prefs: Prefs): Promise<void>;
  /**
   * Starts an anonymous session when nobody is signed in, so searches are logged under an anonymous
   * id. Signing in later keeps that id's history (the same account, or noted on the account).
   */
  startAnonymous(): Promise<void>;
  /** True when there is any session, anonymous included (the server accepts its token). */
  hasUser(): boolean;
  /** Adds a line to the activity log (anonymous sessions included; no-op with no session). */
  log(kind: LogKind, message: string): void;
  /** Newest activity across everyone (admin only). */
  recentLogs(max?: number): Promise<LogEntry[]>;
  // admin
  listUsers(): Promise<Profile[]>;
  /** `who` (the person's email) only makes the activity log readable. */
  updateUser(uid: string, patch: Partial<Pick<Profile, "status" | "aiDailyLimit">>, who?: string): Promise<void>;
  userTrips(uid: string): Promise<CloudTrip[]>;
  userErrors(uid: string): Promise<CloudError[]>;
}

export const today = () => new Date().toISOString().slice(0, 10);
/** Activity-log line for an admin change, e.g. "approved sam@x.com; AI limit 10 a day". */
export function adminMessage(who: string, patch: Partial<Pick<Profile, "status" | "aiDailyLimit">>): string {
  const parts: string[] = [];
  if (patch.status === "active") parts.push(`approved ${who}`);
  else if (patch.status === "blocked") parts.push(`blocked ${who}`);
  else if (patch.status) parts.push(`set ${who} to waiting`);
  if (patch.aiDailyLimit != null) parts.push(`${parts.length ? "" : who + ": "}AI limit ${patch.aiDailyLimit} a day`);
  return parts.join("; ");
}

export const clampLimit = (n: number) => Math.min(AI_LIMIT_MAX, Math.max(AI_LIMIT_MIN, Math.round(Number(n) || DEFAULT_AI_LIMIT)));

/** Firebase error codes in words people understand. */
export function authMessage(e: unknown): string {
  const code = String((e as { code?: string })?.code ?? (e as Error)?.message ?? e);
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(code)) return "authWrong";
  if (/email-already-in-use/.test(code)) return "authExists";
  if (/weak-password/.test(code)) return "authWeak";
  if (/invalid-email/.test(code)) return "authBadEmail";
  if (/too-many-requests/.test(code)) return "authTooMany";
  if (/network/.test(code)) return "authNetwork";
  if (/cancel|canceled|cancelled|12501/.test(code)) return "authCancelled";
  if (/DEVELOPER_ERROR|10:|sha|oauth|client/i.test(code)) return "authGoogleSetup";
  return "authFailed";
}

export function toProfile(uid: string, d: Record<string, any>): Profile {
  return {
    uid,
    email: String(d.email ?? ""),
    name: String(d.name ?? ""),
    status: (["pending", "active", "blocked"].includes(d.status) ? d.status : "pending") as Status,
    admin: String(d.email ?? "").toLowerCase() === ADMIN_EMAIL,
    verified: d.verified === true,
    createdAt: String(d.createdAt ?? ""),
    lastSeen: String(d.lastSeen ?? ""),
    build: Number(d.build ?? 0),
    aiDailyLimit: clampLimit(d.aiDailyLimit ?? DEFAULT_AI_LIMIT),
    aiDay: String(d.aiDay ?? ""),
    aiToday: Number(d.aiToday ?? 0),
    aiCalls: Number(d.aiCalls ?? 0),
    aiTokens: Number(d.aiTokens ?? 0),
    tripCount: Number(d.tripCount ?? 0),
    anonUids: Array.isArray(d.anonUids) ? d.anonUids.map(String) : [],
    prefs: d.prefs && typeof d.prefs === "object" ? { lang: d.prefs.lang === "he" ? "he" : d.prefs.lang === "en" ? "en" : undefined, currency: typeof d.prefs.currency === "string" ? d.prefs.currency : undefined } : {},
  };
}

// ---------------------------------------------------------------- workbench stand-in
/** In-memory accounts for the workbench test (no network): same behaviour as the rules allow. */
export class FakeCloud implements Cloud {
  users = new Map<string, Profile & { password: string; trips: CloudTrip[]; errors: CloudError[] }>();
  private me: string | null = null;
  /** The anonymous session's id when nobody is signed in. */
  anon: string | null = null;
  private cb: (p: Profile | null) => void = () => undefined;
  constructor(private build: number) {
    const seed = (uid: string, email: string, name: string, status: Status, aiToday: number, trips: string[], err?: string) =>
      this.users.set(uid, {
        uid, email, name, status, admin: false, verified: true, createdAt: "2026-12-01T10:00:00Z", lastSeen: "2026-12-16T18:00:00Z",
        build: build - 2, aiDailyLimit: DEFAULT_AI_LIMIT, aiDay: today(), aiToday, aiCalls: aiToday + 12, aiTokens: (aiToday + 12) * 4000,
        tripCount: trips.length, password: "x", prefs: {},
        trips: trips.map((n, i) => ({ id: `${uid}-${i}`, name: n, kind: "simple", updatedAt: "2026-12-16T18:00:00Z", lowest: 275 + i * 40, data: "{}" })),
        errors: err ? [{ time: "2026-12-16T18:05:00Z", build: build - 2, where: "search", message: err }] : [],
      });
    seed("u-sister", "sister@example.com", "Sister", "active", 4, ["Tel Aviv → Warsaw"], "Google refused the requests (429)");
    seed("u-friend", "friend@example.com", "Friend", "pending", 0, []);
    // Like Firebase, keep accounts and the sign-in across app restarts (stored in the test browser).
    try {
      const saved = JSON.parse(localStorage.getItem("tripflights.fakeCloud") ?? "null");
      if (saved) {
        this.users = new Map(saved.users);
        this.me = saved.me;
        this.anon = saved.anon ?? null;
        this.logs = saved.logs ?? [];
      }
    } catch { /* fresh start */ }
  }
  private save() {
    try {
      localStorage.setItem("tripflights.fakeCloud", JSON.stringify({ users: [...this.users], me: this.me, anon: this.anon, logs: this.logs }));
    } catch { /* ignore */ }
  }
  private emit() {
    this.save();
    const u = this.me ? this.users.get(this.me) : null;
    this.cb(u ? { ...u } : null);
  }
  watch(cb: (p: Profile | null) => void) {
    this.cb = cb;
    this.emit();
  }
  async startAnonymous() {
    if (this.me || this.anon) return;
    this.anon = "anon-" + Math.random().toString(36).slice(2, 10);
    this.save();
  }
  hasUser() {
    return !!(this.me || this.anon);
  }
  /** Signing in keeps the anonymous session's history: noted on the account, as Firebase does. */
  private adoptAnon(u: Profile) {
    if (!this.anon) return;
    u.anonUids = [...new Set([...(u.anonUids ?? []), this.anon])];
    this.anon = null;
  }
  async signIn(email: string, password: string) {
    const u = [...this.users.values()].find((x) => x.email === email.trim().toLowerCase());
    if (!u || u.password !== password) throw Object.assign(new Error("auth"), { code: "auth/invalid-credential" });
    this.adoptAnon(u);
    this.me = u.uid;
    u.lastSeen = new Date().toISOString();
    u.build = this.build;
    this.emit();
    this.log("signin", `signed in (build ${this.build})`);
  }
  async signUp(email: string, password: string, name: string) {
    const e = email.trim().toLowerCase();
    if ([...this.users.values()].some((x) => x.email === e)) throw Object.assign(new Error("auth"), { code: "auth/email-already-in-use" });
    if (password.length < 6) throw Object.assign(new Error("auth"), { code: "auth/weak-password" });
    const uid = "u-" + this.users.size;
    const admin = e === ADMIN_EMAIL;
    this.users.set(uid, {
      uid, email: e, name: name || e.split("@")[0], status: admin ? "active" : "pending", admin, verified: true, createdAt: new Date().toISOString(),
      lastSeen: new Date().toISOString(), build: this.build, aiDailyLimit: DEFAULT_AI_LIMIT, aiDay: "", aiToday: 0, aiCalls: 0, aiTokens: 0,
      tripCount: 0, password, trips: [], errors: [], prefs: {},
    });
    this.adoptAnon(this.users.get(uid)!);
    this.me = uid;
    this.emit();
    this.log("signin", "created an account");
  }
  async signInGoogle() {
    throw Object.assign(new Error("Google sign-in works in the Android app"), { code: "DEVELOPER_ERROR" });
  }
  async resetPassword() {}
  async resendVerification() {}
  async refresh() {}
  async signOut() {
    this.me = null;
    this.emit();
  }
  async idToken() {
    return this.me ? `fake-token-${this.me}` : null;
  }
  async syncTrips(trips: CloudTrip[]) {
    const u = this.me ? this.users.get(this.me) : null;
    if (!u || u.status === "blocked") return;
    u.trips = trips.map((t) => ({ ...t }));
    u.tripCount = trips.length;
    this.save();
  }
  async myTrips() {
    return this.me ? [...(this.users.get(this.me)?.trips ?? [])] : [];
  }
  reportError(where: string, message: string) {
    const u = this.me ? this.users.get(this.me) : null;
    u?.errors.unshift({ time: new Date().toISOString(), build: this.build, where, message });
    this.log("error", `${where}: ${message}`);
  }
  async savePrefs(prefs: Prefs) {
    const u = this.me ? this.users.get(this.me) : null;
    if (u) u.prefs = { ...u.prefs, ...prefs };
  }
  logs: LogEntry[] = [];
  log(kind: LogKind, message: string) {
    const u = this.me ? this.users.get(this.me) : null;
    if (!u && !this.anon) return;
    this.logs.unshift({ time: new Date().toISOString(), uid: u ? u.uid : this.anon!, email: u ? u.email : ANON_EMAIL, build: this.build, kind, message: message.slice(0, 500) });
    this.save();
  }
  async recentLogs(max = 100) {
    return this.logs.slice(0, max);
  }
  /** Called by the workbench's fake AI server when a request is served. */
  countAi(uid: string, tokens: number) {
    const u = this.users.get(uid);
    if (!u) return;
    if (u.aiDay !== today()) { u.aiDay = today(); u.aiToday = 0; }
    u.aiToday++;
    u.aiCalls++;
    u.aiTokens += tokens;
    if (uid === this.me) this.emit();
  }
  async listUsers() {
    return [...this.users.values()].map((u) => ({ ...u, admin: u.email === ADMIN_EMAIL }));
  }
  async updateUser(uid: string, patch: Partial<Pick<Profile, "status" | "aiDailyLimit">>, who?: string) {
    const u = this.users.get(uid);
    if (!u) return;
    if (patch.status) u.status = patch.status;
    if (patch.aiDailyLimit != null) u.aiDailyLimit = clampLimit(patch.aiDailyLimit);
    this.log("admin", adminMessage(who ?? u.email, { ...patch, aiDailyLimit: patch.aiDailyLimit == null ? undefined : u.aiDailyLimit }));
    if (uid === this.me) this.emit();
  }
  async userTrips(uid: string) {
    return [...(this.users.get(uid)?.trips ?? [])];
  }
  async userErrors(uid: string) {
    return [...(this.users.get(uid)?.errors ?? [])].slice(0, 10);
  }
}
