// Offline route map: Natural Earth land (world-atlas) drawn with d3-geo, no tiles or network.
import { geoMercator, geoPath, type GeoPermissibleObjects } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import land110 from "world-atlas/land-110m.json";
import { COORDS } from "./coords";

export interface MapRoute {
  from: string; // airport code
  to: string;
  slot: number; // color slot (1..5)
  dashed?: boolean;
  tip?: string; // shown on tap / hover: the leg, date, airline, price
}
export interface MapPlace {
  code: string;
  label: string;
}

const topo = land110 as unknown as Topology<{ land: GeometryCollection }>;
const LAND = feature(topo, topo.objects.land);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function routeMap(routes: MapRoute[], places: MapPlace[], width = 340, height = 260): string {
  const pts = [...new Set(routes.flatMap((r) => [r.from, r.to]))].filter((c) => COORDS[c]);
  if (pts.length < 2) return "";
  const mp: GeoPermissibleObjects = { type: "MultiPoint", coordinates: pts.map((c) => [COORDS[c][1], COORDS[c][0]]) };
  const proj = geoMercator().fitExtent([[26, 22], [width - 26, height - 22]], mp);
  const path = geoPath(proj);
  const land = path(LAND as GeoPermissibleObjects) ?? "";
  // Fan out routes that share the same pair of airports so they don't hide each other.
  const pairCount = new Map<string, number>();
  const lines = routes.filter((r) => COORDS[r.from] && COORDS[r.to] && r.from !== r.to).map((r) => {
    const a = proj([COORDS[r.from][1], COORDS[r.from][0]])!, b = proj([COORDS[r.to][1], COORDS[r.to][0]])!;
    const key = [r.from, r.to].sort().join("-");
    const n = pairCount.get(key) ?? 0;
    pairCount.set(key, n + 1);
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const bend = 0.18 * len * (n % 2 ? -1 : 1) * (1 + Math.floor(n / 2) * 0.6);
    const cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
    const d = `M${a[0].toFixed(1)},${a[1].toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)}`;
    const line = `<path d="${d}" class="route s${r.slot}${r.dashed ? " dashed" : ""}"/>`;
    // A wide invisible copy makes the thin line easy to tap.
    return r.tip ? `${line}<path d="${d}" class="route-hit" data-tip="${esc(r.tip)}"/>` : line;
  }).join("");
  const labelled = new Set<string>();
  const dots = places.filter((p) => COORDS[p.code]).map((p) => {
    const [x, y] = proj([COORDS[p.code][1], COORDS[p.code][0]])!;
    // Labels near the right edge go to the left of the dot so they stay inside the map.
    const right = x > width * 0.72;
    const lbl = labelled.has(p.label) ? "" :
      `<text x="${(right ? x - 6 : x + 6).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="${right ? "end" : "start"}" class="mlabel">${esc(p.label)}</text>`;
    labelled.add(p.label);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" class="mdot"/>${lbl}`;
  }).join("");
  return `<svg viewBox="0 0 ${width} ${height}" class="map" role="img"><rect width="${width}" height="${height}" class="sea"/><path d="${land}" class="land"/>${lines}${dots}</svg>`;
}
