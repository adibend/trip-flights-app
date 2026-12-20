// Smart routes: an AI model proposes meeting cities worth pricing; the app's own engine then prices
// them with real fares and applies every rule. The model never supplies a price.
// Any OpenAI-compatible chat API works (Groq, GitHub Models, ...); the key stays on the phone.
import type { Http } from "./http";
import { AIRPORTS, airport } from "./airports";
import { codeList, hubsFor, paxOf, type MultiTrip, type PlanResult } from "./groups";
import type { Rules } from "./search";

export type AiProvider = "xai" | "groq" | "github" | "custom" | "proxy";
export interface AiConfig {
  provider: AiProvider;
  key: string;
  model: string;
  baseUrl: string; // only for "custom"
}
export const AI_PROVIDERS: Record<Exclude<AiProvider, "custom" | "proxy">, { name: string; baseUrl: string; model: string; keyUrl: string }> = {
  xai: { name: "xAI Grok", baseUrl: "https://api.x.ai/v1", model: "grok-4.7", keyUrl: "https://console.x.ai" },
  groq: { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", keyUrl: "https://console.groq.com/keys" },
  github: { name: "GitHub Models", baseUrl: "https://models.github.ai/inference", model: "openai/gpt-4.1-mini", keyUrl: "https://github.com/settings/personal-access-tokens" },
};
export const DEFAULT_AI: AiConfig = { provider: "xai", key: "", model: AI_PROVIDERS.xai.model, baseUrl: "" };

export interface AiSuggestion {
  code: string; // airport the app can search and draw
  city: string;
  why: string;
}
export interface AiRun {
  time: string;
  model: string;
  suggestions: AiSuggestion[];
  dropped: string[]; // codes the model gave that the app can't use
  note: string; // the model's one-line summary
}

export class AiError extends Error {
  constructor(public kind: "noKey" | "badKey" | "rateLimit" | "http" | "badAnswer" | "signedOut" | "notApproved" | "blocked" | "dailyLimit" | "notConfigured", public detail = "") {
    super(`${kind}${detail ? ": " + detail : ""}`);
  }
}

export const baseUrlOf = (c: AiConfig) => (c.provider === "custom" || c.provider === "proxy" ? c.baseUrl.replace(/\/+$/, "") : AI_PROVIDERS[c.provider].baseUrl);

/** The shared AI server (worker/ai.js): the app sends the person's sign-in token, the server holds the key. */
export function proxyConfig(url: string, idToken: string): AiConfig {
  return { provider: "proxy", key: idToken, model: "openai/gpt-oss-120b", baseUrl: url };
}

/** What the model is told: the request, the rules, what was already tried and how it went. */
export function buildPrompt(m: MultiTrip, rules: Rules, last: PlanResult | null): { system: string; user: string } {
  const tried = hubsFor(m).map((h) => h.airports[0]);
  const priced = (last?.plans ?? []).filter((p) => p.complete).slice(0, 8)
    .map((p) => `${p.hub.en} (${p.hub.airports.join("/")}): $${Math.round(p.total)} total`);
  const rejected = (last?.rejected ?? []).map((r) => `${r.hub.en}: ${r.reason}`);
  const catalog = AIRPORTS.map((a) => `${a.code} ${a.city.en} (${a.country})`).join("; ");
  const system = [
    "You plan flight routes for a group trip. You suggest MEETING CITIES; a separate engine prices every leg with live fares.",
    "Never state or guess prices. Only use airport codes from the catalog. Prefer airports with nonstop low-cost service",
    "(Wizz Air, Ryanair, easyJet, TAROM, Aegean, El Al...) both from every group's home or first city and on to the final destination.",
    "Think about: alternative airports near the destination region, secondary airports of big cities, and cities on low-cost networks.",
    'Answer with JSON only: {"note": "one short sentence", "suggestions": [{"code": "XXX", "city": "Name", "why": "short reason"}]}',
  ].join(" ");
  const groups = m.groups.map((g) => {
    const via = codeList(g.via);
    return `- ${g.name}: ${paxOf(g)} travellers from ${codeList(g.home).join("/")}${via.length ? `, first in ${via.join("/")} (flying ${g.viaDate}${g.viaEvent ? `, event ${g.viaEvent} on ${g.viaEventDate}` : ""})` : ""}`;
  }).join("\n");
  const user = [
    "Trip request:",
    groups,
    `All groups meet in one city between ${m.meetFrom} and ${m.meetTo}, stay ${m.meetDaysMin}-${m.meetDaysMax} days, then fly together to ${codeList(m.dest).join("/")} arriving by ${m.destBy.replace("T", " ")}${m.destEvent ? ` (event: ${m.destEvent})` : ""}.`,
    `Everyone flies home between ${m.returnFrom} and ${m.returnTo}.`,
    `Rules: ${rules.directOnly || m.hubDirect ? "nonstop flights only on every leg" : `up to ${rules.maxStops} stops`}; departures ${rules.earliest}-${rules.latest}.`,
    `Already tried: ${tried.join(", ") || "none"}.`,
    priced.length ? `Priced so far (cheapest first): ${priced.join("; ")}.` : "",
    rejected.length ? `Rejected: ${rejected.join("; ")}.` : "",
    "Suggest up to 6 NEW meeting cities (not in 'Already tried', not the destination, not a home city) that could make the whole trip cheaper or easier.",
    `Airport catalog: ${catalog}`,
  ].filter(Boolean).join("\n");
  return { system, user };
}

/** Pulls the JSON object out of the answer and keeps only airports the app knows and hasn't tried. */
export function parseSuggestions(text: string, m: MultiTrip): { suggestions: AiSuggestion[]; dropped: string[]; note: string } {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AiError("badAnswer", "no JSON");
  let data: { note?: unknown; suggestions?: unknown };
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AiError("badAnswer", "invalid JSON");
  }
  const raw = Array.isArray(data.suggestions) ? data.suggestions : [];
  const skip = new Set([...hubsFor(m).flatMap((h) => h.airports), ...codeList(m.dest), ...m.groups.flatMap((g) => codeList(g.home))]);
  const suggestions: AiSuggestion[] = [];
  const dropped: string[] = [];
  for (const s of raw as { code?: unknown; city?: unknown; why?: unknown }[]) {
    const code = String(s?.code ?? "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const a = airport(code);
    if (!a || skip.has(code)) { dropped.push(code); continue; }
    if (suggestions.some((x) => x.code === code)) continue;
    suggestions.push({ code, city: a.city.en, why: String(s?.why ?? "").slice(0, 160) });
    if (suggestions.length >= 6) break;
  }
  return { suggestions, dropped, note: String(data.note ?? "").slice(0, 200) };
}

/** One chat call to an OpenAI-compatible API. */
export async function askModel(http: Http, cfg: AiConfig, system: string, user: string): Promise<string> {
  if (cfg.provider === "proxy") return askProxy(http, cfg, system, user);
  if (!cfg.key.trim()) throw new AiError("noKey");
  const url = `${baseUrlOf(cfg)}/chat/completions`;
  const headers = { Authorization: `Bearer ${cfg.key.trim()}` };
  const body = (json: boolean) => ({
    model: cfg.model,
    temperature: 0.4,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    ...(json ? { response_format: { type: "json_object" } } : {}),
  });
  let r = await http.postJson(url, body(true), headers);
  if (r.status === 400) r = await http.postJson(url, body(false), headers); // some models reject json mode
  if (r.status === 401 || r.status === 403) throw new AiError("badKey", String(r.status));
  if (r.status === 429) throw new AiError("rateLimit");
  if (r.status >= 400 || !r.json) throw new AiError("http", `${r.status} ${JSON.stringify(r.json ?? "").slice(0, 120)}`);
  const text = r.json?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new AiError("badAnswer", "empty answer");
  return text;
}

async function askProxy(http: Http, cfg: AiConfig, system: string, user: string): Promise<string> {
  if (!cfg.baseUrl) throw new AiError("notConfigured");
  if (!cfg.key) throw new AiError("signedOut");
  const r = await http.postJson(`${baseUrlOf(cfg)}/chat`, { json: true, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, { Authorization: `Bearer ${cfg.key}` });
  const err = String(r.json?.error ?? "");
  if (r.status === 401) throw new AiError("signedOut");
  if (r.status === 403) throw new AiError(err === "blocked" ? "blocked" : "notApproved");
  if (r.status === 429) throw new AiError(err === "daily_limit" ? "dailyLimit" : "rateLimit", String(err === "daily_limit" ? r.json?.limit ?? "" : r.json?.retryAfter ?? 60));
  if (r.status === 503) throw new AiError("notConfigured");
  if (r.status >= 400 || !r.json) throw new AiError("http", `${r.status} ${err}`);
  const text = r.json?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new AiError("badAnswer", "empty answer");
  return text;
}

export async function suggestHubs(http: Http, cfg: AiConfig, m: MultiTrip, rules: Rules, last: PlanResult | null): Promise<AiRun> {
  const { system, user } = buildPrompt(m, rules, last);
  const text = await askModel(http, cfg, system, user);
  const { suggestions, dropped, note } = parseSuggestions(text, m);
  return { time: new Date().toISOString(), model: `${cfg.provider === "proxy" ? "Groq (shared)" : cfg.provider === "custom" ? "custom" : AI_PROVIDERS[cfg.provider].name} · ${cfg.model}`, suggestions, dropped, note };
}
