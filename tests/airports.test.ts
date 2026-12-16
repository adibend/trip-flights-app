import { expect, it } from "vitest";
import { parsePlaces, placesLabel } from "../src/airports";

it("understands codes, city names in both languages and picked entries", () => {
  expect(parsePlaces("WAW")).toEqual(["WAW"]);
  expect(parsePlaces("Warsaw")).toEqual(["WAW", "WMI"]);
  expect(parsePlaces("ורשה")).toEqual(["WAW", "WMI"]);
  expect(parsePlaces("Warsaw · Chopin (WAW)")).toEqual(["WAW"]);
  expect(parsePlaces("Warsaw · all airports (WAW,WMI)")).toEqual(["WAW", "WMI"]);
  expect(parsePlaces("tlv, LTN ,lgw")).toEqual(["TLV", "LTN", "LGW"]);
  expect(placesLabel(["WAW", "WMI"], "he")).toBe("ורשה");
});
