/** Litres a cow a day, as the founder gave them (docs/roadmap/onboarding-hub.md, "Revised flow"). */
export const REFERENCES = [
  { level: 'regional', from: 18, to: 22 },
  { level: 'above', from: 23, to: 25 },
  { level: 'high', from: 30, to: 33 },
] as const;

export type Level = (typeof REFERENCES)[number]['level'];

/** Outside this the numbers are likelier mistyped than true: one cow's litres given as the whole
 * herd's, or the other way round. */
const LIKELY = { min: 3, max: 60 };

const DAYS_A_MONTH = 30;

export interface RanchNumbers {
  cows: number;
  litersPerDay: number;
  pricePerLiter: number;
}

export interface RanchResult {
  /** To one decimal, as it is shown, so the level and the money never disagree with it. */
  litersPerCow: number;
  likely: boolean;
  /** The next level up and what reaching it would sell a month; null for a high performer. */
  next: { level: Level; liters: number; monthlyMxn: number } | null;
}

export function ranchResult({ cows, litersPerDay, pricePerLiter }: RanchNumbers): RanchResult {
  const litersPerCow = Math.round((litersPerDay / cows) * 10) / 10;
  const next = REFERENCES.find(({ from }) => litersPerCow < from);
  return {
    litersPerCow,
    likely: litersPerCow >= LIKELY.min && litersPerCow <= LIKELY.max,
    next: next
      ? {
          level: next.level,
          liters: next.from,
          monthlyMxn: (next.from - litersPerCow) * pricePerLiter * DAYS_A_MONTH * cows,
        }
      : null,
  };
}
