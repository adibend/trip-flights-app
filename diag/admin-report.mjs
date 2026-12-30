// Diagnostic: checks the Firebase key, then emails the admin (only) the last 24 hours of activity
// and the latest results of the admin's own trips. Public run log: counts and yes/no only.
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import nodemailer from "nodemailer";

const env = process.env;
let ok = false;
try {
  initializeApp({ credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT)) });
  ok = true;
} catch (e) {
  console.log("RESULT key: does not parse (" + String(e.message).slice(0, 60) + ")");
  process.exit(1);
}
const db = getFirestore();
const since = new Date(Date.now() - 24 * 3600e3).toISOString();
const logs = (await db.collection("logs").where("time", ">=", since).get()).docs.map((d) => d.data()).sort((a, b) => b.time.localeCompare(a.time));
const users = (await db.collection("users").get()).docs.map((d) => ({ uid: d.id, ...d.data() }));
console.log(`RESULT key: connects (${ok}) · users ${users.length} · log lines in 24h ${logs.length} · searches ${logs.filter((l) => l.kind === "search").length} · anonymous lines ${logs.filter((l) => l.email === "anonymous").length}`);

const admin = users.find((u) => u.email === env.GMAIL_USER);
const who = (l) => {
  if (l.email !== "anonymous") return l.email;
  const o = users.find((u) => u.uid === l.uid || (u.anonUids ?? []).includes(l.uid));
  return o ? `${o.email} (before signing in)` : `anonymous ${String(l.uid).slice(0, 6)}`;
};
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
let html = `<h3>Activity, last 24 hours (${logs.length} lines)</h3><table border="1" cellpadding="3" style="border-collapse:collapse;font-size:12px">`;
for (const l of logs.slice(0, 150)) html += `<tr><td>${esc(l.time.slice(5, 16).replace("T", " "))}Z</td><td>${esc(who(l))}</td><td>${esc(l.kind)}</td><td>${esc(l.build)}</td><td>${esc(l.message)}</td></tr>`;
html += "</table>";
if (admin) {
  const trips = (await db.collection("users").doc(admin.uid).collection("trips").get()).docs.map((d) => d.data()).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  html += `<h3>Your trips (${trips.length})</h3>`;
  for (const t of trips) {
    let data = {};
    try { data = JSON.parse(t.data); } catch {}
    html += `<h4>${esc(t.name)} · updated ${esc(String(t.updatedAt).slice(0, 16))} · lowest ${esc(t.lowest)}</h4>`;
    const ms = data.multiSaved;
    if (ms?.plans?.length) {
      html += `<p>checked ${esc(ms.time)}</p>`;
      for (const p of ms.plans.slice(0, 4)) {
        html += `<p><b>${esc(p.hub?.name ?? p.hub?.city ?? JSON.stringify(p.hub?.codes ?? ""))}: $${Math.round(p.total)}</b> ${p.complete ? "" : "(incomplete)"}</p><ul>`;
        for (const g of p.legs ?? []) {
          const o = g.offer;
          html += `<li>${esc((g.groups ?? []).join("+"))} ${esc(o ? `${o.from}→${o.to} ${o.depDate} ${o.depTime ?? ""} ${(o.airlines ?? []).join("/")} stops ${o.stops} · $${o.totalUsd} via ${o.source}${(o.alsoAt ?? []).map((a) => ` · ${a.source} $${a.totalUsd}`).join("")}` : "no flight")}</li>`;
        }
        html += "</ul>";
      }
    }
    const ss = data.simpleSaved;
    if (ss?.outbound?.length) {
      html += `<p>checked ${esc(ss.time)}</p><ul>`;
      for (const o of ss.outbound.slice(0, 5)) html += `<li>${esc(`${o.from}→${o.to} ${o.depDate} ${o.depTime ?? ""} ${(o.airlines ?? []).join("/")} stops ${o.stops} · $${o.totalUsd} via ${o.source}`)}</li>`;
      html += "</ul>";
    }
  }
}
const mail = nodemailer.createTransport({ service: "gmail", auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } });
await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to: env.GMAIL_USER, subject: "Trip Flights: admin report (activity and your trips)", html });
console.log("RESULT report emailed to the admin");
