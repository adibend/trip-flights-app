// The weekly refresh of the baggage rules accepts only what the airline's page itself says.
import { describe, expect, it } from "vitest";
import { BUNDLED } from "../src/bags";
import { checkProposal, extractionPrompt, fingerprint, pageText, sha256 } from "../src/bag-refresh";

const wizz = BUNDLED.airlines.find((a) => a.code === "W6")!;
const page = pageText(`<html><script>var x=1</script><h1>Checked-in baggage</h1><p>10 kg bag from &euro;5 to &euro;65.</p>
  <p>20 kg: &euro;15 to &euro;90. 26 kg: &euro;16 to &euro;94. 32 kg: &euro;25.5 to &euro;104. Up to 3 bags online.</p></html>`);

describe("reading a page", () => {
  it("keeps the visible text and drops scripts", () => {
    expect(page).toContain("10 kg bag from €5 to €65.");
    expect(page).not.toContain("var x");
  });

  it("a change in wording alone doesn't count as a change", async () => {
    const a = await sha256(fingerprint("Checked bags: 20 kg from €13"));
    const b = await sha256(fingerprint("Hold luggage — 20 kg, starting at €13!"));
    const c = await sha256(fingerprint("Hold luggage — 20 kg, starting at €15!"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("the AI is told to change only what the page says and to use only its numbers", () => {
    const { system, user } = extractionPrompt(wizz, page);
    expect(system).toMatch(/Every number you write must appear in the page text/);
    expect(user).toContain("Wizz Air");
    expect(user).toContain(page);
  });
});

describe("checking the AI's proposal", () => {
  const tiers = (t20: [number, number]) => wizz.tiers!.map((t) => (t.kg === 20 ? { ...t, min: t20[0], max: t20[1] } : t));

  it("a grounded change is proposed, dated and marked as automatic", () => {
    const c = checkProposal(wizz, { tiers: tiers([15, 90]) }, page, "2027-01-04");
    expect(c.ok).toBe(true);
    expect(c.changes).toEqual([{ field: "tier 20 kg low", from: 13, to: 15 }, { field: "tier 20 kg high", from: 86.5, to: 90 }]);
    expect(c.row.tiers!.find((t) => t.kg === 20)).toMatchObject({ min: 15, max: 90, kg: 20 });
    expect(c.row.tiers!.find((t) => t.kg === 10)!.perPaxMax).toBe(1); // other details kept
    expect(c.row).toMatchObject({ checkedAt: "2027-01-04", status: "auto" });
  });

  it("a number that isn't on the page is rejected", () => {
    const c = checkProposal(wizz, { tiers: tiers([14, 90]) }, page, "2027-01-04");
    expect(c.ok).toBe(false);
    expect(c.errors[0]).toMatch(/14 is not on the page/);
  });

  it("a heavier bag that costs less, or a low above the high, is rejected", () => {
    const cheaper = checkProposal(wizz, { tiers: tiers([15, 90]).map((t) => (t.kg === 26 ? { ...t, min: 5, max: 65 } : t)) }, page, "2027-01-04");
    expect(cheaper.errors.some((e) => /costs less than 20 kg/.test(e))).toBe(true);
    expect(checkProposal(wizz, { tiers: tiers([90, 15]) }, page, "2027-01-04").errors.some((e) => /low above high/.test(e))).toBe(true);
  });

  it("the same numbers mean still current: no change, no new date", () => {
    const c = checkProposal(wizz, { tiers: wizz.tiers }, page, "2027-01-04");
    expect(c.ok).toBe(true);
    expect(c.changes).toEqual([]);
    expect(c.row.checkedAt).toBe(wizz.checkedAt);
  });

  it("weights over 32 kg and impossible bag counts are rejected", () => {
    expect(checkProposal(wizz, { tiers: [...wizz.tiers!, { kg: 40, min: 5, max: 65 }] }, page + " 40", "2027-01-04").ok).toBe(false);
    expect(checkProposal(wizz, { maxPiecesPerPax: 0 }, page + " 0", "2027-01-04").ok).toBe(false);
  });
});
