import { expect, it } from "vitest";
import { routeMap } from "../src/map";

it("draws land, one curve per route and labelled airports", () => {
  const svg = routeMap(
    [{ from: "TLV", to: "LTN", slot: 1 }, { from: "LTN", to: "OTP", slot: 2 }, { from: "OTP", to: "CLJ", slot: 4 }, { from: "OTP", to: "CLJ", slot: 2, dashed: true }],
    [{ code: "TLV", label: "Tel Aviv" }, { code: "LTN", label: "London" }, { code: "OTP", label: "Bucharest" }, { code: "CLJ", label: "Cluj" }],
  );
  expect(svg).toContain('class="land"');
  expect(svg.match(/class="route/g)).toHaveLength(4);
  expect(svg).toContain("Bucharest");
  expect(svg).toContain("dashed");
  expect(routeMap([{ from: "TLV", to: "XXX", slot: 1 }], [])).toBe("");
});
