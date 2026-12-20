// Short, clear addresses in front of the app's server (trip-flights-ai), through a service binding:
//   trip-flights.<sub>.workers.dev          -> the web app       (PREFIX "/app")
//   trip-flights-android.<sub>.workers.dev  -> the APK download  (PREFIX "")
const INTERNAL = "https://trip-flights-ai.internal";

export function mapPath(pathname, prefix) {
  if (!prefix) return pathname;
  if (pathname === "/" || pathname === prefix) return prefix + "/";
  if (pathname.startsWith(prefix + "/")) return pathname;
  return prefix + pathname;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const prefix = env.PREFIX || "";
    // The admin page stays on the main address only (it is locked to the home network there).
    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) return new Response("Not found", { status: 404 });
    const target = new URL(mapPath(url.pathname, prefix) + url.search, INTERNAL);
    const r = await env.MAIN.fetch(new Request(target, request));
    // Redirects from the main server point at its own host; keep visitors on this address.
    const loc = r.headers.get("location");
    if (loc && loc.startsWith(INTERNAL)) {
      let rest = loc.slice(INTERNAL.length);
      if (prefix && rest.startsWith(prefix)) rest = rest.slice(prefix.length);
      const h = new Headers(r.headers);
      h.set("location", rest || "/");
      return new Response(r.body, { status: r.status, headers: h });
    }
    return r;
  },
};
