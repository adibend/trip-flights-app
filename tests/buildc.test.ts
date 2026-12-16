import { describe, expect, it } from "vitest";
import { advice, compareSnapshots, DEFAULT_THRESHOLDS, isDue, lastSlot, type Snapshot } from "../src/alerts";
import { adultsPerRoom, bestPrice, hotelSearchLinks, nights, verdict, type Hotel, type SitePrice } from "../src/hotels";
import { tripCost } from "../src/costs";

const snap = (legs: Record<string, [number, string]>, alts: Record<string, number> = {}, dest: string[] = []): Snapshot => ({
  legs: Object.fromEntries(Object.entries(legs).map(([k, [usd, airline]]) => [k, { usd, source: "google", airline }])), alts, destFlights: dest,
});

describe("alerts", () => {
  it("flags leg drops by % or $, alternative drops, sales and new routes", () => {
    const prev = snap({ "TLV→LTN": [300, "El Al"], "OTP→CLJ": [200, "TAROM"], "TLV→OTP": [100, "Wizz Air"] }, { Bucharest: 2000 }, ["TAROM|07:10"]);
    const cur = snap({ "TLV→LTN": [270, "El Al"], "OTP→CLJ": [195, "TAROM"], "TLV→OTP": [80, "Wizz Air"] }, { Bucharest: 1940 }, ["TAROM|07:10", "Wizz Air|18:00"]);
    const a = compareSnapshots(prev, cur, DEFAULT_THRESHOLDS);
    expect(a.map((x) => x.kind).sort()).toEqual(["alt", "leg", "newRoute", "sale"]);
    expect(a.find((x) => x.kind === "leg")!.text.en).toContain("TLV→LTN"); // −$30 / −10%
    expect(compareSnapshots(null, cur, DEFAULT_THRESHOLDS)).toEqual([]);
  });
  it("runs once per scheduled time", () => {
    const times = ["06:47", "13:47", "19:47", "23:47"];
    const now = new Date(2027, 0, 10, 14, 5);
    expect(new Date(lastSlot(times, now)!).getHours()).toBe(13);
    expect(isDue(times, null, now)).toBe(true);
    expect(isDue(times, new Date(2027, 0, 10, 13, 50).getTime(), now)).toBe(false);
    expect(isDue(times, new Date(2027, 0, 10, 7, 0).getTime(), now)).toBe(true);
    expect(new Date(lastSlot(times, new Date(2027, 0, 10, 5, 0))!).getDate()).toBe(9); // yesterday 23:47
  });
  it("suggests a target and a book-by date", () => {
    const a = advice("2027-07-29", 2100, 2059, new Date("2027-01-10"));
    expect(a).toEqual({ target: 2059, bookBy: "2027-05-30", status: "good" });
    expect(advice("2027-07-29", 2400, 2059, new Date("2027-01-10")).status).toBe("wait");
    expect(advice("2027-07-29", 2400, 2059, new Date("2027-07-01")).status).toBe("late");
  });
});

const sp = (site: SitePrice["site"], price: number | null, available = true): SitePrice => ({ site, breakfastUsd: price, roomOnlyUsd: null, available, checkedAt: "" });
const hotel = (prices: SitePrice[]): Hotel => ({ id: "h", name: "H", score: 8.5, prices, chosen: false });

describe("hotels", () => {
  it("verifies only on two sites that agree, never on Trip.com alone", () => {
    expect(verdict(hotel([sp("Booking", 500), sp("Expedia", 520)]))).toBe("verified");
    expect(verdict(hotel([sp("Booking", 500)]))).toBe("single");
    expect(verdict(hotel([sp("Booking", 500), sp("Trip.com", 505)]))).toBe("single");
    expect(verdict(hotel([sp("Booking", 500), sp("Expedia", 640)]))).toBe("single"); // they disagree
    expect(verdict(hotel([sp("Trip.com", 300), sp("Booking", 500), sp("Expedia", 510)]))).toBe("ghost");
    expect(verdict(hotel([sp("Kayak", 400), sp("Booking", null, false)]))).toBe("ghost");
    expect(verdict(hotel([]))).toBe("unavailable");
    expect(bestPrice(hotel([sp("Trip.com", 300), sp("Booking", 500), sp("Expedia", 510)]))).toBe(500);
  });
  it("builds filtered search links with children's ages for Booking", () => {
    const stop = { key: "dest", code: "CLJ", checkin: "2027-08-05", checkout: "2027-08-09", adults: 4, childAges: [17], rooms: 2 };
    expect(nights(stop)).toBe(4);
    const l = hotelSearchLinks(stop, 8, "en");
    expect(l.Booking).toContain("group_adults=4&group_children=1&age=17&no_rooms=2");
    expect(decodeURIComponent(l.Booking)).toContain("ht_id=204;review_score=80;mealplan=1");
    expect(l.Expedia).toContain("destination=Cluj%2C%20Romania");
    expect(l.Expedia).toContain("rooms=2&adults=2%2C2&children=1_17");
    expect(l["Hotels.com"]).toContain("startDate=2027-08-05&endDate=2027-08-09");
    expect(decodeURIComponent(l["Google Hotels"])).toContain("hotels in Cluj, Romania from Aug 5, 2027 to Aug 9, 2027 for 5 adults in 2 rooms");
    expect(l.Kayak).toContain("/hotels/Cluj/2027-08-05/2027-08-09/5adults/2rooms");
    expect(l.Booking).toContain("ss=Cluj&checkin");
  });
  it("splits adults over rooms and keeps the country for Warsaw", () => {
    expect(adultsPerRoom(5, 2)).toEqual([3, 2]);
    expect(adultsPerRoom(2, 3)).toEqual([1, 1]);
    const l = hotelSearchLinks({ key: "dest", code: "WAW", checkin: "2027-02-10", checkout: "2027-02-14", adults: 2, childAges: [], rooms: 1 }, 8, "en");
    expect(l.Expedia).toContain("destination=Warsaw%2C%20Poland&startDate=2027-02-10&endDate=2027-02-14&rooms=1&adults=2");
    expect(l.Booking).toContain("checkin=2027-02-10&checkout=2027-02-14&group_adults=2&group_children=0&no_rooms=1");
  });
});

describe("costs", () => {
  it("adds flights, hotels and extras", () => {
    const c = tripCost(1860, 1200, 5, 4, { bagUsd: 40, bagFlights: 3, cityTaxUsd: 2, ticketsUsd: 900, otherUsd: 100 });
    expect(c).toEqual({ flights: 1860, hotels: 1200, bags: 600, cityTax: 40, tickets: 900, other: 100, total: 4700 });
  });
});
