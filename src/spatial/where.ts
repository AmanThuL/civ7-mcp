export const PLACE_LEGEND =
  'Location format: "<landmark> <dir><steps>", e.g. "Capital NW3·NE2" = from Capital center go 3 hexes NW then 2 hexes NE; six hex directions are E, NE, NW, W, SW, SE; landmarks are the nearest own city, known foreign city, or revealed natural wonder.';

// Turns map coordinates into screen-relative hex directions:
// Pointy-top hexes, y grows northward (up on screen), odd rows shifted half a hex east, east-west wrap.
const DIRS: [string, number, number][] = [
  ['E', 1, 0],
  ['NE', 0, 1],
  ['NW', -1, 1],
  ['W', -1, 0],
  ['SW', 0, -1],
  ['SE', 1, -1],
];

const axial = (x: number, y: number) => ({ q: x - (y - (y & 1)) / 2, r: y });

/** Shortest move from (x1,y1) to (x2,y2) as at most two neighbouring screen directions, e.g. NW3·NE2. */
export function hexSteps(x1: number, y1: number, x2: number, y2: number, width?: number) {
  const a = axial(x1, y1);
  const candidates = width ? [x2, x2 - width, x2 + width] : [x2];
  let best: { dq: number; dr: number; distance: number } | null = null;
  for (const x of candidates) {
    const b = axial(x, y2);
    const dq = b.q - a.q;
    const dr = b.r - a.r;
    const distance = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
    if (!best || distance < best.distance) best = { dq, dr, distance };
  }
  const { dq, dr, distance } = best!;
  if (distance === 0) return { distance, text: '' };
  for (let i = 0; i < DIRS.length; i++) {
    const [n1, q1, r1] = DIRS[i];
    const [n2, q2, r2] = DIRS[(i + 1) % DIRS.length];
    const det = q1 * r2 - q2 * r1;
    const m = (dq * r2 - q2 * dr) / det;
    const k = (q1 * dr - dq * r1) / det;
    if (m < 0 || k < 0 || !Number.isInteger(m) || !Number.isInteger(k)) continue;
    const parts = [[n1, m], [n2, k]].filter(([, c]) => c) as [string, number][];
    parts.sort((p, o) => o[1] - p[1]);
    return { distance, text: parts.map(([n, c]) => `${n}${c}`).join('·') };
  }
  throw new Error(`Unable to decompose hex direction (${dq}, ${dr})`);
}

type Landmark = { name: string; x: number; y: number; center: boolean };

/** Landmarks visible to the player: own cities, known foreign cities, revealed natural wonders. */
export function landmarks(s: any): Landmark[] {
  const names = s.names ?? {};
  return [
    ...(s.cities ?? []).map((c: any) => ({ name: c.name, x: c.x, y: c.y, center: true })),
    ...(s.foreign?.cities ?? [])
      .filter((c: any) => c.name)
      .map((c: any) => ({ name: c.name, x: c.x, y: c.y, center: true })),
    ...(s.map?.naturalWonders ?? []).map((w: any) => ({ name: names[w.type] ?? w.type, x: w.x, y: w.y, center: false })),
  ];
}

/** Terrain label of a revealed plot, e.g. "Grass·Forest·Horses"; "unrevealed" when absent from plots. */
export function terrainLabel(x: number, y: number, s: any) {
  const plot = (s.map?.plots ?? []).find((p: any[]) => p[0] === x && p[1] === y);
  if (!plot) return 'unrevealed';
  const names = s.names ?? {};
  return [plot[3], plot[4], plot[5]].filter(Boolean).map((t: string) => names[t] ?? t).join('·');
}

/** Describes a plot relative to the nearest landmark, optionally annotated with terrain. */
export function describePlace(
  x: number,
  y: number,
  s: any,
  opts: { terrain?: boolean; ownCitiesOnly?: boolean } = {},
) {
  const width = s.meta?.grid?.width;
  let best: { lm: Landmark; steps: ReturnType<typeof hexSteps> } | null = null;
  const anchors = opts.ownCitiesOnly
    ? (s.cities ?? []).map((c: any) => ({ name: c.name, x: c.x, y: c.y, center: true }))
    : landmarks(s);
  for (const lm of anchors) {
    const steps = hexSteps(lm.x, lm.y, x, y, width);
    if (!best || steps.distance < best.steps.distance) best = { lm, steps };
  }
  if (!best) return `(${x},${y})`;
  if (best.steps.distance === 0) return best.lm.center ? `${best.lm.name} center` : best.lm.name;
  const where = `${best.lm.name} ${best.steps.text}`;
  const notes = [
    best.steps.text.includes('·') ? `${best.steps.distance} hexes` : '',
    opts.terrain === false ? '' : terrainLabel(x, y, s),
  ].filter(Boolean);
  return notes.length ? `${where} (${notes.join('; ')})` : where;
}

/** Adds a `where` field to every object with numeric x and y inside a query result. */
export function annotatePlaces(value: any, s: any, opts: { terrain?: boolean } = {}): any {
  const terrain = opts.terrain ?? Boolean(s?.map?.plots?.length);
  if (Array.isArray(value)) return value.map(v => annotatePlaces(v, s, { terrain }));
  if (!value || typeof value !== 'object') return value;
  const out: any = {};
  for (const [k, v] of Object.entries(value)) out[k] = annotatePlaces(v, s, { terrain });
  if (typeof value.x === 'number' && typeof value.y === 'number') {
    out.where = describePlace(value.x, value.y, s, { terrain });
  }
  return out;
}
