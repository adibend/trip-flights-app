import { Capacitor, CapacitorCookies, CapacitorHttp } from "@capacitor/core";

export const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

export interface Http {
  getText(url: string, headers?: Record<string, string>): Promise<{ status: number; text: string }>;
  postJson(url: string, body: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any }>;
  getJson(url: string): Promise<any>;
  cookie(url: string, name: string): Promise<string | undefined>;
}

export const isNative = () => Capacitor.isNativePlatform();

/** Native HTTP on the phone: no CORS, requests leave from the phone's own network. */
export const nativeHttp: Http = {
  async getText(url, headers = {}) {
    const r = await CapacitorHttp.get({ url, headers: { "User-Agent": DESKTOP_UA, ...headers }, responseType: "text" });
    return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
  },
  async postJson(url, body, headers = {}) {
    const r = await CapacitorHttp.post({
      url,
      data: body,
      headers: { "User-Agent": DESKTOP_UA, "Content-Type": "application/json", Accept: "application/json", ...headers },
    });
    const json = typeof r.data === "string" ? safeParse(r.data) : r.data;
    return { status: r.status, json };
  },
  async getJson(url) {
    const r = await CapacitorHttp.get({ url, headers: { Accept: "application/json" } });
    return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
  },
  async cookie(url, name) {
    const all = await CapacitorCookies.getCookies({ url });
    return all[name];
  },
};

function safeParse(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
