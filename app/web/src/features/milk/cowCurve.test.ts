import { describe, expect, it } from 'vitest';

import type { CowLog } from './api';
import { cowCurve, cowRange, dayEntries } from './cowCurve';

const log = (date: string, destination: CowLog['destination'], liters: string): CowLog => ({
  animal_id: 'cow-1',
  date,
  destination,
  liters,
});

describe('cowRange', () => {
  it('runs from her last calving for the lactation, else the last 30 days', () => {
    expect(cowRange('lactation', '2026-12-20', '2026-10-01')).toEqual({
      start: '2026-10-01',
      end: '2026-12-20',
    });
    expect(cowRange('lactation', '2026-12-20', null).start).toBe('2026-11-21');
    expect(cowRange('month', '2026-12-20', '2026-10-01').start).toBe('2026-11-21');
  });
});

describe('cowCurve', () => {
  it('averages each destination per logged day of her lactation weeks, gaps left empty', () => {
    const points = cowCurve(
      [
        log('2026-10-01', 'TANQUE', '20'),
        log('2026-10-02', 'TANQUE', '24'),
        log('2026-10-02', 'BECERRAS', '3'),
        log('2026-10-16', 'ANTIBIOTICOS', '18.04'),
      ],
      'lactation',
      '2026-10-01',
      '2026-10-20',
    );
    expect(points.map((p) => p.label)).toEqual(['Sem 1', 'Sem 2', 'Sem 3']);
    expect(points.map((p) => [p.TANQUE, p.BECERRAS, p.ANTIBIOTICOS])).toEqual([
      [22, 1.5, 0],
      [null, null, null],
      [0, 0, 18],
    ]);
  });

  it('has a point per day over the last 30 days', () => {
    const points = cowCurve(
      [log('2026-12-20', 'TANQUE', '9')],
      'month',
      '2026-11-21',
      '2026-12-20',
    );
    expect(points).toHaveLength(30);
    expect(points[0]?.label).toBe('21/11');
    expect(points[29]).toMatchObject({ label: '20/12', TANQUE: 9, BECERRAS: 0 });
  });
});

describe('dayEntries', () => {
  const day = [log('2026-12-20', 'TANQUE', '20'), log('2026-12-20', 'BECERRAS', '2')];

  it('keeps her other destinations when one is set', () => {
    expect(dayEntries('cow-1', day, 'BECERRAS', '3')).toEqual([
      { animal_id: 'cow-1', destination: 'TANQUE', liters: '20' },
      { animal_id: 'cow-1', destination: 'BECERRAS', liters: '3' },
    ]);
    expect(dayEntries('cow-1', [], 'ANTIBIOTICOS', '5')).toEqual([
      { animal_id: 'cow-1', destination: 'ANTIBIOTICOS', liters: '5' },
    ]);
  });

  it('drops the destination when cleared', () => {
    expect(dayEntries('cow-1', day, 'TANQUE', null)).toEqual([
      { animal_id: 'cow-1', destination: 'BECERRAS', liters: '2' },
    ]);
  });
});
