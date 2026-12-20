// Load test on the Firebase emulators with the real rules: 20 people use the app at the same time.
// Each signs up, saves three trips, edits one, logs activity and reads back only their own data.
import { describe, expect, it } from "vitest";
import { collection, getDocs, type Firestore } from "firebase/firestore";
import { FirebaseCloud } from "../src/cloud-firebase";
import type { Profile } from "../src/cloud";

const USERS = 20;

function person(i: number) {
  const cloud = new FirebaseCloud(70, "127.0.0.1", `load-${i}`);
  let latest: Profile | null = null;
  const waiters: ((p: Profile) => void)[] = [];
  cloud.watch((p) => {
    latest = p;
    if (p) waiters.splice(0).forEach((w) => w(p));
  });
  const profile = () => new Promise<Profile>((res, rej) => {
    if (latest) return res(latest);
    waiters.push(res);
    setTimeout(() => rej(new Error(`no profile for user ${i}`)), 20000);
  });
  return { cloud, profile, i };
}

const trip = (i: number, n: number, name = `User ${i} trip ${n}`) => ({ id: `t${n}`, name, kind: "simple", updatedAt: new Date().toISOString(), lowest: 100 + i, data: JSON.stringify({ owner: i }) });
const ms = (t0: number) => Math.round(performance.now() - t0);
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1];

describe(`${USERS} people at the same time (emulators, real rules)`, () => {
  const people = Array.from({ length: USERS }, (_, i) => person(i));
  const uids: string[] = [];

  it("all sign up at once and each gets their own waiting profile", async () => {
    const t0 = performance.now();
    const times = await Promise.all(people.map(async (p) => {
      const s = performance.now();
      await p.cloud.signUp(`load${p.i}@example.com`, "secret1", `Load ${p.i}`);
      const prof = await p.profile();
      uids[p.i] = prof.uid;
      expect(prof).toMatchObject({ email: `load${p.i}@example.com`, status: "pending" });
      return ms(s);
    }));
    console.log(`sign-up: ${USERS} at once in ${ms(t0)} ms (slowest ${Math.max(...times)} ms, p95 ${p95(times)} ms)`);
    expect(new Set(uids).size).toBe(USERS);
  });

  it("all save three trips, rename one and log activity at once; nothing is lost or mixed up", async () => {
    const t0 = performance.now();
    const times = await Promise.all(people.map(async (p) => {
      const s = performance.now();
      await p.cloud.syncTrips([trip(p.i, 1), trip(p.i, 2), trip(p.i, 3)]);
      await p.cloud.syncTrips([trip(p.i, 1), trip(p.i, 2, `User ${p.i} renamed`), trip(p.i, 3)]);
      p.cloud.log("search", `user ${p.i} searched`);
      p.cloud.log("ai", `user ${p.i} asked`);
      return ms(s);
    }));
    console.log(`trips: ${USERS} people x (3 saves + 1 rename) at once in ${ms(t0)} ms (slowest ${Math.max(...times)} ms, p95 ${p95(times)} ms)`);
    const back = await Promise.all(people.map((p) => p.cloud.myTrips()));
    back.forEach((list, i) => {
      expect(list.map((x) => x.name).sort()).toEqual([`User ${i} renamed`, `User ${i} trip 1`, `User ${i} trip 3`]);
      expect(list.every((x) => JSON.parse(x.data).owner === i)).toBe(true);
    });
  });

  it("nobody can read anyone else's trips, even under load", async () => {
    const db = (c: FirebaseCloud) => (c as unknown as { db: Firestore }).db;
    const results = await Promise.allSettled(people.map((p) => getDocs(collection(db(p.cloud), "users", uids[(p.i + 1) % USERS], "trips"))));
    expect(results.every((r) => r.status === "rejected" && (r.reason as { code?: string }).code === "permission-denied")).toBe(true);
  });
});
