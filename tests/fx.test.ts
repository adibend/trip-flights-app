// Currency rates: Frankfurter's new address first, a second free source when it doesn't answer.
import { beforeEach, describe, expect, it } from "vitest";
import { clearFxCache, usdRate } from "../src/fx";
import { fetchRates } from "../src/currency";
import type { Http } from "../src/http";

const http = (answer: (url: string) => unknown) => ({ getJson: async (u: string) => answer(u) }) as unknown as Http;

describe("currency rates", () => {
  beforeEach(() => clearFxCache());
  it("reads Frankfurter's new address", async () => {
    const asked: string[] = [];
    const r = await usdRate(http((u) => (asked.push(u), { date: "2026-12-28", rates: { USD: 1.07 } })), "EUR");
    expect(r).toEqual({ rate: 1.07, date: "2026-12-28" });
    expect(asked[0]).toBe("https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD");
  });
  it("falls back to the second source when Frankfurter fails", async () => {
    const r = await usdRate(http((u) => {
      if (u.includes("frankfurter")) throw new TypeError("Failed to fetch");
      return { date: "2026-12-28", ils: { usd: 0.28 } };
    }), "ILS");
    expect(r).toEqual({ rate: 0.28, date: "2026-12-28" });
  });
  it("display rates fall back the same way", async () => {
    const r = await fetchRates(http((u) => {
      if (u.includes("frankfurter")) throw new TypeError("Failed to fetch");
      return { date: "2026-12-28", usd: { eur: 0.94, ils: 3.6 } };
    }));
    expect(r).toEqual({ date: "2026-12-28", EUR: 0.94, ILS: 3.6 });
  });
});
