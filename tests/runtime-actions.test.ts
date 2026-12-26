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

test('war confirmation checks resolved actionTypeName and DECLARE_WAR op without matching bare WAR', () => {
  const g = createMutableFakeGame();
  g.PlayerOperationTypes.DECLARE_WAR = 777;
  g.Game.Diplomacy.getProjectDataForUI = () => [
    { actionTypeName: 'DIPLOMACY_ACTION_FORMAL_WAR', operationType: 10, actionType: 1 },
    { actionTypeName: 'DIPLOMACY_ACTION_SURPRISE_WAR', operationType: 11, actionType: 2 },
    { actionTypeName: 'DIPLOMACY_ACTION_HOSTILE_MOVE', operationType: 777, actionType: 3 },
    { actionTypeName: 'DIPLOMACY_ACTION_SEND_REWARD', operationType: 12, actionType: 4 },
    { actionTypeName: 'DIPLOMACY_ACTION_WARM_WELCOME', operationType: 13, actionType: 5 },
  ];

  for (const subAction of ['DIPLOMACY_ACTION_FORMAL_WAR', 'DIPLOMACY_ACTION_SURPRISE_WAR', 'DIPLOMACY_ACTION_HOSTILE_MOVE']) {
    const before = g.opsLog.length;
    const blocked = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction });
    assert.equal(blocked.ok, false, `${subAction} must require confirm=true`);
    assert.match(blocked.reasons.join(' '), /confirm=true/);
    assert.equal(g.opsLog.length, before, `${subAction} must not send operation without confirm`);
    const allowed = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction, confirm: true });
    assert.equal(allowed.ok, true, `${subAction} must succeed with confirm=true`);
  }

  // Numeric enum 777 must STILL treat string-valued war operationTypes as war
  g.Game.Diplomacy.getProjectDataForUI = () => [
    { actionTypeName: 'DIPLOMACY_ACTION_HOSTILE_MOVE', operationType: 'PLAYEROPERATION_DECLARE_WAR', actionType: 6 },
    { actionTypeName: 'DIPLOMACY_ACTION_PRESS_CLAIM', operationType: 'DECLARE_WAR', actionType: 7 },
  ];
  for (const subAction of ['DIPLOMACY_ACTION_HOSTILE_MOVE', 'DIPLOMACY_ACTION_PRESS_CLAIM']) {
    const before = g.opsLog.length;
    const blocked = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction });
    assert.equal(blocked.ok, false, `${subAction} must require confirm=true when enum is numeric 777`);
    assert.match(blocked.reasons.join(' '), /confirm=true/);
    assert.equal(g.opsLog.length, before, `${subAction} must not send operation without confirm`);
    const allowed = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction, confirm: true });
    assert.equal(allowed.ok, true, `${subAction} must succeed with confirm=true`);
  }

  // Case where PlayerOperationTypes.DECLARE_WAR is absent and project uses fallback string op
  delete g.PlayerOperationTypes.DECLARE_WAR;
  g.Game.Diplomacy.getProjectDataForUI = () => [
    { actionTypeName: 'DIPLOMACY_ACTION_HOSTILE_MOVE', operationType: 'DECLARE_WAR', actionType: 3 },
    { actionTypeName: 'DIPLOMACY_ACTION_SEND_REWARD', operationType: 12, actionType: 4 },
    { actionTypeName: 'DIPLOMACY_ACTION_WARM_WELCOME', operationType: 13, actionType: 5 },
  ];
  const fallbackBlocked = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction: 'DIPLOMACY_ACTION_HOSTILE_MOVE' });
  assert.equal(fallbackBlocked.ok, false);
  assert.match(fallbackBlocked.reasons.join(' '), /confirm=true/);

  // Bare "WAR" inside unrelated words must NOT trigger war confirmation
  const rewardOk = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction: 'DIPLOMACY_ACTION_SEND_REWARD' });
  assert.equal(rewardOk.ok, true);
  const warmOk = run(g, 'actions-empire', 'diplomaticAction', { action: 'start_action', targetPlayerId: 1, subAction: 'DIPLOMACY_ACTION_WARM_WELCOME' });
  assert.equal(warmOk.ok, true);
});

test('save_game requires confirm=true only for named overwrite, while quicksave works without confirm', () => {
  const g = createMutableFakeGame();

  const quickOk = run(g, 'actions-empire', 'saveGame', { quick: true, overwrite: true });
  assert.equal(quickOk.ok, true);
  assert.equal(g.savedFiles.length, 1);

  const normalOk = run(g, 'actions-empire', 'saveGame', { name: 'Slot1', overwrite: false });
  assert.equal(normalOk.ok, true);
  assert.equal(g.savedFiles.length, 2);

  const overwriteBlocked = run(g, 'actions-empire', 'saveGame', { name: 'Slot1', overwrite: true });
  assert.equal(overwriteBlocked.ok, false);
  assert.equal(overwriteBlocked.action, 'save_game');
  assert.match(overwriteBlocked.reasons.join(' '), /confirm=true/);
  assert.equal(g.savedFiles.length, 2, 'Network.saveGame must not be called when overwrite lacks confirm');

  const overwriteOk = run(g, 'actions-empire', 'saveGame', { name: 'Slot1', overwrite: true, confirm: true });
  assert.equal(overwriteOk.ok, true);
  assert.equal(g.savedFiles.length, 3);
  assert.equal(g.savedFiles[2].Overwrite, true);
});

test('load_game rejects traversal, absolute, backslash, drive prefix, and control chars while passing valid paths unchanged', () => {
  const g = createMutableFakeGame();
  const badNames = [
    '/etc/passwd',
    '//server/share/save.Civ7Save',
    '../secret.Civ7Save',
    'Single/../../secret.Civ7Save',
    'Single/..',
    '..',
    'Single\\save.Civ7Save',
    'C:save.Civ7Save',
    'C:/Saves/save.Civ7Save',
    'D:\\Saves\\save.Civ7Save',
    'bad\x00.Civ7Save',
    'bad\n.Civ7Save',
    'bad.Civ7Save\r',
    '\tbad.Civ7Save',
    'bad\x1b.Civ7Save',
    'bad\x7f.Civ7Save',
  ];
  for (const fileName of badNames) {
    const res = run(g, 'actions-empire', 'loadGame', { fileName, confirm: true });
    assert.equal(res.ok, false, `must reject ${JSON.stringify(fileName)}`);
  }
  assert.equal(g.loadedFiles.length, 0, 'Network.loadGame must not be called for invalid names');

  const goodNames = [
    'MySave.Civ7Save',
    'Single/MySave.Civ7Save',
    'Single/auto/AutoSave_0001.Civ7Save',
    'My..Save.Civ7Save',
    '日本語/café.Civ7Save',
  ];
  for (const fileName of goodNames) {
    const res = run(g, 'actions-empire', 'loadGame', { fileName, confirm: true });
    assert.equal(res.ok, true, `must allow ${JSON.stringify(fileName)}`);
  }
  assert.deepEqual(g.loadedFiles.map((f: any) => f.FileName), goodNames);
});

test('prototype keys are rejected as unknown options in unitOrder and captured_city', () => {
  const g = createMutableFakeGame();
  for (const bad of ['constructor', 'toString', 'valueOf', '__proto__']) {
    assert.throws(
      () => run(g, 'actions-units', 'unitOrder', { unit: 1, action: bad }),
      /Unknown unit action/,
    );
    const cap = run(g, 'actions-empire', 'resolveChoice', { kind: 'captured_city', city: 'Roma', option: bad, confirm: true });
    assert.equal(cap.ok, false);
    assert.match(cap.reasons.join(' '), /Unknown captured_city option/);
  }
  assert.equal(g.opsLog.length, 0);
});

test('formatSavePath converts Windows separators to forward slashes accepted by load_game', async () => {
  const path = await import('node:path');
  const { formatSavePath } = await import('../src/mcp/service');
  const g = createMutableFakeGame();

  const rel = formatSavePath(
    'C:\\Users\\Player\\AppData\\Local\\Saves',
    'C:\\Users\\Player\\AppData\\Local\\Saves\\Single\\auto\\AutoSave_0001.Civ7Save',
    path.win32,
  );
  assert.equal(rel, 'Single/auto/AutoSave_0001.Civ7Save');
  const loaded = run(g, 'actions-empire', 'loadGame', { fileName: rel, confirm: true });
  assert.equal(loaded.ok, true);
  assert.equal(g.loadedFiles[0].FileName, 'Single/auto/AutoSave_0001.Civ7Save');

  // loadGame itself must still reject raw backslash paths unchanged
  const rawWin = run(g, 'actions-empire', 'loadGame', { fileName: 'Single\\auto\\AutoSave_0001.Civ7Save', confirm: true });
  assert.equal(rawWin.ok, false);
  assert.equal(g.loadedFiles.length, 1);

  assert.equal(
    formatSavePath('C:\\Saves', 'C:\\Saves\\Root.Civ7Save', path.win32),
    'Root.Civ7Save',
  );
  assert.equal(
    formatSavePath('/home/player/Saves', '/home/player/Saves/Single/Game.Civ7Save', path.posix),
    'Single/Game.Civ7Save',
  );
});

test('plain() replaces control chars with spaces, preserves backticks, caps at 2000 with ellipsis, and preserves unicode/emoji', async () => {
  const { makeHelpers } = await import('../src/runtime/globals.js');
  const h = makeHelpers({});
  assert.equal(h.plain('[B]Hello[/B] `world`\x00\x07\x1b!'), 'Hello `world` !');
  assert.equal(h.plain('A\u0007B'), 'A B');
  assert.notEqual(h.plain('A\u0007B'), h.plain('AB'));
  assert.notEqual(h.plain('A`B'), h.plain("A'B"));
  assert.equal(h.plain('line1\nline2\tline3'), 'line1 line2 line3');
  assert.equal(h.plain('café 日本語 🌍'), 'café 日本語 🌍');
  const exact = 'a'.repeat(2000);
  assert.equal(h.plain(exact), exact);
  const long = 'a'.repeat(2005);
  const capped = h.plain(long);
  assert.equal(capped.length, 2000);
  assert.ok(capped.endsWith('…'));
  const longEmoji = `${'a'.repeat(1998)}🌍end`;
  const cappedEmoji = h.plain(longEmoji);
  assert.ok(cappedEmoji.length <= 2000);
  assert.ok(cappedEmoji.endsWith('…'));
  assert.ok(!/[\uD800-\uDBFF]…$/.test(cappedEmoji), 'must not leave lone high surrogate before ellipsis');

  // Name lookups must not conflate backtick and apostrophe names
  const g = {
    Cities: {},
    GameInfo: {
      TestItems: [
        { ItemType: 'ITEM_TICK', Name: 'A`B' },
        { ItemType: 'ITEM_APOS', Name: "A'B" },
      ],
    },
  };
  const h2 = makeHelpers(g);
  const fakePlayer = {
    Cities: {
      getCities: () => [
        { id: { id: 1 }, name: 'A`B' },
        { id: { id: 2 }, name: "A'B" },
      ],
    },
  };
  assert.equal(h2.ownCity(fakePlayer, "A'B").id.id, 2);
  assert.equal(h2.ownCity(fakePlayer, 'A`B').id.id, 1);
  assert.equal((h2.resolveTableItem('TestItems', 'ItemType', "A'B") as any)?.ItemType, 'ITEM_APOS');
  assert.equal((h2.resolveTableItem('TestItems', 'ItemType', 'A`B') as any)?.ItemType, 'ITEM_TICK');
});
