// Trip assistant: the user describes a trip in their own words (any language); the AI turns it
// into the app's trip form, which the user checks before searching. Nothing is booked or searched.
import type { Http } from "./http";
import { AIRPORTS, REGIONS, parsePlaces } from "./airports";
import { askModel, AiError, type AiConfig } from "./ai";
import { defaultMulti, newGroup, validateMulti, type Group, type MultiTrip } from "./groups";
import { defaultSimple, validateSimple, type SimpleTrip } from "./simple";

export interface DraftTrip {
  kind: "simple" | "group";
  name: string;
  simple: SimpleTrip;
  multi: MultiTrip;
  directOnly: boolean;
  summary: string; // in the user's language
  questions: string[]; // what the user should still decide or check
  problem: string | null; // validation key if the form still has an error
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const iso = (v: unknown, fallback: string) => (typeof v === "string" && ISO.test(v.slice(0, 10)) ? v.slice(0, 10) : fallback);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

/** Airport codes from what the model wrote: codes, city names or "all airports of" a city. */
function codes(v: unknown): string {
  const raw = Array.isArray(v) ? v.join(",") : String(v ?? "");
  const out = new Set<string>();
  for (const part of raw.split(/[,;/]+/)) {
    const p = part.trim();
    if (!p) continue;
    if (/^[A-Za-z]{3}$/.test(p)) out.add(p.toUpperCase());
    else parsePlaces(p).forEach((c) => out.add(c));
  }
  return [...out].join(",");
}

/** An earlier exchange with the helper about the same trip, and the trip form as it stands now. */
export interface AskContext {
  turns: { who: "user" | "ai"; text: string }[];
  current: unknown;
}

export function buildTripPrompt(request: string, today: string, ctx?: AskContext): { system: string; user: string } {
  const catalog = AIRPORTS.map((a) => `${a.code} ${a.city.en}`).join("; ");
  const system = [
    "You turn a traveller's request (any language) into a trip form for a flight-search app. Do not invent prices.",
    `Today is ${today}. Resolve relative dates ("next summer", "in February") to real future dates (YYYY-MM-DD).`,
    "Use IATA airport codes; for a city with several airports give all of them comma-separated (London: LTN,LGW,STN,LHR).",
    "For a region rather than a city (the Black Forest, Tuscany, the Dolomites...), give every airport that serves it, using the region list when it has it, and say in the summary which airports you chose.",
    'kind "simple": one group, from A to B and back. kind "group": several groups who fly separately, meet in a city, then fly on together to a final destination.',
    "When dates are a single day, use it as both from and to. If the user gives no return, set oneWay true. Default to direct flights only unless the user accepts stops.",
    "Write summary and questions in the same language as the request.",
    'Answer with JSON only: {"kind":"simple|group","name":"short trip name",',
    '"simple":{"from":"TLV","to":"WAW","departFrom":"YYYY-MM-DD","departTo":"YYYY-MM-DD","oneWay":false,"returnFrom":"YYYY-MM-DD","returnTo":"YYYY-MM-DD","pax":2},',
    '"group":{"groups":[{"name":"Couple","adults":2,"childAges":[],"home":"TLV","via":"LTN,LGW","viaDate":"YYYY-MM-DD","viaEvent":"","viaEventDate":""}],"dest":"CLJ","meetFrom":"YYYY-MM-DD","meetTo":"YYYY-MM-DD","meetDaysMin":1,"meetDaysMax":2,"destBy":"YYYY-MM-DDTHH:MM","returnFrom":"YYYY-MM-DD","returnTo":"YYYY-MM-DD","destEvent":""},',
    '"directOnly":true,"summary":"one sentence","questions":["anything missing or assumed"]}. Fill only the part that matches kind.',
    "When the conversation so far and the trip as it stands are given, this is a follow-up about the same trip: start from that trip, keep every detail the new message does not change, and ask only what is still open.",
  ].join(" ");
  const history = ctx?.turns.length
    ? `Conversation so far:\n${ctx.turns.map((x) => `${x.who === "user" ? "Traveller" : "You"}: ${x.text}`).join("\n")}\nThe trip as it stands now (the traveller may have edited it): ${JSON.stringify(ctx.current)}\n`
    : "";
  const regions = REGIONS.map((r) => `${r.en}: ${r.codes.join(",")}`).join("; ");
  const user = `${history}${history ? "New message from the traveller" : "Request"}: ${request}\nAirport catalog (other IATA codes are allowed too): ${catalog}\nRegions: ${regions}`;
  return { system, user };
}

/** Turns the model's JSON into a complete, checked trip form. */
export function parseDraft(text: string): DraftTrip {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AiError("badAnswer", "no JSON");
  let d: any;
  try {
    d = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AiError("badAnswer", "invalid JSON");
  }
  const kind = d.kind === "group" ? "group" : "simple";
  const s0 = d.simple ?? {};
  const base = defaultSimple();
  const departFrom = iso(s0.departFrom, base.departFrom);
  const departTo = iso(s0.departTo, departFrom);
  const oneWay = s0.oneWay === true || (!s0.returnFrom && !s0.returnTo && kind === "simple" && s0.oneWay !== false);
  const returnFrom = iso(s0.returnFrom, addDays(departTo, 7));
  const simple: SimpleTrip = {
    ...base,
    from: codes(s0.from) || base.from,
    to: codes(s0.to),
    departFrom,
    departTo: departTo < departFrom ? departFrom : departTo,
    oneWay,
    returnFrom,
    returnTo: iso(s0.returnTo, returnFrom) < returnFrom ? returnFrom : iso(s0.returnTo, returnFrom),
    pax: Math.min(9, Math.max(1, Number(s0.pax) || 1)),
  };
  const g0 = d.group ?? {};
  const mBase = defaultMulti();
  const groups: Group[] = (Array.isArray(g0.groups) && g0.groups.length ? g0.groups : mBase.groups).slice(0, 6).map((g: any, i: number) =>
    newGroup(i + 1, {
      name: String(g.name || `Group ${i + 1}`).slice(0, 30),
      adults: Math.min(9, Math.max(1, Number(g.adults) || 1)),
      childAges: (Array.isArray(g.childAges) ? g.childAges : []).map(Number).filter((a: number) => a >= 0 && a < 18).slice(0, 6),
      home: codes(g.home) || "TLV",
      via: codes(g.via),
      viaDate: g.via ? iso(g.viaDate, "") : "",
      viaEvent: String(g.viaEvent ?? "").slice(0, 40),
      viaEventDate: iso(g.viaEventDate, ""),
    }));
  const meetFrom = iso(g0.meetFrom, mBase.meetFrom);
  const meetTo = iso(g0.meetTo, meetFrom) < meetFrom ? meetFrom : iso(g0.meetTo, meetFrom);
  const destByRaw = typeof g0.destBy === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(g0.destBy) ? g0.destBy.slice(0, 16) : `${addDays(meetTo, Math.max(1, Number(g0.meetDaysMax) || 2) + 1)}T23:59`;
  const returnFromG = iso(g0.returnFrom, addDays(destByRaw.slice(0, 10), 4));
  const multi: MultiTrip = {
    ...mBase,
    groups,
    dest: codes(g0.dest),
    meetFrom,
    meetTo,
    meetDaysMin: Math.min(7, Math.max(0, Number(g0.meetDaysMin ?? 1))),
    meetDaysMax: Math.min(7, Math.max(0, Number(g0.meetDaysMax ?? 2))),
    destBy: destByRaw,
    returnFrom: returnFromG,
    returnTo: iso(g0.returnTo, returnFromG) < returnFromG ? returnFromG : iso(g0.returnTo, returnFromG),
    destEvent: String(g0.destEvent ?? "").slice(0, 40),
    hubDirect: d.directOnly !== false,
    aiHubs: "",
  };
  if (multi.meetDaysMax < multi.meetDaysMin) multi.meetDaysMax = multi.meetDaysMin;
  const problem = kind === "simple" ? validateSimple(simple) : validateMulti(multi);
  return {
    kind,
    name: String(d.name ?? "").slice(0, 60),
    simple,
    multi,
    directOnly: d.directOnly !== false,
    summary: String(d.summary ?? "").slice(0, 300),
    questions: (Array.isArray(d.questions) ? d.questions : []).map((q: unknown) => String(q).slice(0, 200)).slice(0, 4),
    problem,
  };
}

export async function draftTrip(http: Http, cfg: AiConfig, request: string, today = new Date().toISOString().slice(0, 10), ctx?: AskContext): Promise<DraftTrip> {
  const { system, user } = buildTripPrompt(request, today, ctx);
  return parseDraft(await askModel(http, cfg, system, user));
}
