// Success rate per site and way from browse.jsonl (markdown, for the run summary and the branch README).
import { readFileSync } from "node:fs";
const rows = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const by = new Map();
for (const r of rows) {
  const k = `${r.site} · ${r.how}`;
  const s = by.get(k) || { n: 0, ok: 0, blocked: 0, quota: 0, ms: 0 };
  s.n++; s.ok += r.ok ? 1 : 0; s.blocked += r.blocked ? 1 : 0; s.quota += r.error === "quota" ? 1 : 0; s.ms += r.ms || 0;
  by.set(k, s);
}
const browserMs = rows.filter((r) => r.how !== "fetch").reduce((a, r) => a + (r.ms || 0), 0);
const days = new Set(rows.map((r) => r.at.slice(0, 10))).size || 1;
console.log(`# Browser probe (Cloudflare Browser Run, free plan)\n\n${rows.length} tries over ${days} day(s). Gate: 90% success.\n`);
console.log("| Site · way | Tries | Success | Blocked | Out of quota | Avg seconds |\n|---|---|---|---|---|---|");
for (const [k, s] of [...by].sort()) console.log(`| ${k} | ${s.n} | ${Math.round((100 * s.ok) / s.n)}% | ${s.blocked} | ${s.quota} | ${(s.ms / s.n / 1000).toFixed(1)} |`);
console.log(`\nBrowser time used: about ${(browserMs / 60000 / days).toFixed(1)} minutes a day (free plan: 10).`);
