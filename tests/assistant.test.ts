import { describe, expect, it } from "vitest";
import { buildTripPrompt, draftTrip, parseDraft } from "../src/assistant";
import { DEFAULT_AI } from "../src/ai";
import type { Http } from "../src/http";

describe("trip assistant", () => {
  it("tells the model today's date and the form shape", () => {
    const { system, user } = buildTripPrompt("אחותי טסה לוורשה", "2026-12-16");
    expect(system).toMatch(/Today is 2026-12-16/);
    expect(system).toMatch(/same language as the request/);
    expect(user).toMatch(/Request: אחותי טסה לוורשה/);
  });
  it("turns a simple answer into a valid trip form", () => {
    const d = parseDraft('{"kind":"simple","name":"Sister to Warsaw","simple":{"from":"TLV","to":"Warsaw","departFrom":"2027-02-10","departTo":"2027-02-10","returnFrom":"2027-02-14","returnTo":"2027-02-14","pax":2},"directOnly":true,"summary":"TLV to Warsaw","questions":["Which airport in Warsaw?"]}');
    expect(d.kind).toBe("simple");
    expect(d.simple).toMatchObject({ from: "TLV", to: "WAW,WMI", departFrom: "2027-02-10", returnTo: "2027-02-14", pax: 2, oneWay: false });
    expect(d.problem).toBeNull();
    expect(d.questions).toEqual(["Which airport in Warsaw?"]);
  });
  it("marks a trip without a return as one way and repairs reversed dates", () => {
    const d = parseDraft('{"kind":"simple","simple":{"from":"TLV","to":"ATH","departFrom":"2027-03-05","departTo":"2027-03-01"}}');
    expect(d.simple.oneWay).toBe(true);
    expect(d.simple.departTo).toBe("2027-03-05");
    expect(d.directOnly).toBe(true);
  });
  it("builds a group trip with children and a meeting window", () => {
    const d = parseDraft(JSON.stringify({ kind: "group", name: "UNTOLD", group: {
      groups: [{ name: "Couple", adults: 2, home: "TLV", via: "London", viaDate: "2027-07-29", viaEvent: "J.Lo", viaEventDate: "2027-07-31" },
        { name: "Kids", adults: 2, childAges: [17], home: "TLV" }],
      dest: "CLJ", meetFrom: "2027-08-01", meetTo: "2027-08-04", meetDaysMin: 1, meetDaysMax: 2, destBy: "2027-08-05T10:00", returnFrom: "2027-08-09", returnTo: "2027-08-09", destEvent: "UNTOLD" } }));
    expect(d.kind).toBe("group");
    expect(d.multi.groups[0]).toMatchObject({ name: "Couple", via: "LTN,LGW,STN,LHR,LCY", viaEvent: "J.Lo" });
    expect(d.multi.groups[1].childAges).toEqual([17]);
    expect(d.multi).toMatchObject({ dest: "CLJ", destBy: "2027-08-05T10:00", hubDirect: true, aiHubs: "" });
    expect(d.problem).toBeNull();
  });
  it("reports an incomplete form instead of failing", () => {
    expect(parseDraft('{"kind":"simple","simple":{"from":"TLV"}}').problem).toBe("errPlaces");
  });
  it("asks the configured model", async () => {
    const seen: any[] = [];
    const http: Http = {
      getText: async () => ({ status: 200, text: "" }), getJson: async () => ({}), cookie: async () => undefined,
      postJson: async (url, body) => { seen.push({ url, body }); return { status: 200, json: { choices: [{ message: { content: '{"kind":"simple","simple":{"from":"TLV","to":"WAW","departFrom":"2027-02-10","returnFrom":"2027-02-14"}}' } }] } }; },
    };
    const d = await draftTrip(http, { ...DEFAULT_AI, key: "xai-k" }, "sister to Warsaw", "2026-12-16");
    expect(seen[0].url).toBe("https://api.x.ai/v1/chat/completions");
    expect(d.simple.to).toBe("WAW");
  });
});
