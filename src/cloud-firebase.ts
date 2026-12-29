// Firebase implementation of Cloud. Loaded only when someone opens the account screen or is signed in.
import { initializeApp } from "firebase/app";
import {
  EmailAuthProvider, GoogleAuthProvider, browserPopupRedirectResolver, connectAuthEmulator, signInWithPopup, createUserWithEmailAndPassword, inMemoryPersistence, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged,
  linkWithCredential, linkWithPopup, sendEmailVerification, sendPasswordResetEmail, signInAnonymously, signInWithCredential, signInWithEmailAndPassword, signOut, updateProfile,
  type Auth, type AuthCredential, type User,
} from "firebase/auth";
import {
  addDoc, arrayUnion, collection, connectFirestoreEmulator, deleteDoc, doc, getDocFromServer, getDocsFromServer, getFirestore, initializeFirestore, limit, onSnapshot, orderBy, query, setDoc,
  updateDoc, type Firestore,
} from "firebase/firestore";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { isNative } from "./http";
import { ADMIN_EMAIL, ANON_EMAIL, DEFAULT_AI_LIMIT, adminMessage, clampLimit, toProfile, type Cloud, type CloudError, type CloudTrip, type LogEntry, type LogKind, type Prefs, type Profile, type Status } from "./cloud";

// Public project identifiers (not secrets): access is controlled by firestore.rules.
const FIREBASE = {
  apiKey: "AIzaSyBxp8LBB8P0tiEniDcQ7BfbPJNyneZJVTU",
  authDomain: "trip-flights.firebaseapp.com",
  projectId: "trip-flights",
  storageBucket: "trip-flights.firebasestorage.app",
  messagingSenderId: "712862714690",
  appId: "1:712862714690:android:516e8a89a9f8525c87d6db",
};

// ---------------------------------------------------------------- Firebase
export class FirebaseCloud implements Cloud {
  private auth: Auth;
  private db: Firestore;
  private user: User | null = null;
  private status: Status = "pending";
  private sent = new Map<string, string>(); // trip id -> last uploaded data
  private unsub: (() => void) | null = null;
  private cb: (p: Profile | null) => void = () => undefined;
  /** The anonymous id of a session that signed in to an existing account: noted on that account. */
  private pendingAnon: string | null = null;

  /**
   * @param emulator host of the Firebase emulators (tests only: the test APK uses the CI machine, 10.0.2.2)
   * @param appName a separate app per signed-in person, so a test can act as several people at once
   */
  constructor(private build: number, emulator = import.meta.env.VITE_FIREBASE_EMULATOR ?? "", appName?: string) {
    const app = initializeApp(FIREBASE, appName);
    // indexedDB persistence keeps people signed in and avoids popup helpers that a WebView lacks.
    this.auth = initializeAuth(app, {
      persistence: typeof indexedDB === "undefined" ? inMemoryPersistence : indexedDBLocalPersistence,
      // Pop-up Google sign-in for the web admin page; the Android app uses the native account picker.
      ...(typeof window !== "undefined" && !isNative() ? { popupRedirectResolver: browserPopupRedirectResolver } : {}),
    });
    // Inside the Android app's WebView the database's streaming connection can stall silently (the
    // library then reports "offline" and returns empty lists), so the app uses plain long polling.
    this.db = isNative() ? initializeFirestore(app, { experimentalForceLongPolling: true }) : getFirestore(app);
    if (emulator) {
      connectAuthEmulator(this.auth, `http://${emulator}:9099`, { disableWarnings: true });
      connectFirestoreEmulator(this.db, emulator, 8080);
    }
  }

  watch(cb: (p: Profile | null) => void) {
    this.cb = cb;
    onAuthStateChanged(this.auth, (u) => void this.attach(u));
  }

  /** Sets up the session's person: none, anonymous (logs only), or a signed-in account. */
  private async attach(u: User | null) {
    const cb = this.cb;
    this.unsub?.();
    this.unsub = null;
    this.user = u;
    this.sent.clear();
    if (!u || u.isAnonymous) return cb(null);
    try {
      const ref = doc(this.db, "users", u.uid);
      const email = (u.email ?? "").toLowerCase();
      const snap = await getDocFromServer(ref);
      const now = new Date().toISOString();
      if (!snap.exists()) {
        await setDoc(ref, {
          email, name: u.displayName ?? email.split("@")[0], status: email === ADMIN_EMAIL && u.emailVerified ? "active" : "pending",
          verified: u.emailVerified, createdAt: now, lastSeen: now, build: this.build, aiDailyLimit: DEFAULT_AI_LIMIT,
          aiDay: "", aiToday: 0, aiCalls: 0, aiTokens: 0, tripCount: 0,
        });
      } else {
        await updateDoc(ref, { lastSeen: now, build: this.build, verified: u.emailVerified, email });
        // The admin's own account becomes active once the email is verified.
        if (email === ADMIN_EMAIL && u.emailVerified && snap.data()?.status !== "active") {
          await u.getIdToken(true);
          await updateDoc(ref, { status: "active" });
        }
      }
      // Searches made before signing in to an existing account stay with that account.
      if (this.pendingAnon && this.pendingAnon !== u.uid) {
        await updateDoc(ref, { anonUids: arrayUnion(this.pendingAnon) }).catch(() => undefined);
        this.log("signin", `history from anonymous ${this.pendingAnon.slice(0, 6)} joined`);
      }
      this.pendingAnon = null;
      this.log("signin", `signed in (build ${this.build})`);
      this.unsub = onSnapshot(ref, (s) => {
        const p = toProfile(u.uid, s.data() ?? {});
        p.verified = u.emailVerified;
        this.status = p.status;
        cb(p);
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      cb({ ...toProfile(u.uid, { email: u.email, name: u.displayName }), verified: u.emailVerified, problem: msg.slice(0, 200) });
      console.warn("profile", e);
    }
  }

  async startAnonymous() {
    if (this.auth.currentUser) return;
    // Off in the Firebase console ("operation-not-allowed") or offline: the app works without it.
    await signInAnonymously(this.auth).catch((e) => console.warn("anonymous", e?.code ?? e));
  }
  hasUser() {
    return !!this.auth.currentUser;
  }

  /** The anonymous session, if that's who is here now. */
  private anonUser(): User | null {
    const u = this.auth.currentUser;
    return u && u.isAnonymous ? u : null;
  }

  /**
   * Signs in with a credential, keeping the anonymous session's history: the anonymous account
   * becomes this account (same id) when the credential is new; when it already belongs to an
   * account, that account is signed in and the anonymous id is noted on it.
   */
  private async signInKeeping(cred: AuthCredential) {
    const anon = this.anonUser();
    if (anon) {
      try {
        const r = await linkWithCredential(anon, cred);
        await this.attach(r.user); // the same user: no sign-in event, so set it up here
        return;
      } catch (e) {
        const code = (e as { code?: string }).code ?? "";
        if (code !== "auth/credential-already-in-use" && code !== "auth/email-already-in-use") throw e;
        this.pendingAnon = anon.uid;
        cred = GoogleAuthProvider.credentialFromError(e as never) ?? cred;
      }
    }
    await signInWithCredential(this.auth, cred);
  }

  async signIn(email: string, password: string) {
    // An existing account: the anonymous session's searches are noted on it.
    this.pendingAnon = this.anonUser()?.uid ?? null;
    await signInWithEmailAndPassword(this.auth, email.trim(), password);
  }
  async signUp(email: string, password: string, name: string) {
    const anon = this.anonUser();
    // A new account: the anonymous session becomes it, so its searches are already its own.
    const user = anon
      ? (await linkWithCredential(anon, EmailAuthProvider.credential(email.trim(), password))).user
      : (await createUserWithEmailAndPassword(this.auth, email.trim(), password)).user;
    if (name.trim()) await updateProfile(user, { displayName: name.trim() });
    await sendEmailVerification(user).catch(() => undefined);
    if (anon) await this.attach(user);
  }
  async signInGoogle() {
    if (!isNative()) {
      const anon = this.anonUser();
      if (!anon) {
        await signInWithPopup(this.auth, new GoogleAuthProvider());
        return;
      }
      try {
        const r = await linkWithPopup(anon, new GoogleAuthProvider());
        await this.attach(r.user);
      } catch (e) {
        if ((e as { code?: string }).code !== "auth/credential-already-in-use") throw e;
        const cred = GoogleAuthProvider.credentialFromError(e as never);
        if (!cred) throw e;
        this.pendingAnon = anon.uid;
        await signInWithCredential(this.auth, cred);
      }
      return;
    }
    // Native Google account picker, then the same sign-in in the web SDK (skipNativeAuth).
    const r = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
    const idToken = r.credential?.idToken;
    if (!idToken) throw new Error("no Google token");
    await this.signInKeeping(GoogleAuthProvider.credential(idToken));
  }
  async resetPassword(email: string) {
    await sendPasswordResetEmail(this.auth, email.trim());
  }
  /** Re-reads the account, e.g. after the email link was clicked. */
  async refresh() {
    const u = this.auth.currentUser;
    if (!u) return;
    await u.reload();
    await u.getIdToken(true);
    this.user = u;
  }
  async resendVerification() {
    if (this.auth.currentUser) await sendEmailVerification(this.auth.currentUser);
  }
  async signOut() {
    await signOut(this.auth);
    if (isNative()) await FirebaseAuthentication.signOut().catch(() => undefined);
  }
  async idToken() {
    return this.auth.currentUser ? this.auth.currentUser.getIdToken() : null;
  }

  async syncTrips(trips: CloudTrip[]) {
    const u = this.user;
    if (!u || u.isAnonymous || this.status === "blocked") return;
    const ids = new Set(trips.map((t) => t.id));
    for (const t of trips) {
      // Everything but the time stamp decides whether the trip changed (a rename alone counts).
      const sig = JSON.stringify([t.name, t.kind, t.lowest, t.data]);
      if (this.sent.get(t.id) === sig) continue;
      await setDoc(doc(this.db, "users", u.uid, "trips", t.id), t);
      this.sent.set(t.id, sig);
    }
    for (const id of Array.from(this.sent.keys())) {
      if (ids.has(id)) continue;
      await deleteDoc(doc(this.db, "users", u.uid, "trips", id)).catch(() => undefined);
      this.sent.delete(id);
    }
    await updateDoc(doc(this.db, "users", u.uid), { tripCount: trips.length }).catch(() => undefined);
  }
  async myTrips() {
    const u = this.user;
    if (!u || u.isAnonymous) return [];
    const list = await this.userTrips(u.uid);
    list.forEach((t) => this.sent.set(t.id, JSON.stringify([t.name, t.kind, t.lowest, t.data])));
    return list;
  }
  async savePrefs(prefs: Prefs) {
    const u = this.user;
    if (!u || u.isAnonymous) return;
    const clean = Object.fromEntries(Object.entries(prefs).filter(([, v]) => v != null));
    await updateDoc(doc(this.db, "users", u.uid), Object.fromEntries(Object.entries(clean).map(([k, v]) => [`prefs.${k}`, v])));
  }
  log(kind: LogKind, message: string) {
    const u = this.user;
    if (!u) return;
    addDoc(collection(this.db, "logs"), { time: new Date().toISOString(), uid: u.uid, email: u.isAnonymous ? ANON_EMAIL : (u.email ?? "").toLowerCase(), build: this.build, kind, message: message.slice(0, 500) })
      .catch(() => undefined);
  }
  async recentLogs(max = 100) {
    const s = await getDocsFromServer(query(collection(this.db, "logs"), orderBy("time", "desc"), limit(max)));
    return s.docs.map((d) => d.data() as LogEntry);
  }
  reportError(where: string, message: string) {
    this.log("error", `${where}: ${message}`);
    const u = this.user;
    if (!u || u.isAnonymous) return;
    addDoc(collection(this.db, "users", u.uid, "errors"), { time: new Date().toISOString(), build: this.build, where, message: message.slice(0, 500) })
      .catch(() => undefined);
  }

  async listUsers() {
    const s = await getDocsFromServer(collection(this.db, "users"));
    return s.docs.map((d) => toProfile(d.id, d.data())).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  }
  async updateUser(uid: string, patch: Partial<Pick<Profile, "status" | "aiDailyLimit">>, who?: string) {
    const p: Record<string, unknown> = { ...patch };
    if (p.aiDailyLimit != null) p.aiDailyLimit = clampLimit(Number(p.aiDailyLimit));
    await updateDoc(doc(this.db, "users", uid), p);
    this.log("admin", adminMessage(who ?? uid, p as Partial<Pick<Profile, "status" | "aiDailyLimit">>));
  }
  async userTrips(uid: string) {
    const s = await getDocsFromServer(collection(this.db, "users", uid, "trips"));
    return s.docs.map((d) => d.data() as CloudTrip).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async userErrors(uid: string) {
    const s = await getDocsFromServer(query(collection(this.db, "users", uid, "errors"), orderBy("time", "desc"), limit(10)));
    return s.docs.map((d) => d.data() as CloudError);
  }
}

