// Deterministic Markdown narration layer for civ7-mcp (inspired by lmwilki/civ6-mcp narrate.py).
// Reuses src/spatial/where.ts (screen-relative hex directions) and src/spatial/geography.ts (macro map summaries).
import { describePlace } from '../spatial/where';
import {
  mapPosition,
  homeLandmass,
  frontierByBearing,
  explorationTargets,
  overviewMap,
  OVERVIEW_LEGEND,
  resourceSummary,
  expansionCandidates,
  militarySituation,
} from '../spatial/geography';

const YIELD_SHORT: Record<string, string> = {
  YIELD_FOOD: 'Food',
  YIELD_PRODUCTION: 'Prod',
  YIELD_GOLD: 'Gold',
  YIELD_SCIENCE: 'Sci',
  YIELD_CULTURE: 'Cul',
  YIELD_HAPPINESS: 'Hap',
  YIELD_DIPLOMACY: 'Inf',
};

export function fenceJson(value: unknown): string {
  return `\`\`\`json\n${JSON.stringify(value, null, 2).replace(/`/g, '\\u0060')}\n\`\`\``;
}

const fmtNum = (v: unknown): string => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '?';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

const fmtYields = (y: Record<string, number | null> | null | undefined): string => {
  if (!y) return 'unknown';
  const parts = Object.entries(y)
    .filter(([, v]) => typeof v === 'number' && v !== 0)
    .map(([k, v]) => `${YIELD_SHORT[k] ?? k} ${v! >= 0 ? '+' : ''}${fmtNum(v)}`);
  return parts.length ? parts.join(', ') : 'none';
};

const loc = (x: number | null | undefined, y: number | null | undefined, landmarkSnap?: any): string => {
  if (typeof x !== 'number' || typeof y !== 'number') return 'unknown';
  if (landmarkSnap && landmarkSnap.cities?.length) {
    return `(${x},${y}) [${describePlace(x, y, landmarkSnap, { terrain: false })}]`;
  }
  return `(${x},${y})`;
};

export function narrateOverview(d: any): string {
  const m = d.meta ?? {};
  const e = d.empire ?? {};
  const lines: string[] = [];
  lines.push(`# Turn ${fmtNum(m.turn)} Overview — ${m.leaderName || m.leader || '?'} / ${m.civName || m.civilization || '?'}`);
  lines.push(`${m.ageName || m.age || '?'} (${m.date || '?'}) | ${m.difficultyName || m.difficulty || '?'} | ${m.speedName || m.speed || '?'} | Map: ${m.mapName || m.mapSize || '?'} (${m.grid ? `${m.grid.width}x${m.grid.height}` : '?'})`);
  lines.push('');

  // Proactive alerts (Sensorium Effect mitigation)
  const alerts: string[] = [];
  for (const b of d.blockers ?? []) {
    alerts.push(`BLOCKER [${b.type}]: ${b.message} -> use ${b.hint}`);
  }
  if (!d.research?.tech) alerts.push('No active technology selected -> call set_research(category="tech")');
  if (!d.research?.civic) alerts.push('No active civic selected -> call set_research(category="civic")');
  for (const c of d.idleCities ?? []) {
    alerts.push(`Idle city queue: ${c.name} (#${c.id}) -> call set_city_production`);
  }
  if (e.unassignedResources > 0) {
    alerts.push(`${e.unassignedResources} unassigned resource(s) -> call get_resources_and_trade / manage_resources`);
  }
  if (e.availableAttributes > 0) {
    alerts.push(`${e.availableAttributes} unspent attribute point(s) -> call get_pending_choices(kind="attribute")`);
  }
  if (e.settlementCap !== null && e.settlements > e.settlementCap) {
    alerts.push(`Over settlement cap (${e.settlements}/${e.settlementCap})`);
  }
  if (typeof e.netYields?.YIELD_GOLD === 'number' && e.netYields.YIELD_GOLD < 0) {
    const turns = e.gold !== null ? Math.floor(e.gold / Math.abs(e.netYields.YIELD_GOLD)) : '?';
    alerts.push(`Gold deficit ${fmtNum(e.netYields.YIELD_GOLD)}/turn (treasury ${fmtNum(e.gold)}, ~${turns} turns until 0)`);
  }
  for (const t of d.threats ?? []) {
    alerts.push(`${t.hostile ? 'HOSTILE THREAT' : 'Foreign unit'}: ${t.name} #${t.id} at ${loc(t.x, t.y, d.landmarkSeed)} (${t.distance} tiles from ${t.nearestCity})`);
  }
  for (const v of d.volcanoesNear ?? []) {
    alerts.push(`Active volcano nearby: ${v.name} at ${loc(v.x, v.y, d.landmarkSeed)}`);
  }
  if (d.age?.canTransition) {
    alerts.push('Age transition ready -> call get_pending_choices(kind="age_transition")');
  }
  if (alerts.length) {
    lines.push('## Alerts & Blockers');
    for (const a of alerts) lines.push(`- ${a}`);
    lines.push('');
  }

  lines.push('## Empire');
  lines.push(`- Treasury: ${fmtNum(e.gold)} Gold | Influence: ${fmtNum(e.influence)} | Settlements: ${fmtNum(e.settlements)}/${fmtNum(e.settlementCap)} (${d.counts?.cities ?? 0} cities, ${d.counts?.towns ?? 0} towns)`);
  lines.push(`- Net Yields: ${fmtYields(e.netYields)}`);
  lines.push(`- Units: ${d.counts?.totalUnits ?? 0} total (${d.counts?.readyUnits ?? 0} ready) | Map Explored: ${d.exploration?.pct ?? 0}% (${d.exploration?.revealed ?? 0}/${d.exploration?.total ?? 0})`);
  lines.push(`- Age Progress: ${fmtNum(d.age?.points)}/${fmtNum(d.age?.max)} | Government: ${d.research?.government || '?'}`);
  if (d.goldenAge?.active) lines.push(`- Celebration/Golden Age active (${fmtNum(d.goldenAge.turnsLeft)} turns left)`);
  else if (d.goldenAge?.nextThreshold !== null) lines.push(`- Next Celebration threshold: ${fmtNum(d.goldenAge.nextThreshold)} Happiness`);
  lines.push('');

  lines.push('## Research');
  const fmtNode = (x: any) => (x ? `${x.name} [${x.node}] (${fmtNum(x.progress)}/${fmtNum(x.cost)}, ${fmtNum(x.turnsLeft)}t)` : 'NONE');
  lines.push(`- Tech: ${fmtNode(d.research?.tech)}`);
  lines.push(`- Civic: ${fmtNode(d.research?.civic)}`);
  lines.push('');

  if (d.legacyPaths?.length) {
    lines.push('## Legacy Paths');
    for (const lp of d.legacyPaths) {
      const rivals = Object.entries(lp.rivals ?? {}).map(([k, v]) => `${k} ${fmtNum(v)}`).join(', ');
      lines.push(`- ${lp.name}: ${fmtNum(lp.score)}/${fmtNum(lp.max)} (milestones: ${(lp.milestones ?? []).join('/')})${rivals ? ` | Rivals: ${rivals}` : ''}`);
    }
    lines.push('');
  }

  if (d.players?.length) {
    lines.push('## Met Civilizations');
    for (const p of d.players) {
      lines.push(`- [${p.id}] ${p.leaderName || p.name}: ${p.relationship || '?'} (${fmtNum(p.relationshipLevel)})${p.atWar ? ' **AT WAR**' : ''}`);
    }
  } else {
    lines.push('## Met Civilizations\n- None yet.');
  }
  return lines.join('\n');
}

export function narrateUnits(d: any, landmarkSnap?: any): string {
  const own = d.own ?? [];
  const foreign = d.foreign ?? [];
  const ready = own.filter((u: any) => u.ready);
  const done = own.filter((u: any) => !u.ready);
  const fmtOwn = (u: any) => {
    const flags = [
      u.canFoundCity ? 'canFoundCity' : '',
      u.canPromote ? 'canPromote' : '',
      u.canUpgrade ? 'canUpgrade' : '',
      u.canMakeTradeRoute ? 'merchant' : '',
      u.isCommander ? 'commander' : '',
      u.isEmbarked ? 'embarked' : '',
      u.activity ? `act:${u.activity}` : '',
    ].filter(Boolean).join(', ');
    const combat = u.ranged ? `CS ${u.combat ?? 0}/RS ${u.ranged} (rng ${u.range ?? '?'})` : u.combat ? `CS ${u.combat}` : 'civilian';
    return `- #${u.id} ${u.name} [${u.type}] @ ${loc(u.x, u.y, landmarkSnap)} | HP ${u.hp}/${u.maxHp} | Moves ${fmtNum(u.moves)}/${fmtNum(u.maxMoves)} | ${combat}${flags ? ` | ${flags}` : ''}`;
  };
  const lines: string[] = [];
  lines.push(`# Units (${own.length} own, ${foreign.length} visible foreign)`);
  lines.push(`\n## Ready (${ready.length})`);
  lines.push(...(ready.length ? ready.map(fmtOwn) : ['- None']));
  lines.push(`\n## Standing / Done (${done.length})`);
  lines.push(...(done.length ? done.map(fmtOwn) : ['- None']));
  lines.push(`\n## Visible Foreign Units (${foreign.length})`);
  if (!foreign.length) {
    lines.push('- None');
  } else {
    for (const u of foreign.slice(0, 30)) {
      lines.push(`- #${u.id} ${u.name} [${u.type}] (${u.ownerKind} ${u.owner}) @ ${loc(u.x, u.y, landmarkSnap)} | HP ${u.hp}/${u.maxHp} | CS ${u.combat ?? 0}${u.ranged ? `/RS ${u.ranged}` : ''} | ${fmtNum(u.distanceToNearestCity)} tiles from ${u.nearestCity ?? '?'}`);
    }
    if (foreign.length > 30) lines.push(`- ... and ${foreign.length - 30} more`);
  }
  return lines.join('\n');
}

export function narrateCities(d: any): string {
  const cities = d.cities ?? [];
  const lines = [`# Settlements (${cities.length}) | Treasury: ${fmtNum(d.gold)} Gold`];
  if (!cities.length) return lines.concat('\nNo settlements yet.').join('\n');
  for (const c of cities) {
    const kind = c.isCapital ? 'Capital' : c.isTown ? 'Town' : 'City';
    const def = c.defense ? ` | Def ${fmtNum(c.defense.hp)}/${fmtNum(c.defense.maxHp)}${c.defense.besieged ? ' BESIEGED' : ''}` : '';
    const unrest = c.unrest?.hasUnrest ? ` | UNREST (${c.unrest.turns}t)` : '';
    lines.push(`\n## ${c.name} (#${c.id}, ${kind}, Pop ${c.population}) @ (${c.x},${c.y})${def}${unrest}`);
    lines.push(`- Yields: ${fmtYields(c.netYields)}`);
    if (c.growth) lines.push(`- Growth: ${fmtNum(c.growth.food)}/${fmtNum(c.growth.threshold)} (${fmtNum(c.growth.turnsUntilGrowth)}t)`);
    if (c.queue?.length) {
      lines.push(`- Queue: ${c.queue.map((q: any, i: number) => `[${i}] ${q.name} (${fmtNum(q.turnsLeft)}t, ${fmtNum(q.percent)}%)`).join(' -> ')}`);
    } else {
      lines.push(`- Queue: ${c.isTown ? 'Town (gold/focus)' : '**EMPTY**'}`);
    }
    if (c.isTown && c.townUpgradeCost !== null) lines.push(`- Upgrade to City cost: ${fmtNum(c.townUpgradeCost)} Gold`);
    lines.push(`- Resource Slots: ${c.resourceSlots?.assigned?.length ?? 0}/${fmtNum(c.resourceSlots?.cap)} (${(c.resourceSlots?.assigned ?? []).map((r: any) => r.name).join(', ') || 'empty'})`);
    if (c.buildings?.length) {
      lines.push(`- Buildings: ${c.buildings.map((b: any) => `${b.name}${b.complete ? '' : '(building)'}${b.damaged ? '(damaged)' : ''}`).join(', ')}`);
    }
  }
  return lines.join('\n');
}

export function narrateCityProduction(d: any, landmarkSnap?: any): string {
  const lines = [`# Production & Purchase — ${d.city?.name} (#${d.city?.id}) | Gold: ${fmtNum(d.gold)}`];
  if (d.city?.isTown && d.townUpgradeCost !== null) lines.push(`Town -> City upgrade cost: ${fmtNum(d.townUpgradeCost)} Gold`);
  lines.push(`\n## Buildable (${d.buildable?.length ?? 0})`);
  for (const b of d.buildable ?? []) {
    lines.push(`- [${b.kind}] ${b.name} (${b.item}) — ${fmtNum(b.cost)} Prod, ${fmtNum(b.turns)}t`);
  }
  lines.push(`\n## Purchasable (${d.purchasable?.length ?? 0})`);
  for (const p of d.purchasable ?? []) {
    lines.push(`- [${p.kind}] ${p.name} (${p.item}) — ${fmtNum(p.goldCost)} Gold${p.affordable ? '' : ' (cannot afford)'}`);
  }
  if (d.placements?.length) {
    lines.push('\n## Top Building Placements');
    for (const pl of d.placements.slice(0, 15)) {
      const tops = pl.best.map((b: any) => `${loc(b.x, b.y, landmarkSnap)} +${fmtNum(b.total)} (${fmtYields(b.yields)})`).join(' | ');
      lines.push(`- ${pl.name} (${pl.item}): ${tops}`);
    }
  }
  return lines.join('\n');
}

export function narrateCityGrowth(d: any, landmarkSnap?: any): string {
  const lines = ['# City Growth Options'];
  for (const c of d.cities ?? []) {
    lines.push(`\n## ${c.city.name} (#${c.city.id})`);
    lines.push(`Expandable rural plots (${c.expandPlots.length}):`);
    for (const p of c.expandPlots) {
      lines.push(`- ${loc(p.x, p.y, landmarkSnap)}: ${[p.terrain, p.feature, p.resource].filter(Boolean).join(' / ')} | ${fmtYields(p.yields)}`);
    }
    if (c.specialistPlots.length) {
      lines.push(`Specialist slots (${c.specialistPlots.length}):`);
      for (const s of c.specialistPlots) {
        lines.push(`- ${loc(s.x, s.y, landmarkSnap)}${s.canAssign ? ' (ready)' : ''}`);
      }
    }
  }
  return lines.join('\n');
}

export function narrateMapArea(d: any, landmarkSnap?: any): string {
  const plots = d.plots ?? [];
  const lines = [`# Map Area around (${d.center?.x},${d.center?.y}) radius ${d.radius} — ${plots.length} revealed plot(s)`];
  for (const p of plots) {
    const extras = [
      p.isNaturalWonder ? 'WONDER' : '',
      p.isVolcano ? 'VOLCANO' : '',
      p.city ? `CITY:${p.city.name || p.city.ownerKind}(pop ${fmtNum(p.city.population)})` : '',
      p.constructibles?.length ? `built:[${p.constructibles.join(',')}]` : '',
      p.units?.length ? `units:[${p.units.map((u: any) => `#${u.id} ${u.name}(${u.ownerKind})`).join(',')}]` : '',
    ].filter(Boolean).join(' | ');
    lines.push(`- [${p.seen}] ${loc(p.x, p.y, landmarkSnap)} d=${p.distance}: ${[p.terrain, p.feature, p.resource].filter(Boolean).join('/')} | owner:${p.ownerKind}(${p.owner}) | ${fmtYields(p.yields)}${extras ? ` | ${extras}` : ''}`);
  }
  return lines.join('\n');
}

export function narrateStrategicMap(s: any): string {
  const lines: string[] = [];
  lines.push(`# Strategic Map (Turn ${fmtNum(s.meta?.turn)})`);
  lines.push(mapPosition(s));
  const land = homeLandmass(s);
  if (land.size) lines.push(`Home landmass revealed: ${land.size} tiles | ${land.closed ? 'fully explored' : `${land.frontier} frontier tile(s): ${land.edges.join(', ')}`}`);
  const pic = overviewMap(s);
  if (pic.length) {
    lines.push(`\nOverview Map (${OVERVIEW_LEGEND}):`);
    lines.push('```', ...pic, '```');
  }
  const front = frontierByBearing(s);
  if (front.length) {
    lines.push('\n## Unexplored Frontiers');
    for (const f of front.slice(0, 8)) {
      lines.push(`- ${f.bearing}: land ${f.land} / water ${f.water} (nearest: ${f.nearest})`);
    }
  }
  const targets = explorationTargets(s);
  if (targets.length) {
    lines.push('\n## Exploration Targets');
    for (const t of targets.slice(0, 10)) {
      lines.push(`- ${t.what} at ${t.where}${t.unit ? ` (nearest: ${t.unit}, ${t.distance} tiles)` : ''}`);
    }
  }
  const res = resourceSummary(s);
  lines.push(`\n## Resources\n- Owned: ${res.owned.join(', ') || 'none'}`);
  if (res.missing.length) {
    lines.push(`- Visible unowned: ${res.missing.slice(0, 12).map((x: any) => `${x.name} x${x.count} (${x.distance}t${x.site ? ', near settle site' : ''})`).join('; ')}`);
  }
  const cands = expansionCandidates(s);
  if (cands.length) {
    lines.push('\n## Expansion Candidates');
    for (const c of cands.slice(0, 8)) {
      lines.push(`- (${c.x},${c.y}) ${c.where} | ${c.distanceToCity ?? '?'}t from city | ${c.coastal ? 'coastal' : 'inland'} | new res: ${c.newResources.join(', ') || 'none'}${c.wonders.length ? ` | wonders: ${c.wonders.join(', ')}` : ''}${c.volcanoes.length ? ` | VOLCANO: ${c.volcanoes.join(', ')}` : ''}${c.rivals.length ? ` | rivals: ${c.rivals.join(', ')}` : ''}`);
    }
  }
  const mil = militarySituation(s);
  lines.push(`\n## Military Posture\n- Own combat units: ${mil.own.units} (base strength ${mil.own.strength})`);
  for (const c of mil.cities) lines.push(`- ${c}`);
  for (const n of mil.neighbours) lines.push(`- ${n}`);
  return lines.join('\n');
}

export function narrateResearch(d: any): string {
  const fmtTree = (title: string, t: any) => {
    const cur = t.current ? `${t.current.name} [${t.current.node}] (${fmtNum(t.current.progress)}/${fmtNum(t.current.cost)}, ${fmtNum(t.current.turnsLeft)}t)` : 'NONE';
    const out = [`## ${title} (completed: ${t.completedCount ?? 0})`, `- Current: ${cur}`];
    if (t.target) out.push(`- Goal target: ${t.target.name} [${t.target.node}]`);
    out.push('- Available:');
    for (const a of t.available ?? []) {
      out.push(`  - ${a.name} [${a.node}] — ${fmtNum(a.turns)}t (${fmtNum(a.progress)}/${fmtNum(a.cost)})${a.unlocks?.length ? ` | unlocks: ${a.unlocks.join(', ')}` : ''}`);
    }
    return out.join('\n');
  };
  return `# Research & Civics (Gov: ${d.government || '?'})\n\n${fmtTree('Technology', d.tech)}\n\n${fmtTree('Civics', d.civic)}`;
}

export function narratePolicies(d: any): string {
  const fmtSlot = (label: string, s: any) =>
    `## ${label} (${s.active.length}/${s.slots} used)\n- Active: ${s.active.map((x: any) => `${x.name} [${x.type}]`).join(', ') || 'none'}\n- Unlocked: ${s.unlocked.map((x: any) => `${x.name} [${x.type}]${x.description ? ` (${x.description})` : ''}`).join('; ') || 'none'}`;
  return [
    `# Policies & Government — ${d.governmentName || d.government || '?'}`,
    `Can swap now: ${d.canSwapNow === null ? 'unknown' : d.canSwapNow} | Swap cost: ${fmtNum(d.swapCost)}`,
    fmtSlot('Policy Slots', d.policy),
    fmtSlot('Tradition Slots', d.tradition),
    fmtSlot('Crisis Slots', d.crisis),
  ].join('\n\n');
}

export function narrateDiplomacy(d: any): string {
  const lines = [`# Diplomacy | Influence: ${fmtNum(d.influence)} (${fmtNum(d.influencePerTurn)}/turn)`];
  lines.push('\n## Met Major Civilizations');
  if (!d.players?.length) lines.push('- None');
  for (const p of d.players ?? []) {
    lines.push(`- [${p.id}] ${p.leaderName || p.name}: ${p.relationship} (${fmtNum(p.relationshipLevel)})${p.atWar ? ' **AT WAR**' : ''}${p.allied ? ' [ALLIED]' : ''} | canWar:${p.canDeclareWar} canPeace:${p.canMakePeace}`);
  }
  if (d.events?.length) {
    lines.push('\n## Active Diplomatic Events');
    for (const e of d.events) {
      lines.push(`- [${e.id}] ${e.name} (${e.action}): P${e.from} -> P${e.to} (${fmtNum(e.progress)}/${fmtNum(e.completion)}, T${fmtNum(e.startedTurn)})`);
    }
  }
  if (d.availableActions?.length) {
    lines.push('\n## Available Diplomatic Actions');
    for (const a of d.availableActions) {
      lines.push(`- ${a.name} [${a.action}] (${a.group}): ${a.targets.map((t: any) => `P${t.targetId}=${fmtNum(t.cost)}`).join(', ')}`);
    }
  }
  if (d.independents?.length) {
    lines.push('\n## Independents & City-States');
    for (const i of d.independents) {
      const bef = (i.befriending ?? []).map((b: any) => `P${b.by} ${b.progress}/${b.completion}`).join(', ');
      lines.push(`- [${i.id}] ${i.name} (${i.kind}${i.relation ? `, ${i.relation}` : ''})${i.suzerain !== null ? ` suzerain:${i.suzerain}` : ''}${bef ? ` | befriending: ${bef}` : ''}`);
    }
  }
  return lines.join('\n');
}

export function narrateResourcesAndTrade(d: any): string {
  const lines = [`# Resources & Trade | Unassigned: ${fmtNum(d.unassigned)}`];
  lines.push('\n## Owned Resources');
  for (const r of d.owned ?? []) {
    lines.push(`- [idx=${r.resourceIndex}] ${r.name} [${r.type}] (${r.class || '?'})${r.isOffMap ? ' (off-map)' : typeof r.x === 'number' ? ` @ (${r.x},${r.y})` : ''}`);
  }
  lines.push('\n## City Slots');
  for (const c of d.cities ?? []) {
    lines.push(`- ${c.name} (#${c.id}): ${c.assigned.length}/${c.cap} (${c.assigned.map((a: any) => a.name).join(', ') || 'empty'})`);
  }
  if (d.merchants?.length || d.possibleRoutes?.length) {
    lines.push('\n## Merchants & Trade Routes');
    for (const m of d.merchants ?? []) lines.push(`- Merchant #${m.id} @ (${m.x},${m.y}) moves=${fmtNum(m.moves)}`);
    for (const r of d.possibleRoutes ?? []) lines.push(`- Route target: ${r.cityName || '?'} @ (${r.x},${r.y}) status=${r.status}`);
  }
  return lines.join('\n');
}

export function narrateNotifications(d: any): string {
  const items = d.notifications ?? [];
  if (!items.length) return '# Notifications\n- None.';
  return ['# Notifications', ...items.map((n: any) =>
    `- ${n.blocksTurn ? '[BLOCKS TURN] ' : ''}[${n.type}] ${n.title}: ${n.summary}${typeof n.x === 'number' ? ` @ (${n.x},${n.y})` : ''}`,
  )].join('\n');
}

export function narrateVictory(d: any): string {
  const lines = [`# Age & Legacy Progress — ${d.age} (${fmtNum(d.agePoints)}/${fmtNum(d.ageMax)})`];
  if (d.canTransitionToNextAge) lines.push('**Age Transition Ready!**');
  for (const lp of d.legacyPaths ?? []) {
    const rivals = Object.entries(lp.rivals ?? {}).map(([k, v]) => `${k} ${fmtNum(v)}`).join(', ');
    lines.push(`- ${lp.name}: ${fmtNum(lp.score)}/${fmtNum(lp.max)} (milestones ${(lp.milestones ?? []).join('/')})${rivals ? ` | Rivals: ${rivals}` : ''}`);
  }
  return lines.join('\n');
}

export function narratePendingChoices(d: any): string {
  const keys = Object.keys(d ?? {});
  if (!keys.length) return '# Pending Choices\n- None.';
  return `# Pending Choices\n${fenceJson(d)}`;
}

export function narrateTurnTransition(before: any, after: any): string {
  const lines: string[] = [];
  lines.push(`# Turn Advanced: T${fmtNum(before.turn)} -> T${fmtNum(after.turn)}`);
  const dGold = typeof after.gold === 'number' && typeof before.gold === 'number' ? after.gold - before.gold : null;
  const dInf = typeof after.influence === 'number' && typeof before.influence === 'number' ? after.influence - before.influence : null;
  lines.push(`- Gold: ${fmtNum(after.gold)}${dGold !== null ? ` (${dGold >= 0 ? '+' : ''}${fmtNum(dGold)})` : ''} | Influence: ${fmtNum(after.influence)}${dInf !== null ? ` (${dInf >= 0 ? '+' : ''}${fmtNum(dInf)})` : ''}`);
  lines.push(`- Yields: ${fmtYields(after.netYields)} | Explored: ${fmtNum(after.exploredPct)}% | Age: ${fmtNum(after.agePoints)}/${fmtNum(after.ageMax)}`);

  const diffs: string[] = [];
  if (before.tech && after.tech !== before.tech) diffs.push(`Tech changed: ${before.tech} -> ${after.tech ?? 'NONE'}`);
  if (before.civic && after.civic !== before.civic) diffs.push(`Civic changed: ${before.civic} -> ${after.civic ?? 'NONE'}`);

  const beforeCities = new Map<number, any>((before.cities ?? []).map((c: any) => [c.id, c]));
  for (const c of after.cities ?? []) {
    const prev = beforeCities.get(c.id);
    if (!prev) { diffs.push(`New settlement: ${c.name} (#${c.id})`); continue; }
    if (c.population > prev.population) diffs.push(`${c.name} grew: Pop ${prev.population} -> ${c.population}`);
    if (prev.producing && !c.producing) diffs.push(`${c.name} finished ${prev.producingName || prev.producing} (queue now empty)`);
    else if (prev.producing && c.producing && prev.producing !== c.producing) diffs.push(`${c.name} production: ${prev.producingName || prev.producing} -> ${c.producingName || c.producing}`);
  }
  const beforeUnits = new Map<number, any>((before.units ?? []).map((u: any) => [u.id, u]));
  const afterUnitIds = new Set<number>((after.units ?? []).map((u: any) => u.id));
  for (const u of before.units ?? []) {
    if (!afterUnitIds.has(u.id)) diffs.push(`Unit lost/disbanded: ${u.name} #${u.id}`);
  }
  for (const u of after.units ?? []) {
    const prev = beforeUnits.get(u.id);
    if (!prev) { diffs.push(`New unit: ${u.name} #${u.id} @ (${u.x},${u.y})`); continue; }
    if (u.hp < prev.hp) diffs.push(`Unit damaged: ${u.name} #${u.id} HP ${prev.hp} -> ${u.hp}`);
  }
  const beforePlayers = new Map<number, any>((before.players ?? []).map((p: any) => [p.id, p]));
  for (const p of after.players ?? []) {
    const prev = beforePlayers.get(p.id);
    if (!prev) diffs.push(`Met new civilization: ${p.name} [${p.id}]`);
    else if (!prev.atWar && p.atWar) diffs.push(`WAR STARTED with ${p.name} [${p.id}]!`);
    else if (prev.atWar && !p.atWar) diffs.push(`PEACE with ${p.name} [${p.id}]`);
  }

  lines.push('\n## What Changed');
  lines.push(...(diffs.length ? diffs.map(x => `- ${x}`) : ['- Quiet turn (no major changes).']));
  if (after.blockers?.length) {
    lines.push('\n## Current Turn Blockers');
    for (const b of after.blockers) lines.push(`- [${b.type}] ${b.message} -> ${b.hint}`);
  }
  return lines.join('\n');
}

export function narrateActionResult(label: string, res: any): string {
  if (!res || res.ok === false) {
    const reasons = Array.isArray(res?.reasons) ? res.reasons.join('; ') : res?.error || 'Action rejected';
    return `FAILED: ${label} — ${reasons}\n${fenceJson(res)}`;
  }
  return `OK: ${label}\n${fenceJson(res)}`;
}
