// Keeping data/bags.json current (scripts/bag-policies.ts, weekly): read each airline's pages,
// notice a change, have the AI propose the new numbers, and accept only what the page itself says.
import type { AirlinePolicy, Package, Tier } from "./bags";

/** Visible text of a page, for hashing and for the AI. */
export function pageText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&euro;/g, "€").replace(/&pound;/g, "£").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** What a page says about prices and weights: its numbers in order, so wording and layout changes don't count. */
export function fingerprint(text: string): string {
  return (text.match(/\d+(?:[.,]\d+)?/g) ?? []).join(" ");
}

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The part of a row the AI may change. */
export interface Proposal {
  tiers?: Tier[];
  packages?: Package[];
  trolley?: { min: number | null; max: number | null };
  maxPiecesPerPax?: number;
}

export function extractionPrompt(row: AirlinePolicy, text: string): { system: string; user: string } {
  const current: Proposal = { tiers: row.tiers, packages: row.packages, trolley: row.trolley ? { min: row.trolley.min, max: row.trolley.max } : undefined, maxPiecesPerPax: row.maxPiecesPerPax };
  return {
    system: [
      "You update an airline's checked-baggage rules from the text of its own page.",
      "Return the same JSON shape as the current rules. Change a value only where the page states it; keep every other value as it is.",
      "Prices are per item, per one-way flight, bought online when booking, in the airline's currency. Use null for an unknown low or high.",
      "Every number you write must appear in the page text. Answer with JSON only.",
    ].join(" "),
    user: `Airline: ${row.name} (${row.currency})\nCurrent rules: ${JSON.stringify(current)}\nPage text:\n${text.slice(0, 12000)}`,
  };
}

export interface Change { field: string; from: unknown; to: unknown }
export interface Checked { ok: boolean; errors: string[]; changes: Change[]; row: AirlinePolicy }

const nums = (text: string) => new Set((text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", "."))));

/**
 * Accepts the AI's proposal only if it is sane and grounded: weights up to 32 kg, low ≤ high, heavier
 * never cheaper, and every changed number written on the page. Returns the updated row and the changes.
 */
export function checkProposal(row: AirlinePolicy, p: Proposal, text: string, today: string): Checked {
  const errors: string[] = [];
  const onPage = nums(text);
  const changes: Change[] = [];
  const next: AirlinePolicy = structuredClone(row);
  const grounded = (field: string, from: number | null | undefined, to: number | null | undefined) => {
    if (to === from || to === undefined) return;
    if (to != null && !onPage.has(to)) errors.push(`${field}: ${to} is not on the page`);
    changes.push({ field, from: from ?? null, to });
  };
  if (p.tiers) {
    if (!Array.isArray(p.tiers) || p.tiers.some((t) => typeof t?.kg !== "number")) errors.push("tiers: not a list of weights");
    else {
      for (const t of p.tiers) {
        const was = row.tiers?.find((x) => x.kg === t.kg);
        if (!was) { grounded(`tier ${t.kg} kg`, null, t.kg); }
        grounded(`tier ${t.kg} kg low`, was?.min, t.min);
        grounded(`tier ${t.kg} kg high`, was?.max, t.max);
        if (t.kg > 32 || t.kg <= 0) errors.push(`tier ${t.kg} kg: weight out of range`);
        if (t.min != null && t.max != null && t.min > t.max) errors.push(`tier ${t.kg} kg: low above high`);
        if (t.min == null && t.max == null) errors.push(`tier ${t.kg} kg: no price`);
      }
      for (const was of row.tiers ?? []) if (!p.tiers.some((t) => t.kg === was.kg)) changes.push({ field: `tier ${was.kg} kg`, from: was.kg, to: null });
      const sorted = [...p.tiers].sort((a, b) => a.kg - b.kg);
      for (let i = 1; i < sorted.length; i++)
        if ((sorted[i].min != null && sorted[i - 1].min != null && sorted[i].min! < sorted[i - 1].min!) || (sorted[i].max != null && sorted[i - 1].max != null && sorted[i].max! < sorted[i - 1].max!))
          errors.push(`tier ${sorted[i].kg} kg costs less than ${sorted[i - 1].kg} kg`);
      next.tiers = p.tiers.map((t) => ({ ...row.tiers?.find((x) => x.kg === t.kg), kg: t.kg, min: t.min ?? null, max: t.max ?? null }));
    }
  }
  if (p.packages) {
    for (const [i, pk] of p.packages.entries()) {
      const was = row.packages?.[i];
      if (!Array.isArray(pk.bags) || pk.bags.some((k) => typeof k !== "number" || k > 32 || k <= 0)) errors.push(`package ${i + 1}: bad weights`);
      grounded(`package ${pk.bags?.join("+")} low`, was?.min, pk.min);
      grounded(`package ${pk.bags?.join("+")} high`, was?.max, pk.max);
    }
    next.packages = p.packages.map((pk, i) => ({ ...row.packages?.[i], bags: pk.bags, min: pk.min ?? null, max: pk.max ?? null }));
  }
  if (p.trolley && row.trolley) {
    grounded("trolley low", row.trolley.min, p.trolley.min);
    grounded("trolley high", row.trolley.max, p.trolley.max);
    next.trolley = { ...row.trolley, min: p.trolley.min ?? null, max: p.trolley.max ?? null };
  }
  if (p.maxPiecesPerPax != null && p.maxPiecesPerPax !== row.maxPiecesPerPax) {
    if (!Number.isInteger(p.maxPiecesPerPax) || p.maxPiecesPerPax < 1 || p.maxPiecesPerPax > 10) errors.push("bags per traveller out of range");
    grounded("bags per traveller", row.maxPiecesPerPax, p.maxPiecesPerPax);
    next.maxPiecesPerPax = p.maxPiecesPerPax;
  }
  if (changes.length) {
    next.checkedAt = today;
    next.status = "auto";
  }
  return { ok: !errors.length, errors, changes, row: next };
}
