// Countries in the search box, and the matches offered as you type.
import { describe, expect, it } from "vitest";
import { countryOf, parsePlaces, suggestPlaces } from "../src/airports";

describe("countries", () => {
  it("a country name, in English, Hebrew or a common other name, stands for its main airports", () => {
    expect(parsePlaces("Italy")).toEqual(["FCO", "MXP", "BGY", "VCE", "NAP", "BLQ"]);
    expect(parsePlaces("איטליה")).toEqual(parsePlaces("Italy"));
    expect(parsePlaces("england")).toContain("LHR");
    expect(parsePlaces("יוון")).toContain("ATH");
    expect(countryOf("Narnia")).toBeUndefined();
  });
  it("a picked country entry keeps its airports", () => {
    expect(parsePlaces("Spain · country (BCN,MAD,AGP,PMI,VLC)")).toEqual(["BCN", "MAD", "AGP", "PMI", "VLC"]);
  });
});

describe("matches as you type", () => {
  it("offers countries, regions, cities and airports that start with the text", () => {
    expect(suggestPlaces("ital", "en")[0].label).toMatch(/^Italy · country/);
    expect(suggestPlaces("איט", "he")[0].label).toMatch(/^איטליה · מדינה/);
    const lon = suggestPlaces("lon", "en").map((x) => x.label);
    expect(lon[0]).toMatch(/^London · all airports/);
    expect(suggestPlaces("black", "en")[0].codes).toContain("BSL");
    expect(suggestPlaces("WAW", "en")[0].codes).toEqual(["WAW"]);
  });
  it("offers at most 6, none for empty text", () => {
    expect(suggestPlaces("a", "en").length).toBeLessThanOrEqual(6);
    expect(suggestPlaces("  ", "en")).toEqual([]);
  });
});
