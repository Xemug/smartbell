import { describe, expect, it } from 'vitest';

import { ranchResult } from './ranchLevel';

const at = (litersPerCow: number) =>
  ranchResult({ cows: 10, litersPerDay: litersPerCow * 10, pricePerLiter: 10 });

describe('ranchResult', () => {
  it.each([
    [15, 'regional', 18, 9000],
    [18, 'above', 23, 15000],
    [22, 'above', 23, 3000],
    [23, 'high', 30, 21000],
    [25, 'high', 30, 15000],
    [29.9, 'high', 30, 300],
  ])('compares %s L a cow with the next level up', (liters, level, target, money) => {
    const { next } = at(liters);
    expect(next).toMatchObject({ level, liters: target });
    expect(next?.monthlyMxn).toBeCloseTo(money);
  });

  it.each([30, 33, 40])('has no gap to show at %s L a cow', (liters) => {
    expect(at(liters).next).toBeNull();
  });

  it('judges the figure it shows', () => {
    // 22.96 shows as 23, so it is level with 23 and not $12 short of it.
    expect(at(22.96)).toMatchObject({ litersPerCow: 23, next: { liters: 30 } });
  });

  it.each([
    [0.3, false],
    [3, true],
    [60, true],
    [80, false],
  ])('knows whether %s L a cow is likely', (liters, likely) => {
    expect(at(liters).likely).toBe(likely);
  });
});
