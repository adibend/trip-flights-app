// The two short addresses: trip-flights (web app) and trip-flights-android (download).
import { describe, expect, it } from "vitest";
import alias, { mapPath } from "../worker/alias.js";

describe("short addresses", () => {
  it("maps the web app address onto /app", () => {
    expect(mapPath("/", "/app")).toBe("/app/");
    expect(mapPath("/assets/index-1.js", "/app")).toBe("/app/assets/index-1.js");
    expect(mapPath("/manifest.webmanifest", "/app")).toBe("/app/manifest.webmanifest");
    expect(mapPath("/app/", "/app")).toBe("/app/");
    expect(mapPath("/app", "/app")).toBe("/app/");
  });

  it("passes the download address through unchanged", () => {
    expect(mapPath("/", "")).toBe("/");
    expect(mapPath("/trip-flights.apk", "")).toBe("/trip-flights.apk");
    expect(mapPath("/version.json", "")).toBe("/version.json");
  });

  it("asks the main server, keeps redirects on the short address, and hides the admin page", async () => {
    const seen = [];
    const env = (prefix, location) => ({
      PREFIX: prefix,
      MAIN: { fetch: async (r) => (seen.push(new URL(r.url).pathname + new URL(r.url).search), location ? new Response(null, { status: 302, headers: { location } }) : new Response("ok")) },
    });
    expect(await (await alias.fetch(new Request("https://trip-flights.x.dev/assets/a.js?v=1"), env("/app"))).text()).toBe("ok");
    expect(seen.at(-1)).toBe("/app/assets/a.js?v=1");
    const r = await alias.fetch(new Request("https://trip-flights.x.dev/app"), env("/app", "https://trip-flights-ai.internal/app/"));
    expect(r.headers.get("location")).toBe("/");
    expect((await alias.fetch(new Request("https://trip-flights-android.x.dev/admin/"), env(""))).status).toBe(404);
  });
});
