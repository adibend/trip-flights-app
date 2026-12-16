// A minimal Google Flights page with the `ds:1` block laid out the way the real one is
// (same indices fast-flights' parser reads).
function seg(from: string, to: string, dep: (number | null)[], depDate: number[], arr: (number | null)[], arrDate: number[]) {
  const s: unknown[] = Array(22).fill(null);
  s[3] = from; s[4] = from + " Airport"; s[5] = to + " Airport"; s[6] = to;
  s[8] = dep; s[10] = arr; s[11] = 120; s[17] = "A320"; s[20] = depDate; s[21] = arrDate;
  return s;
}
function flight(price: number, airlines: string[], segs: unknown[][]) {
  const f: unknown[] = Array(23).fill(null);
  f[0] = "multi"; f[1] = airlines; f[2] = segs; f[22] = [null, null, null, null, null, null, null, 100, 110];
  return [f, [[null, price]]];
}
export function googlePage(rows: unknown[] | null, best: unknown[] | null = null): string {
  const payload: unknown[] = Array(8).fill(null);
  payload[2] = [best];
  payload[3] = [rows];
  payload[7] = [null, [[["OW", "Oneworld"]], [["RO", "TAROM"]]]];
  return `<html><script class="ds:1" nonce="x">AF_initDataCallback({key: 'ds:1', hash: '2', data:${JSON.stringify(payload)}, sideChannel: {}});</script></html>`;
}
export const OTP_CLJ = googlePage([
  flight(190, ["TAROM"], [seg("OTP", "CLJ", [7, 10], [2027, 8, 4], [8, 15], [2027, 8, 4])]),
  flight(240, ["Lufthansa"], [
    seg("OTP", "MUC", [6], [2027, 8, 4], [7, 40], [2027, 8, 4]),
    seg("MUC", "CLJ", [9, 5], [2027, 8, 4], [null, 50], [2027, 8, 5]),
  ]),
]);
