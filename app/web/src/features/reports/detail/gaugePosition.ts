/**
 * Where a value sits on a gauge of four equal bands, in % from the bad end. The outer bands have no
 * end of their own: each is drawn as wide as its neighbour, and a value past it stays at the tip.
 */
export function pinPosition(edges: readonly [number, number, number], value: number): number {
  const [malo, aceptable, bueno] = edges;
  // Lower is better when the edges fall: every band is then measured downwards.
  const bands: [from: number, to: number][] = [
    [malo - (aceptable - malo), malo],
    [malo, aceptable],
    [aceptable, bueno],
    [bueno, bueno + (bueno - aceptable)],
  ];
  const index = bands.findIndex(([from, to]) => (value - to) / (to - from) <= 0);
  const band = bands[index];
  if (!band) return 100;
  const [from, to] = band;
  return 25 * (index + Math.max(0, (value - from) / (to - from)));
}
