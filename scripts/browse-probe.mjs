// One round of the browser probe: every site × every way, one after another (the free plan
// allows 3 new browsers a minute). Writes one JSON line per try to $OUT and screenshots to $SHOTS.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";

const base = process.env.BROWSE_URL;
const key = process.env.PROBE_KEY;
const out = process.env.OUT || "browse-new.jsonl";
const shots = process.env.SHOTS || "shots";
mkdirSync(shots, { recursive: true });

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const q = { from: "TLV", to: "LON", skyTo: "lond", out: day(45), back: day(52) };
const tries = [
  ["kayak", "fetch"], ["sky", "fetch"], ["google", "fetch"],
  ["kayak", "browser"], ["kayak", "stealth"],
  ["sky", "browser"], ["sky", "stealth"],
  ["google", "stealth"],
];
const at = new Date().toISOString();
for (const [site, how] of tries) {
  let r;
  try {
    const res = await fetch(`${base}/run`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-probe-key": key },
      body: JSON.stringify({ site, how, ...q }),
      signal: AbortSignal.timeout(90000),
    });
    r = res.ok ? await res.json() : { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    r = { ok: false, error: String(e.message || e) };
  }
  if (r.shot) writeFileSync(`${shots}/${at.slice(0, 13)}-${site}-${how}.jpg`, Buffer.from(r.shot, "base64"));
  delete r.shot;
  const line = { at, site, how, ok: !!r.ok, blocked: !!r.blocked, error: r.error, status: r.status, ms: r.ms, count: r.prices?.count ?? 0, min: r.prices?.min ?? null, sample: r.prices?.sample, title: r.title, finalUrl: r.finalUrl, snippet: r.snippet };
  console.log(JSON.stringify({ site, how, ok: line.ok, blocked: line.blocked, error: line.error, count: line.count, min: line.min, ms: line.ms, title: line.title }));
  appendFileSync(out, JSON.stringify(line) + "\n");
  if (how !== "fetch") await new Promise((r) => setTimeout(r, 21000));
}
