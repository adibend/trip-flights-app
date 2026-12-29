// One email per finished pipeline run, passed or failed: workflow, result, version, build, commit
// and a link to the run. Sent to the project's own Gmail (GMAIL_USER). Run by notify.yml (.mts: top-level await without the project setup).
import nodemailer from "nodemailer";
import { readFileSync } from "node:fs";

const env = process.env;
const run = JSON.parse(env.RUN_JSON ?? "{}") as {
  name?: string; conclusion?: string; run_number?: number; head_sha?: string; html_url?: string; event?: string; head_commit?: { message?: string };
};
const version = readFileSync("CHANGELOG.md", "utf8").match(/^## (v[\d.]+)/m)?.[1] ?? "";
const ok = run.conclusion === "success";
const mark = ok ? "✅ passed" : run.conclusion === "cancelled" ? "⏹ cancelled" : run.conclusion === "skipped" ? "⏭ skipped" : `❌ ${run.conclusion ?? "failed"}`;
const sha = (run.head_sha ?? "").slice(0, 7);
const subject = `Trip Flights: ${run.name} ${mark} · ${version} · build ${run.run_number} · ${sha}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const html = `<p><b>${esc(run.name ?? "")}</b>: ${mark}</p>
<p>Version ${esc(version)} · build ${run.run_number} · commit ${esc(sha)} · trigger ${esc(run.event ?? "")}</p>
<p>${esc((run.head_commit?.message ?? "").split("\n")[0])}</p>
<p><a href="${esc(run.html_url ?? "")}">Open the run</a></p>`;

if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
  console.log("No Gmail secrets: no email");
} else {
  const mail = nodemailer.createTransport({ service: "gmail", auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } });
  await mail.sendMail({ from: `"Trip Flights" <${env.GMAIL_USER}>`, to: env.GMAIL_USER, subject, html });
  console.log(`Sent: ${run.name} ${run.conclusion}`);
}
