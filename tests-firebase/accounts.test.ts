// Accounts and admin actions with the app's real Firebase code and the real firestore.rules,
// on the Firebase emulators (npm run test:firebase). Each person gets their own app instance.
import { beforeAll, describe, expect, it } from "vitest";
import { doc, setDoc, type Firestore } from "firebase/firestore";
import { FirebaseCloud } from "../src/cloud-firebase";
import { ADMIN_EMAIL, type Profile } from "../src/cloud";

const AUTH = "http://127.0.0.1:9099/emulator/v1/projects/trip-flights";
const DB = "http://127.0.0.1:8080/emulator/v1/projects/trip-flights/databases/(default)/documents";

let n = 0;
function person() {
  const cloud = new FirebaseCloud(40, "127.0.0.1", `person-${++n}`);
  let latest: Profile | null = null;
  const waiters: [(p: Profile) => boolean, (p: Profile) => void][] = [];
  cloud.watch((p) => {
    latest = p;
    if (!p) return;
    for (const w of waiters.slice()) if (w[0](p)) { waiters.splice(waiters.indexOf(w), 1); w[1](p); }
  });
  const profile = (ok: (p: Profile) => boolean = () => true) =>
    new Promise<Profile>((res, rej) => {
      if (latest && ok(latest)) return res(latest);
      waiters.push([ok, res]);
      setTimeout(() => rej(new Error(`profile not reached; last: ${JSON.stringify(latest)}`)), 15000);
    });
  return { cloud, profile };
}

/** Clicks the email-confirmation link the Auth emulator "sent". */
async function confirmEmail(email: string) {
  const codes = (await (await fetch(`${AUTH}/oobCodes`)).json()).oobCodes as { email: string; requestType: string; oobLink: string }[];
  const link = codes.filter((c) => c.email === email && c.requestType === "VERIFY_EMAIL").pop();
  if (!link) throw new Error(`no verification email for ${email}`);
  await fetch(link.oobLink);
}

/** Writes a trip straight to the database, past the app's own checks, to test the rules themselves. */
const rawTripWrite = (c: FirebaseCloud, uid: string) =>
  setDoc(doc((c as unknown as { db: Firestore }).db, "users", uid, "trips", "raw"), { id: "raw", name: "x", kind: "simple", updatedAt: "", lowest: null, data: "{}" });

const denied = async (p: Promise<unknown>) => {
  await expect(p).rejects.toMatchObject({ code: "permission-denied" });
};

describe("accounts and admin on Firebase (emulators, real rules)", () => {
  beforeAll(async () => {
    await fetch(DB, { method: "DELETE" });
    await fetch(`${AUTH}/accounts`, { method: "DELETE" });
  });

  const friend = person();
  const admin = person();
  let friendUid = "";

  it("a new person starts as waiting and can't approve themselves or see others", async () => {
    await friend.cloud.signUp("friend@example.com", "secret1", "Friend");
    const p = await friend.profile();
    friendUid = p.uid;
    expect(p).toMatchObject({ email: "friend@example.com", name: "Friend", status: "pending", aiDailyLimit: 30, admin: false });
    await denied(friend.cloud.updateUser(p.uid, { status: "active" }));
    await denied(friend.cloud.updateUser(p.uid, { aiDailyLimit: 200 }));
    await denied(friend.cloud.listUsers());
  });

  it("people waiting for approval can still create, update and delete their own trips", async () => {
    const trip = (name: string) => ({ id: "t1", name, kind: "simple", updatedAt: new Date().toISOString(), lowest: 275, data: "{}" });
    await friend.cloud.syncTrips([trip("Tel Aviv → Warsaw")]);
    expect((await friend.cloud.myTrips()).map((x) => x.name)).toEqual(["Tel Aviv → Warsaw"]);
    await friend.cloud.syncTrips([trip("Tel Aviv → Warsaw (Feb)")]);
    expect((await friend.cloud.myTrips()).map((x) => x.name)).toEqual(["Tel Aviv → Warsaw (Feb)"]);
    await friend.cloud.syncTrips([]);
    expect(await friend.cloud.myTrips()).toEqual([]);
  });

  it("language and currency follow the person", async () => {
    await friend.cloud.savePrefs({ lang: "he", currency: "ILS" });
    expect((await friend.profile((p) => p.prefs.lang === "he")).prefs).toEqual({ lang: "he", currency: "ILS" });
  });

  it("the admin's account turns active once the email is confirmed", async () => {
    await admin.cloud.signUp(ADMIN_EMAIL, "admin123", "Adi");
    expect((await admin.profile()).status).toBe("pending");
    await denied(admin.cloud.listUsers()); // not verified yet
    await confirmEmail(ADMIN_EMAIL);
    await admin.cloud.refresh();
    // the app restarts its watch after "I've confirmed it"; the profile update runs on the next sign-in event
    const fresh = person();
    await fresh.cloud.signIn(ADMIN_EMAIL, "admin123");
    expect((await fresh.profile((p) => p.status === "active")).admin).toBe(true);
  });

  it("the admin sees everyone, approves and sets the daily AI limit", async () => {
    const users = await admin.cloud.listUsers();
    expect(users.map((u) => u.email).sort()).toEqual([ADMIN_EMAIL, "friend@example.com"]);
    await admin.cloud.updateUser(friendUid, { status: "active", aiDailyLimit: 10 });
    const p = await friend.profile((x) => x.status === "active");
    expect(p.aiDailyLimit).toBe(10);
  });

  it("approved people sync trips and report errors; the admin reads them", async () => {
    await friend.cloud.syncTrips([{ id: "t1", name: "Tel Aviv → Warsaw", kind: "simple", updatedAt: new Date().toISOString(), lowest: 275, data: "{\"kind\":\"simple\"}" }]);
    friend.cloud.reportError("search", "Google refused the requests (429)");
    await new Promise((r) => setTimeout(r, 500));
    expect((await admin.cloud.userTrips(friendUid)).map((x) => x.name)).toEqual(["Tel Aviv → Warsaw"]);
    expect((await admin.cloud.userErrors(friendUid))[0]).toMatchObject({ where: "search", message: "Google refused the requests (429)", build: 40 });
    expect((await admin.cloud.listUsers()).find((u) => u.uid === friendUid)?.tripCount).toBe(1);
  });

  it("a person can't read someone else's trips", async () => {
    const other = person();
    await other.cloud.signUp("other@example.com", "secret1", "Other");
    await other.profile();
    await denied(other.cloud.userTrips(friendUid));
  });

  it("blocking stops trip sync; deleting a trip on the phone removes it from the account", async () => {
    await friend.cloud.syncTrips([]);
    expect(await admin.cloud.userTrips(friendUid)).toEqual([]);
    await admin.cloud.updateUser(friendUid, { status: "blocked" }, "friend@example.com");
    await friend.profile((x) => x.status === "blocked");
    await friend.cloud.syncTrips([{ id: "t2", name: "Blocked trip", kind: "simple", updatedAt: new Date().toISOString(), lowest: null, data: "{}" }]);
    expect(await admin.cloud.userTrips(friendUid)).toEqual([]);
    await denied(rawTripWrite(friend.cloud, friendUid));
  });

  it("the activity log: people add their own lines, only the admin reads them", async () => {
    friend.cloud.log("search", "Tel Aviv → Warsaw: cheapest $275 (12s)");
    await new Promise((r) => setTimeout(r, 500));
    await denied(friend.cloud.recentLogs());
    const logs = await admin.cloud.recentLogs();
    expect(logs.find((l) => l.kind === "search")).toMatchObject({ email: "friend@example.com", message: "Tel Aviv → Warsaw: cheapest $275 (12s)" });
    expect(logs.some((l) => l.kind === "admin" && l.message === "blocked friend@example.com")).toBe(true);
    expect(logs.some((l) => l.kind === "signin")).toBe(true);
  });

  it("searches before signing in are kept: a new account keeps its anonymous id, an existing one notes it", async () => {
    // Someone new searches without an account, then signs up: the same id, so the search is theirs.
    const newcomer = person();
    await newcomer.cloud.startAnonymous();
    await new Promise((r) => setTimeout(r, 500));
    expect(newcomer.cloud.hasUser()).toBe(true);
    newcomer.cloud.log("search", "Tel Aviv → Basel: no flights (9s)");
    await new Promise((r) => setTimeout(r, 500));
    const anonId = (newcomer.cloud as unknown as { auth: { currentUser: { uid: string } } }).auth.currentUser.uid;
    await newcomer.cloud.signUp("newcomer@example.com", "secret123", "Newcomer");
    const p = await newcomer.profile((x) => x.email === "newcomer@example.com");
    expect(p.uid).toBe(anonId);
    // Someone with an account searches signed out on a new phone, then signs in: the account notes the id.
    const returning = person();
    await returning.cloud.startAnonymous();
    await new Promise((r) => setTimeout(r, 500));
    const anon2 = (returning.cloud as unknown as { auth: { currentUser: { uid: string } } }).auth.currentUser.uid;
    returning.cloud.log("search", "Tel Aviv → Rome: cheapest $310 (11s)");
    await new Promise((r) => setTimeout(r, 500));
    await returning.cloud.signIn("newcomer@example.com", "secret123");
    await returning.profile((x) => (x.anonUids ?? []).includes(anon2));
    // The admin sees both searches, marked anonymous, and can tell whose they are.
    const logs = await admin.cloud.recentLogs();
    const users = await admin.cloud.listUsers();
    const owner = (uid: string) => users.find((u) => u.uid === uid || u.anonUids?.includes(uid))?.email;
    const basel = logs.find((l) => l.message.startsWith("Tel Aviv → Basel"))!;
    const rome = logs.find((l) => l.message.startsWith("Tel Aviv → Rome"))!;
    expect([basel.email, rome.email]).toEqual(["anonymous", "anonymous"]);
    expect(owner(basel.uid)).toBe("newcomer@example.com");
    expect(owner(rome.uid)).toBe("newcomer@example.com");
  });

  it("limits stay between 5 and 200", async () => {
    await admin.cloud.updateUser(friendUid, { aiDailyLimit: 1000 });
    expect((await admin.cloud.listUsers()).find((u) => u.uid === friendUid)?.aiDailyLimit).toBe(200);
  });
});
