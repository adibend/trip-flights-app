// Weekly check of the baggage rules (data/bags.json), run by .github/workflows/bag-policies.yml.
// For each airline: read its pages; if their numbers are unchanged, the row is still current
// (checkedAt moves to today); if they changed, the AI proposes new numbers from the page and only
// grounded, sane proposals are kept, as a proposal for the admin to approve (never straight to users).
// Writes: data/bags.json (still-current dates), proposal/bags.json (with the proposed rows),
// watch/hashes.json, and report.md; emails the admin when something changed or couldn't be read.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import nodemailer from "nodemailer";
import type { BagData } from "../src/bags";
import { checkProposal, extractionPrompt, fingerprint, pageText, sha256, type Proposal } from "../src/bag-refresh";

const env = process.env;
const today = new Date().toISOString().slice(0, 10);
const data: BagData = JSON.parse(readFileSync("data/bags.json", "utf8"));
const hashesPath = env.HASHES || "watch/hashes.json";
let hashes: Record<string, string> = {};
try {
  hashes = JSON.parse(readFileSync(hashesPath, "utf8"));
} catch {
  /* first run */
}
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

async function read(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, "accept-language": "en-GB,en;q=0.9,he;q=0.8" }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return null;
    const text = pageText(await r.text());
    return text.length > 200 ? text : null; // a near-empty page is a block or an app shell
  } catch {
    return null;
  }
}

async function propose(system: string, user: string): Promise<Proposal | null> {
  if (!env.GROQ_API_KEY) return null;
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "openai/gpt-oss-120b", temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
  });
  if (!r.ok) return null;
  try {
    return JSON.parse((await r.json()).choices[0].message.content);
  } catch {
    return null;
  }
}

const proposal: BagData = structuredClone(data);
const lines: string[] = [`# Baggage rules check, ${today}`, ""];
let changed = 0, unreadable = 0, current = 0;
for (const [i, row] of data.airlines.entries()) {
  const urls = [...new Set([row.source, row.priceSource].filter(Boolean) as string[])];
  const texts = await Promise.all(urls.map(read));
  // Airline sites often block servers: the row is watched through whichever of its pages can be read.
  const missed = urls.filter((_, j) => texts[j] == null);
  if (missed.length === urls.length) {
    unreadable++;
    lines.push(`- **${row.name}**: couldn't read ${missed.join(", ")} (checked ${row.checkedAt}; the app marks it out of date after 30 days)`);
    continue;
  }
  const text = texts.filter(Boolean).join("\n");
  const partly = missed.length ? ` (read ${urls.filter((_, j) => texts[j] != null).join(", ")}; blocked: ${missed.join(", ")})` : "";
  const key = await sha256(fingerprint(text));
  const before = hashes[row.code];
  hashes[row.code] = key;
  if (before === key || before === undefined) {
    current++;
    data.airlines[i] = { ...row, checkedAt: today };
    proposal.airlines[i] = { ...proposal.airlines[i], checkedAt: today };
    lines.push(`- ${row.name}: ${before === undefined ? "first reading kept" : "unchanged"}, still current${partly}`);
    continue;
  }
  const { system, user } = extractionPrompt(row, text);
  const p = await propose(system, user);
  if (!p) {
    changed++;
    lines.push(`- **${row.name}**: the page changed, but no proposal could be made (AI unavailable). Check ${urls.join(", ")} by hand.`);
    continue;
  }
  const c = checkProposal(row, p, text, today);
  if (!c.changes.length) {
    current++;
    data.airlines[i] = { ...row, checkedAt: today };
    proposal.airlines[i] = { ...proposal.airlines[i], checkedAt: today };
    lines.push(`- ${row.name}: the page changed, the rules didn't, still current`);
  } else if (!c.ok) {
    changed++;
    lines.push(`- **${row.name}**: the page changed; the proposal was rejected (${c.errors.join("; ")}). Check ${urls.join(", ")} by hand.`);
  } else {
    changed++;
    proposal.airlines[i] = c.row;
    lines.push(`- **${row.name}**: proposed changes, to approve: ${c.changes.map((x) => `${x.field} ${x.from ?? "—"} → ${x.to ?? "removed"}`).join("; ")}`);
  }
}
if (changed) proposal.version = today;
data.version = data.airlines.some((a) => a.checkedAt === today) ? today : data.version;
lines.push("", `${current} current, ${changed} changed, ${unreadable} unreadable.`);
if (changed) lines.push("", `Approve: open https://github.com/${env.GITHUB_REPOSITORY || "adibend/trip-flights-app"}/compare/main...bag-proposals and merge it. Users get the new rules within an hour, without a new version.`);

writeFileSync("data/bags.json", JSON.stringify(data, null, 2) + "\n");
mkdirSync("proposal", { recursive: true });
writeFileSync("proposal/bags.json", JSON.stringify(proposal, null, 2) + "\n");
mkdirSync(hashesPath.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(hashesPath, JSON.stringify(hashes, null, 2) + "\n");
writeFileSync("report.md", lines.join("\n") + "\n");
writeFileSync("changed.txt", String(changed));
console.log(lines.join("\n"));

if ((changed || unreadable) && env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
  const mail = nodemailer.createTransport({ service: "gmail", auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } });
  await mail.sendMail({
    from: `Trip Flights <${env.GMAIL_USER}>`,
    to: env.GMAIL_USER,
    subject: changed ? `Baggage rules: ${changed} airline(s) changed, approval needed` : `Baggage rules: ${unreadable} airline page(s) couldn't be read`,
    text: lines.join("\n"),
  });
}
