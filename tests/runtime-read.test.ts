import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fakeGame } from './fake-game';
import { buildRuntimeCall, findForbiddenReadOnlyCalls } from '../src/runtime/inject';
import { ROOT } from '../src/util';

async function runRead(g: any, mod: 'read-state' | 'queries', fn: string, args: Record<string, unknown> = {}, isAsync = false) {
  const expr = buildRuntimeCall(mod, fn, args, isAsync);
  const raw = await vm.runInNewContext(expr, { ...g, setTimeout, clearTimeout });
  return JSON.parse(raw as string);
}

test('static policy: read-state.js and queries.js contain zero forbidden mutation API calls', () => {
  for (const file of ['globals.js', 'read-state.js', 'queries.js']) {
    const src = fs.readFileSync(path.join(ROOT, 'src/runtime', file), 'utf8');
    const hits = findForbiddenReadOnlyCalls(src);
    assert.deepEqual(hits, [], `${file} contains forbidden mutating calls: ${hits.join(', ')}`);
  }
});

test('all read-state handlers run with zero mutations and strictly respect fog of war', async () => {
  const g = fakeGame();
  const conn = await runRead(g, 'read-state', 'connectionInfo');
  assert.equal(conn.turn, 43);
  assert.equal(conn.localPlayerId, 0);

  const ov = await runRead(g, 'read-state', 'overview');
  assert.equal(ov.meta.turn, 43);
  assert.equal(ov.empire.gold, 158);
  assert.equal(ov.players.length, 1);
  assert.equal(ov.players[0].id, 1);

  const units = await runRead(g, 'read-state', 'units');
  assert.equal(units.own.length, 3);
  const foreignIds = units.foreign.map((u: any) => u.id);
  assert.ok(foreignIds.includes(3));
  assert.ok(!foreignIds.includes(4));
  assert.ok(!foreignIds.includes(5));

  const cities = await runRead(g, 'read-state', 'cities');
  assert.equal(cities.cities.length, 1);
  assert.equal(cities.cities[0].name, 'Roma');

  const prod = await runRead(g, 'read-state', 'cityProduction', { city: 65536 });
  assert.ok(prod.buildable.length > 0);
  assert.ok(prod.placements.length > 0);

  const area = await runRead(g, 'read-state', 'mapArea', { centerX: 1, centerY: 1, radius: 3 });
  assert.ok(area.plots.every((p: any) => p.x <= 3));
  assert.ok(!JSON.stringify(area).includes('BUILDING_SECRET_WONDER'));
  assert.ok(!JSON.stringify(area).includes('LOC_SECRET_CITY'));

  const strat = await runRead(g, 'read-state', 'strategicMap');
  assert.ok(strat.map.plots.every((p: any[]) => p[0] <= 3));
  assert.ok(!strat.players.some((p: any) => p.id === 2));

  const res = await runRead(g, 'read-state', 'research');
  assert.equal(res.tech.current.node, 'NODE_TECH_AQ_POTTERY');
  assert.ok(res.tech.available.some((n: any) => n.node === 'NODE_TECH_AQ_SAILING'));

  const pol = await runRead(g, 'read-state', 'policies');
  assert.equal(pol.tradition.slots, 2);

  const dip = await runRead(g, 'read-state', 'diplomacy');
  assert.equal(dip.players.length, 1);
  assert.ok(!dip.events.some((e: any) => e.action === 'DIPLOMACY_ACTION_SECRET'));

  const trade = await runRead(g, 'read-state', 'resourcesAndTrade');
  assert.equal(trade.owned.length, 2);

  const notifs = await runRead(g, 'read-state', 'notifications');
  assert.equal(notifs.notifications.length, 2);

  const vic = await runRead(g, 'read-state', 'victoryAndLegacy');
  assert.equal(vic.legacyPaths.length, 1);

  const snap = await runRead(g, 'read-state', 'turnSnapshot');
  assert.equal(snap.turn, 43);

  assert.deepEqual(g.mutations, [], `Unexpected mutations triggered: ${g.mutations.join(', ')}`);
});

test('all query handlers run with zero mutations and enforce visibility/SQL guards', async () => {
  const g = fakeGame();
  const reach = await runRead(g, 'queries', 'reachable', { unit: 1 });
  assert.equal(reach.plots.length, 2);

  const pathRes = await runRead(g, 'queries', 'path', { unit: 1, x: 2, y: 1 });
  assert.equal(pathRes.steps.length, 2);

  await assert.rejects(() => runRead(g, 'queries', 'path', { unit: 1, x: 5, y: 0 }), /not been revealed/);
  await assert.rejects(() => runRead(g, 'queries', 'combat', { unit: 1, x: 3, y: 2 }, true), /not currently visible/);

  const combat = await runRead(g, 'queries', 'combat', { unit: 1, x: 2, y: 2 }, true);
  assert.equal(combat.defender.damageTaken, 30);

  const settle = await runRead(g, 'queries', 'settle', {});
  assert.ok(settle.every((s: any) => s.x <= 3));

  const plot = await runRead(g, 'queries', 'plot', { x: 2, y: 2 });
  assert.equal(plot.visible, true);

  const adv = await runRead(g, 'queries', 'advisor');
  assert.equal(adv.tech.length, 1);

  const db = await runRead(g, 'queries', 'db', { sql: 'SELECT * FROM Units' });
  assert.equal(db.rows.length, 1);

  await assert.rejects(() => runRead(g, 'queries', 'db', { sql: 'DELETE FROM Units' }), /single SELECT/);

  assert.deepEqual(g.mutations, [], `Unexpected mutations triggered: ${g.mutations.join(', ')}`);
});

test('SENTRY/OPERATION units are not ready, canTransition requires isAgeOver, and diplomacy reads uniqueID', async () => {
  const g = fakeGame();
  g.Players.get(0).Units.getUnitIds().forEach((id: any, i: number) => {
    const u = g.Units.get(id);
    if (i === 0) u.activityType = 'SENTRY';
    if (i === 1) u.activityType = 'OPERATION';
  });
  g.Game.AgeProgressManager.canTransitionToNextAge = (pid: number) => pid === 0;
  g.Game.AgeProgressManager.isAgeOver = false;
  const rawEvents = g.Game.Diplomacy.getPlayerEvents;
  g.Game.Diplomacy.getPlayerEvents = (pid: number) => rawEvents(pid).map((e: any) => ({ ...e, uniqueID: 9001 }));

  const units = await runRead(g, 'read-state', 'units');
  assert.equal(units.own.filter((u: any) => u.ready).length, 1);

  const ov = await runRead(g, 'read-state', 'overview');
  assert.equal(ov.age.canTransition, false);

  const dip = await runRead(g, 'read-state', 'diplomacy');
  assert.equal(dip.events[0].id, 9001);
});

test('overview, strategicMap, and diplomacy clean raw game text and failure reasons', async () => {
  const g = fakeGame();
  g.Game.getTurnDate = () => '[B]2000 BC[/B]\x00\x1b';
  g.Players.get(1).name = '[B]Leader\x00 Beta[/B]\x1b `rival`';
  g.Players.get(0).Diplomacy.canDeclareWarOn = () => ({
    Success: false,
    FailureReasons: ['[icon:war]Already\x00 at war\x1b', ' [B]Truce[/B]\nactive '],
  });
  g.Players.get(11).name = '[B]Raw\x00 Tribe[/B]\x1b';
  g.Game.IndependentPowers.independentName = () => {
    throw new Error('no localized name');
  };

  const ov = await runRead(g, 'read-state', 'overview');
  assert.equal(ov.meta.date, '2000 BC');

  const strat = await runRead(g, 'read-state', 'strategicMap');
  assert.equal(strat.players[0].name, 'Leader Beta `rival`');
  assert.deepEqual(strat.players[0].canDeclareWar.reasons, ['Already at war', 'Truce active']);

  const dip = await runRead(g, 'read-state', 'diplomacy');
  const indep = dip.independents.find((i: any) => i.id === 11);
  assert.equal(indep.name, 'Raw Tribe');
});
