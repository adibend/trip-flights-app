import { DESKTOP_UA, type Http } from "./http";

/** The flight sites the server's /relay reaches (worker/ai.js RELAY_HOSTS). */
const RELAY_SITES = new Set(["www.google.com", "www.wizzair.com", "be.wizzair.com", "www.ryanair.com", "api.travelpayouts.com"]);

/**
 * The web app's way to the flight sites: each request goes through the AI server's /relay, which
 * passes it on (browsers may not read those sites directly). Cookies the sites set are kept here,
 * per app session, as a phone would keep them.
 */
export function relayHttp(base: string, auth: () => Promise<Record<string, string>>, fetchFn: typeof fetch = (...a) => fetch(...a), wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Http {
  const jar = new Map<string, string>();
  const keep = (setCookie: string[]) => {
    for (const c of setCookie ?? []) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
    }
  };
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const send = async (url: string, method: "GET" | "POST", headers: Record<string, string>, body?: string, tries = 0): Promise<{ status: number; text: string }> => {
    let r: Response;
    try {
      r = await fetchFn(`${base.replace(/\/$/, "")}/relay`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(await auth()) },
        body: JSON.stringify({ url, method, body, headers: { "User-Agent": DESKTOP_UA, ...(jar.size ? { Cookie: cookieHeader() } : {}), ...headers } }),
      });
    } catch {
      // The server itself couldn't be reached for a moment: try again once before giving up.
      if (tries < 1) {
        await wait(2000);
        return send(url, method, headers, body, tries + 1);
      }
      return { status: 503, text: JSON.stringify({ error: "server unreachable" }) };
    }
    const out = (await r.json().catch(() => null)) as { status?: number; text?: string; setCookie?: string[]; error?: string; retryAfter?: number } | null;
    // The server's own per-minute cap: wait as it says and send again, instead of reporting the
    // flight site as refusing (it never saw the request).
    if (r.status === 429 && out?.error === "slow_down" && tries < 3) {
      await wait(Math.min(60, Math.max(1, out.retryAfter ?? 10)) * 1000);
      return send(url, method, headers, body, tries + 1);
    }
    // The relay itself refused (signed out, too many searches a minute): report it like the site would.
    if (!r.ok || !out || out.status == null) return { status: r.status === 200 ? 502 : r.status, text: JSON.stringify(out ?? {}) };
    keep(out.setCookie ?? []);
    return { status: out.status, text: out.text ?? "" };
  };
  const parse = (t: string) => {
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  };
  return {
    getText: (url, headers = {}) => send(url, "GET", headers),
    async postJson(url, body, headers = {}) {
      const r = await send(url, "POST", { "Content-Type": "application/json", Accept: "application/json", ...headers }, JSON.stringify(body));
      return { status: r.status, json: parse(r.text) };
    },
    async getJson(url) {
      // Open APIs that allow browsers (currency rates, the app's own release info) are read directly.
      if (!RELAY_SITES.has(new URL(url).hostname)) return (await fetchFn(url)).json();
      return parse((await send(url, "GET", { Accept: "application/json" })).text);
    },
    async cookie(_url, name) {
      return jar.get(name);
    },
  };
}
