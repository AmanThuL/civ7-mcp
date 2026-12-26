// Fog-filtered macro geography summaries derived from revealed map plots.
import { describePlace, hexSteps } from './where';
import { makeHelpers } from '../runtime/globals.js';

const cleanText: (value: unknown) => string = makeHelpers({}).plain;

const WATER = /^TERRAIN_(COAST|OCEAN)/;
// Plot tuple layout: [x, y, seen, terrain, feature, resource, owner, yields]
type Plot = [number, number, string, string, string | null, string | null, number, number[] | null];

const AXIAL: [number, number][] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const SCREEN = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];

function grid(s: any) {
  const width: number = s.meta?.grid?.width ?? 0;
  const height: number = s.meta?.grid?.height ?? 0;
  const plots = new Map<string, Plot>();
  for (const p of (s.map?.plots ?? []) as Plot[]) plots.set(`${p[0]},${p[1]}`, p);
  const name = (t: string | null | undefined) => (t ? (s.names?.[t] !== undefined ? cleanText(s.names[t]) : t) : '');
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    hexSteps(a.x, a.y, b.x, b.y, width).distance;
  const neighbours = (x: number, y: number) =>
    AXIAL.map(([dq, dr]) => {
      const ny = y + dr;
      const q = x - (y - (y & 1)) / 2 + dq;
      let nx = q + (ny - (ny & 1)) / 2;
      if (width) nx = ((nx % width) + width) % width;
      return { x: nx, y: ny };
    }).filter(n => n.y >= 0 && (!height || n.y < height));
  const isWater = (p: Plot) => WATER.test(p[3]);
  return { width, height, plots, name, dist, neighbours, isWater };
}

/** Coarse 8-way screen bearing from one plot to another, respecting east-west wrap. */
export function bearing(x1: number, y1: number, x2: number, y2: number, width?: number) {
  let dx = x2 + 0.5 * (y2 & 1) - (x1 + 0.5 * (y1 & 1));
  if (width) {
    if (dx > width / 2) dx -= width;
    if (dx < -width / 2) dx += width;
  }
  const dy = ((y2 - y1) * Math.sqrt(3)) / 2;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return SCREEN[((Math.round(angle / 45) % 8) + 8) % 8];
}

const home = (s: any) => s.cities?.find((c: any) => c.isCapital) ?? s.cities?.[0] ?? s.units?.[0] ?? null;

/** Describes where the capital (or starting unit) sits on the full map grid. */
export function mapPosition(s: any) {
  const { width, height } = grid(s);
  const h = home(s);
  if (!h || !width || !height) return 'Position unknown';
  const band = (f: number, words: string[]) => words[Math.min(4, Math.floor(f * 5))];
  const across = band((h.x + 0.5) / width, ['far west', 'west', 'center', 'east', 'far east']);
  const up = band((h.y + 0.5) / height, ['far south', 'south', 'center', 'north', 'far north']);
  const label = s.cities?.length ? 'Capital' : 'Starting unit';
  return `${label} sits ${across} / ${up} (col ${h.x + 1}/${width}, row ${h.y + 1}/${height} from bottom; map wraps east-west)`;
}

/** Size and unexplored frontier count of the revealed landmass connected to the capital. */
export function homeLandmass(s: any) {
  const g = grid(s);
  const h = home(s);
  const start = h && g.plots.get(`${h.x},${h.y}`);
  if (!start || g.isWater(start)) return { size: 0, frontier: 0, closed: false, edges: [] as string[] };
  const seen = new Set([`${h.x},${h.y}`]);
  const queue = [{ x: h.x, y: h.y }];
  let frontier = 0;
  const edges = new Map<string, number>();
  while (queue.length) {
    const cur = queue.pop()!;
    let touchesHidden = false;
    for (const n of g.neighbours(cur.x, cur.y)) {
      const p = g.plots.get(`${n.x},${n.y}`);
      if (!p) {
        touchesHidden = true;
        continue;
      }
      const key = `${n.x},${n.y}`;
      if (!g.isWater(p) && !seen.has(key)) {
        seen.add(key);
        queue.push(n);
      }
    }
    if (touchesHidden) {
      frontier++;
      const b = bearing(h.x, h.y, cur.x, cur.y, g.width);
      edges.set(b, (edges.get(b) ?? 0) + 1);
    }
  }
  return {
    size: seen.size,
    frontier,
    closed: frontier === 0,
    edges: [...edges].sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b} ${n}`),
  };
}

/** Revealed plots bordering unexplored tiles, grouped by bearing from the capital. */
export function frontierByBearing(s: any) {
  const g = grid(s);
  const h = home(s);
  if (!h) return [];
  const groups = new Map<string, { bearing: string; land: number; water: number; best: Plot | null; distance: number }>();
  for (const p of g.plots.values()) {
    if (!g.neighbours(p[0], p[1]).some(n => !g.plots.has(`${n.x},${n.y}`))) continue;
    const b = bearing(h.x, h.y, p[0], p[1], g.width);
    const grp = groups.get(b) ?? { bearing: b, land: 0, water: 0, best: null, distance: Infinity };
    if (g.isWater(p)) grp.water++;
    else grp.land++;
    const d = g.dist(h, { x: p[0], y: p[1] });
    const better =
      !grp.best ||
      (g.isWater(grp.best) && !g.isWater(p)) ||
      (g.isWater(grp.best) === g.isWater(p) && d < grp.distance);
    if (better) {
      grp.best = p;
      grp.distance = d;
    }
    groups.set(b, grp);
  }
  return [...groups.values()]
    .sort((a, b) => b.land + b.water - (a.land + a.water))
    .map(x => ({
      bearing: x.bearing,
      land: x.land,
      water: x.water,
      distance: x.distance,
      nearest: x.best ? describePlace(x.best[0], x.best[1], s) : '',
    }));
}

/** Coarse ASCII overview map (top row = north). */
export function overviewMap(s: any, block = 4) {
  const g = grid(s);
  if (!g.width || !g.height) return [];
  const marks = new Map<string, string>();
  const mark = (x: number, y: number, ch: string, rank: number) => {
    const key = `${Math.floor(x / block)},${Math.floor(y / block)}`;
    const old = marks.get(key);
    if (!old || rank < Number(old.slice(1))) marks.set(key, `${ch}${rank}`);
  };
  const h = home(s);
  if (h && s.cities?.length) mark(h.x, h.y, '★', 0);
  for (const c of s.cities ?? []) mark(c.x, c.y, 'C', 1);
  for (const c of s.foreign?.cities ?? []) mark(c.x, c.y, 'X', 2);
  for (const i of s.independents ?? []) if (typeof i.x === 'number') mark(i.x, i.y, 'i', 3);
  for (const d of s.map?.discoveries ?? []) mark(d.x, d.y, '!', 4);
  for (const w of s.map?.naturalWonders ?? []) mark(w.x, w.y, 'W', 5);
  const rows: string[] = [];
  for (let by = Math.ceil(g.height / block) - 1; by >= 0; by--) {
    let row = '';
    for (let bx = 0; bx < Math.ceil(g.width / block); bx++) {
      const special = marks.get(`${bx},${by}`);
      if (special) {
        row += special[0];
        continue;
      }
      let seen = 0;
      let total = 0;
      let water = 0;
      let mine = 0;
      let foreign = 0;
      for (let y = by * block; y < Math.min(g.height, (by + 1) * block); y++) {
        for (let x = bx * block; x < Math.min(g.width, (bx + 1) * block); x++) {
          total++;
          const p = g.plots.get(`${x},${y}`);
          if (!p) continue;
          seen++;
          if (g.isWater(p)) water++;
          if (p[6] === s.meta?.localPlayerId || (p[6] === 0 && s.meta?.localPlayerId === undefined)) mine++;
          else if (p[6] !== -1) foreign++;
        }
      }
      row += seen * 2 < total ? '?' : mine ? '#' : foreign ? 'f' : water * 2 >= seen ? '~' : '.';
    }
    rows.push(row);
  }
  return rows;
}

export const OVERVIEW_LEGEND =
  '★ Capital  C Own city  X Foreign city  i Independent  ! Discovery  W Natural wonder  # Own border  f Foreign border  . Land  ~ Water  ? Mostly unexplored';

/** Revealed discoveries and unclaimed natural wonders, paired with nearest own unit. */
export function explorationTargets(s: any) {
  const g = grid(s);
  const me = s.meta?.localPlayerId ?? 0;
  const targets = [
    ...(s.map?.discoveries ?? []).map((d: any) => ({ what: g.name(d.type), x: d.x, y: d.y })),
    ...(s.map?.naturalWonders ?? [])
      .filter((w: any) => g.plots.get(`${w.x},${w.y}`)?.[6] !== me)
      .map((w: any) => ({ what: `Natural wonder ${g.name(w.type)}`, x: w.x, y: w.y })),
  ];
  return targets
    .map(t => {
      const nearest = (s.units ?? []).map((u: any) => ({ u, d: g.dist(u, t) })).sort((a: any, b: any) => a.d - b.d)[0];
      return {
        ...t,
        where: describePlace(t.x, t.y, s),
        unit: nearest ? `${g.name(nearest.u.type)} #${nearest.u.id}` : null,
        distance: nearest ? nearest.d : null,
      };
    })
    .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99));
}

/** Summarizes what each settle candidate adds, plus nearby wonders, volcanoes, and rivals. */
export function expansionCandidates(s: any, radius = 3) {
  const g = grid(s);
  const owned = new Set((s.resources?.owned ?? []).map((r: any) => r.type));
  const me = s.meta?.localPlayerId ?? 0;
  return (s.settle ?? []).map((site: any) => {
    const near = [...g.plots.values()]
      .map(p => ({ p, d: g.dist(site, { x: p[0], y: p[1] }) }))
      .filter(x => x.d <= radius);
    const newRes = near
      .filter(({ p }) => p[5] && !owned.has(p[5]) && (p[6] === -1 || p[6] === me))
      .sort((a, b) => a.d - b.d)
      .map(({ p }) => g.name(p[5]));
    const area = 1 + 3 * radius * (radius + 1);
    const independentIds = new Set((s.independents ?? []).map((i: any) => i.id));
    const rivals = [
      ...(s.foreign?.cities ?? [])
        .filter((c: any) => !independentIds.has(c.owner))
        .map((c: any) => ({ label: `${c.name ? cleanText(c.name) : 'Foreign city'} (P${c.owner})`, x: c.x, y: c.y })),
      ...(s.independents ?? [])
        .filter((i: any) => typeof i.x === 'number')
        .map((i: any) => ({
          label: `${cleanText(i.name)} (${i.kind === 'city-state' ? 'city-state' : 'independent'}${i.relation === 'HOSTILE' ? ', hostile' : ''})`,
          x: i.x,
          y: i.y,
        })),
    ]
      .map(r => ({ ...r, d: g.dist(site, r) }))
      .filter(r => r.d <= 5)
      .sort((a, b) => a.d - b.d)
      .map(r => `${r.label} ${r.d}t`);
    return {
      x: site.x,
      y: site.y,
      where: describePlace(site.x, site.y, s),
      factors: site.factors ?? [],
      distanceToCity: (s.cities ?? []).length ? Math.min(...s.cities.map((c: any) => g.dist(c, site))) : null,
      newResources: [...new Set(newRes)],
      wonders: (s.map?.naturalWonders ?? []).filter((w: any) => g.dist(site, w) <= radius).map((w: any) => g.name(w.type)),
      volcanoes: (s.map?.volcanoes ?? []).filter((v: any) => v.active && g.dist(site, v) <= 2).map((v: any) => cleanText(v.name)),
      rivals,
      unexplored: area - near.length,
      coastal: g.neighbours(site.x, site.y).some(n => {
        const p = g.plots.get(`${n.x},${n.y}`);
        return !!p && g.isWater(p);
      }),
    };
  });
}

/** Owned resource types and visible unowned types missing from the empire. */
export function resourceSummary(s: any) {
  const g = grid(s);
  const ownedTypes = [...new Set<string>((s.resources?.owned ?? []).map((r: any) => r.type))];
  const sites = s.settle ?? [];
  const missing = new Map<string, { name: string; type: string; count: number; distance: number; site: boolean; class: string | null }>();
  for (const p of g.plots.values()) {
    const type = p[5];
    if (!type || p[6] !== -1 || ownedTypes.includes(type)) continue;
    const d = (s.cities ?? []).length ? Math.min(...s.cities.map((c: any) => g.dist(c, { x: p[0], y: p[1] }))) : 99;
    const m = missing.get(type) ?? { name: g.name(type), type, count: 0, distance: Infinity, site: false, class: s.resourceClasses?.[type] ?? null };
    m.count++;
    m.distance = Math.min(m.distance, d);
    m.site = m.site || sites.some((x: any) => g.dist(x, { x: p[0], y: p[1] }) <= 3);
    missing.set(type, m);
  }
  return {
    owned: ownedTypes.map(t => g.name(t)),
    missing: [...missing.values()].sort((a, b) => a.distance - b.distance),
    slots: (s.cities ?? []).map((c: any) => ({
      city: cleanText(c.name),
      used: c.resourceSlots?.assigned?.length ?? null,
      cap: c.resourceSlots?.cap ?? null,
    })),
  };
}

const power = (u: any) => Math.max(u.combat ?? 0, u.ranged ?? 0);
const isMilitary = (u: any) => power(u) > 0;

/** Own military totals, city threats, met neighbour stance, and nearby independents. */
export function militarySituation(s: any) {
  const g = grid(s);
  const ownArmy = (s.units ?? []).filter(isMilitary);
  const own = { units: ownArmy.length, strength: ownArmy.reduce((a: number, u: any) => a + power(u), 0) };
  const atWar = new Set((s.players ?? []).filter((p: any) => p.atWar).map((p: any) => p.id));
  const hostileIndependents = new Set(
    (s.independents ?? []).filter((i: any) => i.relation === 'HOSTILE').map((i: any) => i.id),
  );
  const hostile = (u: any) => atWar.has(u.owner) || hostileIndependents.has(u.owner);
  const foreignArmy = (s.foreign?.units ?? []).filter(isMilitary);
  const sum = (xs: any[]) => xs.reduce((a, u) => a + power(u), 0);
  const cities = (s.cities ?? []).map((c: any) => {
    const enemies = foreignArmy.filter((u: any) => hostile(u) && g.dist(c, u) <= 4);
    const others = foreignArmy.filter((u: any) => !hostile(u) && g.dist(c, u) <= 4);
    const guards = ownArmy.filter((u: any) => g.dist(c, u) <= 3);
    const d = c.defense;
    return `${cleanText(c.name)}: def ${d ? `${d.hp}/${d.maxHp}${d.besieged ? ' BESIEGED' : ''}` : '?'} | hostile within 4t: ${enemies.length} (str ${sum(enemies)})${
      others.length ? ` | other foreign within 4t: ${others.length} (str ${sum(others)})` : ''
    } | own guards within 3t: ${guards.length} (str ${sum(guards)})`;
  });
  const near = (u: any) => (s.cities ?? []).some((c: any) => g.dist(c, u) <= 8);
  const neighbours = (s.players ?? []).map((p: any) => {
    const theirCities = (s.foreign?.cities ?? []).filter((c: any) => c.owner === p.id);
    let closest: any = null;
    for (const tc of theirCities) {
      for (const c of s.cities ?? []) {
        const d = g.dist(c, tc);
        if (!closest || d < closest.d) closest = { d, tc, c };
      }
    }
    const army = foreignArmy.filter((u: any) => u.owner === p.id && near(u));
    const warKind =
      p.relationship === 'PLAYER_RELATIONSHIP_HOSTILE'
        ? 'formal war'
        : 'surprise war (war-support penalty)';
    const reasons = Array.isArray(p.canDeclareWar?.reasons)
      ? p.canDeclareWar.reasons.map((r: unknown) => cleanText(r)).filter(Boolean)
      : [];
    const stance = p.atWar
      ? 'AT WAR'
      : p.canDeclareWar?.success
        ? `can declare war (${warKind})`
        : `cannot declare war${reasons.length ? ` (${reasons.join('; ')})` : ''}`;
    const military = p.legacyScores ? Object.entries(p.legacyScores).find(([k]) => /MILITARY/.test(k)) : null;
    return `${g.name(p.leader)}: ${stance}, rel ${p.relationshipLevel ?? '?'} | ${
      closest
        ? `nearest city ${closest.tc.name ? cleanText(closest.tc.name) : '?'} is ${closest.d}t ${bearing(closest.c.x, closest.c.y, closest.tc.x, closest.tc.y, g.width)} of ${cleanText(closest.c.name)}`
        : 'no cities revealed'
    } | visible units within 8t: ${army.length} (str ${sum(army)})${military ? ` | military legacy ${military[1]}` : ''}`;
  });
  const independents = (s.independents ?? [])
    .filter((i: any) => typeof i.x === 'number')
    .map((i: any) => {
      const d = (s.cities ?? []).length ? Math.min(...s.cities.map((c: any) => g.dist(c, i))) : null;
      return { name: cleanText(i.name), kind: i.kind, relation: i.relation, distance: d };
    })
    .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99));
  return { own, cities, neighbours, independents };
}
