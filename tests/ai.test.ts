import { describe, expect, it } from "vitest";
import { AiError, askModel, buildPrompt, parseSuggestions, suggestHubs, DEFAULT_AI } from "../src/ai";
import { defaultMulti, hubsFor } from "../src/groups";
import { DEFAULT_RULES } from "../src/search";
import type { Http } from "../src/http";

const m = defaultMulti();

function fakeHttp(replies: { status: number; json: unknown }[], seen: { url: string; body: any; headers: any }[] = []): Http {
  return {
    getText: async () => ({ status: 200, text: "" }),
    getJson: async () => ({}),
    cookie: async () => undefined,
    postJson: async (url, body, headers) => {
      seen.push({ url, body, headers });
      return replies.shift() ?? { status: 500, json: null };
    },
  };
}
const answer = (content: string) => ({ status: 200, json: { choices: [{ message: { content } }] } });

describe("smart routes prompt", () => {
  it("states the request, the direct-only rule and what was already tried", () => {
    const { system, user } = buildPrompt(m, DEFAULT_RULES, null);
    expect(system).toMatch(/Never state or guess prices/);
    expect(user).toMatch(/Couple: 2 travellers from TLV, first in LTN\/LGW\/STN\/LHR/);
    expect(user).toMatch(/Family: 3 travellers from TLV/);
    expect(user).toMatch(/fly together to CLJ arriving by 2027-08-05 10:00/);
    expect(user).toMatch(/nonstop flights only on every leg/);
    expect(user).toMatch(/Already tried: OTP, MXP, FCO, BUD, VIE, ATH, LCA/);
    expect(user).toMatch(/SBZ Sibiu \(Romania\)/);
  });
});

describe("parsing suggestions", () => {
  it("keeps known, untried airports and drops the rest", () => {
    const text = 'Sure! {"note":"Try Romania","suggestions":[{"code":"SBZ","city":"Sibiu","why":"Wizz from TLV and LTN"},{"code":"OTP","why":"already"},{"code":"CLJ","why":"destination"},{"code":"ZZZ","why":"unknown"},{"code":"sbz","why":"dup"},{"code":"IAS","why":"Iasi"}]} hope it helps';
    const r = parseSuggestions(text, m);
    expect(r.suggestions.map((s) => s.code)).toEqual(["SBZ", "IAS"]);
    expect(r.dropped).toEqual(["OTP", "CLJ", "ZZZ"]);
    expect(r.note).toBe("Try Romania");
  });
  it("rejects answers without JSON", () => {
    expect(() => parseSuggestions("no idea", m)).toThrow(AiError);
  });
  it("treats earlier AI cities as already tried", () => {
    const withAi = { ...m, aiHubs: "SBZ" };
    expect(hubsFor(withAi).some((h) => h.airports.includes("SBZ"))).toBe(true);
    expect(parseSuggestions('{"suggestions":[{"code":"SBZ"}]}', withAi).suggestions).toEqual([]);
  });
});

describe("calling the model", () => {
  const cfg = { ...DEFAULT_AI, provider: "groq" as const, model: "openai/gpt-oss-120b", key: "gsk_test" };
  it("needs a key", async () => {
    await expect(askModel(fakeHttp([]), { ...DEFAULT_AI }, "s", "u")).rejects.toMatchObject({ kind: "noKey" });
  });
  it("calls Groq's OpenAI-compatible endpoint with JSON mode and the bearer key", async () => {
    const seen: { url: string; body: any; headers: any }[] = [];
    const r = await suggestHubs(fakeHttp([answer('{"suggestions":[{"code":"SBZ","why":"x"}]}')], seen), cfg, m, DEFAULT_RULES, null);
    expect(seen[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(seen[0].headers.Authorization).toBe("Bearer gsk_test");
    expect(seen[0].body.model).toBe("openai/gpt-oss-120b");
    expect(seen[0].body.response_format).toEqual({ type: "json_object" });
    expect(r.suggestions[0].code).toBe("SBZ");
    expect(r.model).toBe("Groq · openai/gpt-oss-120b");
  });
  it("defaults to xAI Grok at api.x.ai with grok-4.7", async () => {
    const seen: { url: string; body: any; headers: any }[] = [];
    await askModel(fakeHttp([answer("{}")], seen), { ...DEFAULT_AI, key: "xai-test" }, "s", "u");
    expect(seen[0].url).toBe("https://api.x.ai/v1/chat/completions");
    expect(seen[0].body.model).toBe("grok-4.7");
    expect(seen[0].headers.Authorization).toBe("Bearer xai-test");
  });
  it("retries without JSON mode when the model rejects it", async () => {
    const seen: { url: string; body: any; headers: any }[] = [];
    const text = await askModel(fakeHttp([{ status: 400, json: { error: "json mode" } }, answer("{}")], seen), cfg, "s", "u");
    expect(text).toBe("{}");
    expect(seen[1].body.response_format).toBeUndefined();
  });
  it("explains a refused key and the rate limit", async () => {
    await expect(askModel(fakeHttp([{ status: 401, json: {} }]), cfg, "s", "u")).rejects.toMatchObject({ kind: "badKey" });
    await expect(askModel(fakeHttp([{ status: 429, json: {} }]), cfg, "s", "u")).rejects.toMatchObject({ kind: "rateLimit" });
  });
});
