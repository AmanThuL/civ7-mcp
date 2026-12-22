import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createMutableFakeGame } from './fake-mutable-game';
import { buildRuntimeCall } from '../src/runtime/inject';

function run(g: any, mod: 'actions-units' | 'actions-cities' | 'actions-empire' | 'read-state', fn: string, args: Record<string, unknown> = {}) {
  const expr = buildRuntimeCall(mod, fn, args, false);
  return JSON.parse(vm.runInNewContext(expr, g) as string);
}

test('unit actions move, attack (auto ranged/melee), skip respecting HOLD quirk, and guard delete with confirm=true', () => {
  const g = createMutableFakeGame();

  const mv = run(g, 'actions-units', 'moveUnit', { unit: 1, x: 2, y: 1 });
  assert.equal(mv.ok, true);
  assert.equal(mv.after.x, 2);
  assert.equal(mv.after.y, 1);

  const badMv = run(g, 'actions-units', 'moveUnit', { unit: 1, x: 99, y: 1, allowUnexplored: true });
  assert.equal(badMv.ok, false);
  assert.match(badMv.reasons.join(' '), /Out of range/);

  const atk = run(g, 'actions-units', 'attackTarget', { unit: 2, x: 2, y: 2 });
  assert.equal(atk.ok, true);
  assert.equal(atk.attackKind, 'ranged');

  const delBlocked = run(g, 'actions-units', 'unitOrder', { unit: 1, action: 'delete' });
  assert.equal(delBlocked.ok, false);
  const delOk = run(g, 'actions-units', 'unitOrder', { unit: 1, action: 'delete', confirm: true });
  assert.equal(delOk.ok, true);

  const skip1 = run(g, 'actions-units', 'skipRemainingUnits');
  assert.equal(skip1.ok, true);
  const skip2 = run(g, 'actions-units', 'skipRemainingUnits');
  assert.equal(skip2.skippedCount, 0);
});

test('city actions queue with auto-placement, reorder/clear, purchase, upgrade town, and respect failure reasons', () => {
  const g = createMutableFakeGame();

  const b1 = run(g, 'actions-cities', 'setCityProduction', { city: 'Roma', item: 'Granary' });
  assert.equal(b1.ok, true);
  assert.deepEqual(b1.plot, { x: 2, y: 0 });

  const b2 = run(g, 'actions-cities', 'setCityProduction', { city: 100, item: 'UNIT_WARRIOR' });
  assert.equal(b2.ok, true);

  const mvUp = run(g, 'actions-cities', 'manageBuildQueue', { city: 100, action: 'move_up', index: 1 });
  assert.equal(mvUp.ok, true);

  const clr = run(g, 'actions-cities', 'manageBuildQueue', { city: 100, action: 'clear' });
  assert.equal(clr.ok, true);
  assert.equal(clr.removed, 2);

  const buy = run(g, 'actions-cities', 'purchaseItem', { city: 100, item: 'UNIT_WARRIOR' });
  assert.equal(buy.ok, true);
  assert.equal(buy.goldAfter, 120);

  const upgFail = run(g, 'actions-cities', 'upgradeTownToCity', { city: 'Ostia' });
  assert.equal(upgFail.ok, false);
  assert.match(upgFail.reasons.join(' '), /Not enough gold/);

  const tf = run(g, 'actions-cities', 'setTownFocus', { city: 'Ostia', focus: 'GROWTH' });
  assert.equal(tf.ok, true);
});

test('empire actions set research/policies, guard war declaration and load_game, resolve narrative, save, and end turn', () => {
  const g = createMutableFakeGame();

  const tech = run(g, 'actions-empire', 'setResearch', { node: 'Sailing', category: 'tech' });
  assert.equal(tech.ok, true);
  assert.equal(tech.node, 'NODE_TECH_AQ_SAILING');

  const pol = run(g, 'actions-empire', 'setPolicies', { deactivate: ['Tool Making'], activate: ['Charismatic'], government: 'Oligarchy' });
  assert.equal(pol.ok, true);
  assert.ok(g.opsLog.some((e: any) => e.op === 'CONSIDER_ASSIGN_TRADITIONS'));

  const res = run(g, 'actions-empire', 'manageResources', { action: 'assign', city: 100, resourceIndex: 1 });
  assert.equal(res.ok, true);

  const warBlocked = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction: 'DIPLOMACY_ACTION_DECLARE_WAR' });
  assert.equal(warBlocked.ok, false);
  const warOk = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction: 'DIPLOMACY_ACTION_DECLARE_WAR', confirm: true });
  assert.equal(warOk.ok, true);

  const nar = run(g, 'actions-empire', 'resolveChoice', { kind: 'narrative', option: '0' });
  assert.equal(nar.ok, true);
  assert.equal(nar.targetKey, 'REWARD_GOLD');

  const loadBlocked = run(g, 'actions-empire', 'loadGame', { fileName: 'test.Civ7Save' });
  assert.equal(loadBlocked.ok, false);

  const capKeep = run(g, 'actions-empire', 'resolveChoice', { kind: 'captured_city', city: 'Roma', option: 'keep' });
  assert.equal(capKeep.ok, true);
  assert.equal(capKeep.directive, 2);
  const capRazeBlocked = run(g, 'actions-empire', 'resolveChoice', { kind: 'captured_city', city: 'Roma', option: 'raze' });
  assert.equal(capRazeBlocked.ok, false);
  const capRazeOk = run(g, 'actions-empire', 'resolveChoice', { kind: 'captured_city', city: 'Roma', option: 'raze', confirm: true });
  assert.equal(capRazeOk.ok, true);
  assert.equal(capRazeOk.directive, 3);

  const save = run(g, 'actions-empire', 'saveGame', { name: 'My Save!' });
  assert.equal(save.ok, true);
  assert.equal(save.fileName, 'My_Save_');

  const endBlocked = run(g, 'actions-empire', 'sendEndTurn');
  assert.equal(endBlocked.ended, false);
  assert.ok(endBlocked.blockers.length > 0);

  run(g, 'actions-units', 'skipRemainingUnits');
  const endOk = run(g, 'actions-empire', 'sendEndTurn');
  assert.equal(endOk.ended, true);
  assert.equal(g.Game.turn, 11);
});
