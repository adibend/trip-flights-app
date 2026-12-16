// Whole-trip cost: flights + hotels + extras, and a comparison with a previous trip.
export interface Extras {
  bagUsd: number; // per person, per flight
  bagFlights: number; // how many flights each person checks a bag on
  cityTaxUsd: number; // per person, per night
  ticketsUsd: number; // event tickets, total
  otherUsd: number;
}
export const DEFAULT_EXTRAS: Extras = { bagUsd: 0, bagFlights: 0, cityTaxUsd: 0, ticketsUsd: 0, otherUsd: 0 };

export interface PreviousTrip {
  label: string; // e.g. "UNTOLD 2026"
  date: string; // when it was paid, for the exchange rate
  currency: string;
  flights: number;
  hotels: number;
  extras: number;
  usdRate: number | null; // 1 unit of currency in USD on `date`
}

export interface CostBreakdown {
  flights: number;
  hotels: number;
  bags: number;
  cityTax: number;
  tickets: number;
  other: number;
  total: number;
}

export function tripCost(flights: number, hotels: number, people: number, hotelNights: number, x: Extras): CostBreakdown {
  const bags = x.bagUsd * x.bagFlights * people;
  const cityTax = x.cityTaxUsd * people * hotelNights;
  const total = flights + hotels + bags + cityTax + x.ticketsUsd + x.otherUsd;
  return { flights, hotels, bags, cityTax, tickets: x.ticketsUsd, other: x.otherUsd, total };
}

export function previousUsd(p: PreviousTrip): { flights: number; hotels: number; extras: number; total: number } | null {
  if (p.usdRate == null) return null;
  const f = p.flights * p.usdRate, h = p.hotels * p.usdRate, e = p.extras * p.usdRate;
  return { flights: f, hotels: h, extras: e, total: f + h + e };
}
