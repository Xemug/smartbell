import { describe, expect, it } from 'vitest';

import type { Animal } from '../animals/list/api';
import { destinationFor } from './destination';

const cow = (until: string | null) => ({ milk_withdrawal_until: until }) as Animal;

describe('destinationFor', () => {
  it('sends milk to antibiotics through the last day of withdrawal, to the tank after', () => {
    expect(destinationFor(cow('2026-12-20'), '2026-12-20')).toBe('ANTIBIOTICOS');
    expect(destinationFor(cow('2026-12-19'), '2026-12-20')).toBe('TANQUE');
    expect(destinationFor(cow(null), '2026-12-20')).toBe('TANQUE');
  });
});
