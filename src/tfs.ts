// Encodes a Google Flights search as the `tfs` URL parameter (base64 protobuf),
// the same message fast-flights builds: Info{data, passengers, seat, trip}.

function varint(n: number): number[] {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
  return out;
}

const key = (field: number, wire: number) => varint((field << 3) | wire);

function lenDelimited(field: number, bytes: number[]): number[] {
  return [...key(field, 2), ...varint(bytes.length), ...bytes];
}

// IATA codes and dates are ASCII, so char codes are the UTF-8 bytes.
const str = (field: number, s: string) => lenDelimited(field, [...s].map((c) => c.charCodeAt(0) & 0xff));

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Plain base64 (the background runner has no btoa). */
export function base64(bytes: number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (b === undefined ? "=" : B64[(n >> 6) & 63]) + (c === undefined ? "=" : B64[n & 63]);
  }
  return out;
}

export interface TfsLeg {
  date: string; // YYYY-MM-DD
  from: string; // IATA
  to: string;
}

export function encodeTfs(legs: TfsLeg[], adults: number): string {
  const bytes: number[] = [];
  for (const leg of legs) {
    const flightData = [
      ...str(2, leg.date),
      ...lenDelimited(13, str(2, leg.from)),
      ...lenDelimited(14, str(2, leg.to)),
    ];
    bytes.push(...lenDelimited(3, flightData));
  }
  bytes.push(...lenDelimited(8, Array(adults).fill(1))); // passengers: ADULT x n (packed)
  bytes.push(...key(9, 0), 1); // seat: ECONOMY
  bytes.push(...key(19, 0), legs.length > 1 ? 3 : 2); // trip: ONE_WAY / MULTI_CITY
  return base64(bytes);
}
