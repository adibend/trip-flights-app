// Phase 0 gate report from probe.jsonl (one JSON line per probe search).
// Usage: node scripts/probe-report.mjs probe.jsonl
import { readFileSync } from "node:fs";
const GATE = { google: 90, ryanair: 90, wizz: 80 };
// The first run (09:32 UTC) hit a bug in the probe's currency lookup, not a block: count from the fix.
const START = "2026-12-20T09:40:00Z";
const rows = readFileSync(process.argv[2] ?? "probe.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.time >= START);
const first = rows[0]?.time, last = rows.at(-1)?.time;
const hours = first ? (Date.parse(last) - Date.parse(first)) / 3_600_000 : 0;
const out = ["# Web app phase 0: search relay probe", "", `${rows.length} searches from ${first ?? "-"} to ${last ?? "-"} (${(hours / 24).toFixed(1)} of 3 days)`, "",
  "| Site | Searches | Succeeded | Rate | Gate | Status | Last 24 h |", "|---|---|---|---|---|---|---|"];
let pass = true;
for (const site of Object.keys(GATE)) {
  const all = rows.filter((r) => r.site === site);
  const ok = all.filter((r) => r.ok).length;
  const rate = all.length ? Math.round((ok / all.length) * 100) : 0;
  const day = all.filter((r) => Date.parse(r.time) > Date.parse(last) - 86_400_000);
  const dayRate = day.length ? Math.round((day.filter((r) => r.ok).length / day.length) * 100) : 0;
  const good = all.length > 0 && rate >= GATE[site];
  pass &&= good;
  out.push(`| ${site} | ${all.length} | ${ok} | ${rate}% | ${GATE[site]}% | ${good ? "on track" : "below gate"} | ${dayRate}% |`);
}
out.push("", hours >= 72 ? (pass ? "**Gate passed.**" : "**Gate failed.**") : `Gate decided after 3 days; ${pass ? "on track so far" : "below the gate so far"}.`);
const fails = rows.filter((r) => !r.ok && r.site in GATE).slice(-8);
const diag = rows.filter((r) => r.site === "google-diag").slice(-3);
if (diag.length) out.push("", "Google page check (not counted):", "", ...diag.map((r) => `- ${r.route}: ${r.statuses.join(",")} data=${r.ok} ${r.error}`));
if (fails.length) out.push("", "Latest failures:", "", ...fails.map((r) => `- ${r.time} ${r.site} ${r.route}: statuses ${r.statuses.join(",") || "-"} ${r.error}`));
console.log(out.join("\n"));
