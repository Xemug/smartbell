import { render } from '@testing-library/react';
import { cloneElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

import { TrendChart } from './TrendChart';

// jsdom measures nothing, so the real container would draw nothing.
vi.mock('recharts', async (original) => ({
  ...(await original<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 600, height: 200 }),
}));

const point = (day: number, value: number | null, expected: number | null = null) => ({
  label: `${day} dic`,
  start: `2026-12-0${day}`,
  end: `2026-12-0${day}`,
  value,
  expected,
});

it('draws one line, with no dot where nothing was measured', () => {
  const points = [point(1, 400), point(2, null), point(3, 420)];
  const { container } = render(<TrendChart points={points} unit="DAYS" names={{ value: 'X' }} />);
  expect(container.querySelectorAll('.recharts-area-curve')).toHaveLength(1);
  expect(container.querySelectorAll('circle.recharts-area-dot')).toHaveLength(2);
});

it('draws what was done and what was expected', () => {
  const points = [point(1, 2, 4), point(2, 0, 1)];
  const names = { value: 'Servicios', expected: 'Celos' };
  const { container } = render(<TrendChart points={points} unit="COUNT" names={names} />);
  expect(container.querySelectorAll('.recharts-area-curve')).toHaveLength(2);
  expect(container.querySelectorAll('circle.recharts-area-dot')).toHaveLength(4);
});
