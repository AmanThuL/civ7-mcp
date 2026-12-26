import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createMutableFakeGame } from './fake-mutable-game';
import { startFakeDebugger } from './fake-debugger';
import { startFakeTuner } from './fake-tuner';
import { ROOT } from '../src/util';

const textOf = (res: any) => res.content?.find((c: any) => c.type === 'text')?.text ?? '';

function serverEnv(overrides: Record<string, string>): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith('CIV7_MCP_')) base[k] = v;
  }
  return {
    ...base,
    CIV7_MCP_TRANSPORT: 'cdp',
    CIV7_MCP_HOST: '127.0.0.1',
    CIV7_MCP_CDP_PORT: '1',
    CIV7_MCP_TUNER_PORT: '1',
    CIV7_MCP_READ_ONLY: '0',
    CIV7_MCP_ENABLE_SCREENSHOT: '0',
    CIV7_MCP_ENABLE_RAW_JS: '0',
    CIV7_MCP_DIARY_DIR: '',
    CIV7_MCP_END_TURN_POLL_MS: '50',
    CIV7_MCP_END_TURN_TIMEOUT_MS: '3000',
    ...overrides,
  };
}

test('civ7-mcp stdio E2E over CDP runs full autonomous turn loop and records diary', async () => {
  const g = createMutableFakeGame();
  const dbg = await startFakeDebugger(expr => vm.runInNewContext(expr, g));
  const diaryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'civ7-mcp-diary-'));
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: path.join(ROOT, 'node_modules/.bin/tsx'),
    args: [path.join(ROOT, 'src/mcp/index.ts')],
    env: serverEnv({
      CIV7_MCP_TRANSPORT: 'cdp',
      CIV7_MCP_CDP_PORT: String(dbg.port),
      CIV7_MCP_DIARY_DIR: diaryDir,
      CIV7_MCP_END_TURN_POLL_MS: '50',
      CIV7_MCP_END_TURN_TIMEOUT_MS: '3000',
    }),
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 43);
    const names = new Set(tools.map(t => t.name));
    assert.ok(names.has('get_game_overview'));
    assert.ok(names.has('move_unit'));
    assert.ok(names.has('end_turn'));
    assert.ok(!names.has('run_js'), 'run_js must be disabled by default');
    assert.ok(!names.has('capture_screen'), 'capture_screen must be disabled by default');

    const byName = new Map(tools.map(t => [t.name, t]));
    for (const destructive of ['unit_action', 'diplomatic_action', 'resolve_choice', 'save_game', 'attack_target', 'load_game']) {
      assert.equal(byName.get(destructive)?.annotations?.destructiveHint, true, `${destructive} must have destructiveHint=true`);
    }
    assert.ok((byName.get('save_game')?.inputSchema?.properties as any)?.confirm, 'save_game must expose optional confirm argument');

    const st = await client.callTool({ name: 'get_connection_status', arguments: {} });
    assert.equal(JSON.parse(textOf(st)).transport, 'cdp');

    const ov = await client.callTool({ name: 'get_game_overview', arguments: {} });
    assert.match(textOf(ov), /Turn 10 Overview/);

    const units = await client.callTool({ name: 'get_units', arguments: {} });
    assert.match(textOf(units), /Warrior/);

    const strat = await client.callTool({ name: 'get_strategic_map', arguments: {} });
    assert.match(textOf(strat), /Strategic Map/);

    const combat = await client.callTool({ name: 'simulate_combat', arguments: { unit: 1, x: 2, y: 2 } });
    assert.equal(JSON.parse(textOf(combat)).defender.damageTaken, 30);

    const mv = await client.callTool({ name: 'move_unit', arguments: { unit: 1, x: 2, y: 1 } });
    assert.match(textOf(mv), /^OK: move_unit/);

    const prod = await client.callTool({ name: 'set_city_production', arguments: { city: 'Roma', item: 'Granary' } });
    assert.match(textOf(prod), /^OK: set_city_production/);

    const research = await client.callTool({ name: 'set_research', arguments: { node: 'Sailing', category: 'tech' } });
    assert.match(textOf(research), /^OK: set_research/);

    const pol = await client.callTool({ name: 'set_policies', arguments: { activate: ['Charismatic'] } });
    assert.match(textOf(pol), /^OK: set_policies/);

    const skip = await client.callTool({ name: 'skip_remaining_units', arguments: {} });
    assert.match(textOf(skip), /^OK: skip_remaining_units/);

    const endTurn = await client.callTool({
      name: 'end_turn',
      arguments: { tactical: 'Moved warrior forward', hypothesis: 'Granary finishes next turn' },
    });
    assert.match(textOf(endTurn), /Turn Advanced: T10 -> T11/);
    assert.match(textOf(endTurn), /finished Granary/);

    const diary = await client.callTool({ name: 'get_diary', arguments: { last_n: 5 } });
    assert.match(textOf(diary), /Turn 11/);
    assert.match(textOf(diary), /Granary finishes next turn/);
  } finally {
    await client.close();
    await dbg.close();
    await fs.rm(diaryDir, { recursive: true, force: true });
  }
});

test('civ7-mcp CIV7_MCP_READ_ONLY=1 over FireTuner TCP exposes exactly 23 read-only tools', async () => {
  const g = createMutableFakeGame();
  const tuner = await startFakeTuner(js => vm.runInNewContext(js, g));
  const client = new Client({ name: 'readonly-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: path.join(ROOT, 'node_modules/.bin/tsx'),
    args: [path.join(ROOT, 'src/mcp/index.ts')],
    env: serverEnv({
      CIV7_MCP_TRANSPORT: 'tuner',
      CIV7_MCP_TUNER_PORT: String(tuner.port),
      CIV7_MCP_READ_ONLY: '1',
    }),
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 23);
    for (const forbidden of ['move_unit', 'attack_target', 'set_city_production', 'end_turn', 'save_game', 'load_game', 'run_js', 'capture_screen']) {
      assert.ok(!tools.some(t => t.name === forbidden), `read-only server leaked mutating tool ${forbidden}`);
    }
    const ov = await client.callTool({ name: 'get_game_overview', arguments: {} });
    assert.match(textOf(ov), /Turn 10 Overview/);

    const st = await client.callTool({ name: 'get_connection_status', arguments: {} });
    assert.equal(JSON.parse(textOf(st)).transport, 'tuner');
  } finally {
    await client.close();
    await tuner.close();
  }
});

test('CIV7_MCP_ENABLE_SCREENSHOT=1 registers capture_screen with honest annotations even in read-only mode', async () => {
  const fakeHome = await fs.mkdtemp(path.join(os.tmpdir(), 'civ7-mcp-home-'));
  const localAppData = path.join(fakeHome, 'AppData', 'Local');
  const savesRoot = process.platform === 'win32'
    ? path.join(localAppData, 'Firaxis Games', "Sid Meier's Civilization VII", 'Saves')
    : process.platform === 'darwin'
      ? path.join(fakeHome, 'Library', 'Application Support', 'Civilization VII', 'Saves')
      : path.join(
          fakeHome,
          '.local',
          'share',
          'Steam',
          'steamapps',
          'compatdata',
          '1295660',
          'pfx',
          'drive_c',
          'users',
          'steamuser',
          'AppData',
          'Local',
          'Firaxis Games',
          "Sid Meier's Civilization VII",
          'Saves',
        );
  const fakeSave = path.join(savesRoot, 'Single', 'fake.Civ7Save');
  await fs.mkdir(path.dirname(fakeSave), { recursive: true });
  await fs.writeFile(fakeSave, 'fake-save', 'utf8');

  const client = new Client({ name: 'screenshot-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: path.join(ROOT, 'node_modules/.bin/tsx'),
    args: [path.join(ROOT, 'src/mcp/index.ts')],
    env: serverEnv({
      CIV7_MCP_READ_ONLY: '1',
      CIV7_MCP_ENABLE_SCREENSHOT: '1',
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      LOCALAPPDATA: localAppData,
    }),
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 24);
    const cap = tools.find(t => t.name === 'capture_screen');
    assert.ok(cap, 'capture_screen must be registered when CIV7_MCP_ENABLE_SCREENSHOT=1');
    assert.match(cap.description ?? '', /entire screen/i);
    assert.match(cap.description ?? '', /other visible apps/i);
    assert.match(cap.description ?? '', /AI client/i);
    assert.equal(cap.annotations?.readOnlyHint, false);
    assert.equal(cap.annotations?.destructiveHint, false);
    assert.equal(cap.annotations?.openWorldHint, true);

    const saves = await client.callTool({ name: 'list_saves', arguments: {} });
    const parsed = JSON.parse(textOf(saves));
    assert.ok(typeof parsed.root === 'string');
    assert.ok(!parsed.root.startsWith(os.homedir()), 'list_saves root must replace home directory with ~');
    assert.ok(!parsed.root.startsWith(fakeHome), 'list_saves root must replace temp home directory with ~');
    assert.ok(parsed.root.startsWith('~'), 'list_saves root must start with ~');
    assert.deepEqual(parsed.saves.map((s: any) => s.path), ['Single/fake.Civ7Save']);
  } finally {
    await client.close();
    await fs.rm(fakeHome, { recursive: true, force: true });
  }
});

test('save_game exposes optional confirm argument and list_saves/diary/config safety defaults hold', async () => {
  const { loadConfig } = await import('../src/mcp/config');
  assert.equal(loadConfig({}).enableScreenshot, false);
  assert.equal(loadConfig({ CIV7_MCP_ENABLE_SCREENSHOT: '1' }).enableScreenshot, true);
  assert.equal(loadConfig({ CIV7_MCP_ENABLE_SCREENSHOT: '0' }).enableScreenshot, false);

  const diaryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'civ7-mcp-diary-safety-'));
  try {
    const { appendDiaryEntry, readDiaryEntries, formatDiaryEntries } = await import('../src/mcp/diary');
    const longText = `${'é'.repeat(2000)}${'🌍'.repeat(1200)}`; // > 4000 UTF-16 code units
    const { file } = await appendDiaryEntry(
      diaryDir,
      { turn: 5, age: 'AGE_ANTIQUITY', leader: 'Alpha', mapSeed: 99 },
      {
        tactical: 'line1\r\n\nline2\x00\x1b\x7fend\tword\x85next',
        strategic: longText,
        planning: '\x00\x1b\t',
        hypothesis: 'ok café 日本語 🌍',
      },
    );
    const entries = await readDiaryEntries(diaryDir, { leader: 'Alpha', mapSeed: 99 });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].reflections.tactical, 'line1 line2 end word next');
    assert.ok((entries[0].reflections.strategic ?? '').length <= 4000);
    assert.ok(!/[\uD800-\uDBFF]$/.test(entries[0].reflections.strategic ?? ''), 'must not split emoji surrogate pair');
    assert.equal(entries[0].reflections.planning, undefined);
    assert.equal(entries[0].reflections.hypothesis, 'ok café 日本語 🌍');

    // Simulate an old diary file containing raw newlines, control chars, and >4000 chars
    const oldEntry = {
      ...entries[0],
      turn: 6,
      reflections: {
        tactical: 'old1\n\nold2\x07\x1b!\tmore',
        strategic: 'x'.repeat(4200),
      },
    };
    await fs.appendFile(file, `${JSON.stringify(oldEntry)}\n`, 'utf8');
    const all = await readDiaryEntries(diaryDir, { leader: 'Alpha', mapSeed: 99, lastN: 5 });
    assert.equal(all.length, 2);
    const formatted = formatDiaryEntries(all);
    assert.match(formatted, /- tactical: old1 old2 ! more/);
    const stratLine = formatted.split('\n').find(l => l.startsWith('- strategic: ' + 'x'.repeat(100)));
    assert.ok(stratLine);
    assert.equal(stratLine.slice('- strategic: '.length).length, 4000);
  } finally {
    await fs.rm(diaryDir, { recursive: true, force: true });
  }
});

test('service.captureScreen uses absolute screencapture path, 15s timeout, and private mkdtemp cleanup', async () => {
  const src = await fs.readFile(path.join(ROOT, 'src/mcp/service.ts'), 'utf8');
  assert.match(src, /\/usr\/sbin\/screencapture/);
  assert.match(src, /timeout:\s*15_000/);
  assert.match(src, /fs\.mkdtemp\(/);
  assert.match(src, /fs\.rm\(tmpDir,\s*\{\s*recursive:\s*true,\s*force:\s*true\s*\}\)/);
});

test('maskHomePath matches Windows home prefixes case-insensitively and POSIX case-sensitively', async () => {
  const { maskHomePath } = await import('../src/mcp/service');
  assert.equal(
    maskHomePath('c:\\users\\player\\AppData\\Local\\Saves', 'C:\\Users\\Player', 'win32', path.win32),
    '~\\AppData\\Local\\Saves',
  );
  assert.equal(
    maskHomePath('C:\\Users\\Player\\Saves', 'c:\\users\\player\\', 'win32', path.win32),
    '~\\Saves',
  );
  assert.equal(
    maskHomePath('c:\\users\\player', 'C:\\Users\\Player', 'win32', path.win32),
    '~',
  );
  assert.equal(
    maskHomePath('C:\\Users\\Player2\\Saves', 'C:\\Users\\Player', 'win32', path.win32),
    'C:\\Users\\Player2\\Saves',
  );
  assert.equal(
    maskHomePath('D:\\Users\\Player\\Saves', 'C:\\Users\\Player', 'win32', path.win32),
    'D:\\Users\\Player\\Saves',
  );
  assert.equal(
    maskHomePath('/home/player/Saves', '/home/Player', 'linux', path.posix),
    '/home/player/Saves',
  );
  assert.equal(
    maskHomePath('/home/player/Saves', '/home/player/', 'linux', path.posix),
    '~/Saves',
  );
});

test('narrate code fences escape backticks as \\u0060 so JSON round-trips identically', async () => {
  const { fenceJson, narrateActionResult, narratePendingChoices } = await import('../src/narrate/index');
  const payload = { ok: true, name: 'Test ```\nBREAKOUT``` `x` \\`y`' };
  const pending = { narrative: { choices: [{ mainText: payload.name }] } };
  const failed = { ok: false, reasons: [payload.name] };
  const cases: Array<[string, unknown]> = [
    [fenceJson(payload), payload],
    [narratePendingChoices(pending), pending],
    [narrateActionResult('test', payload), payload],
    [narrateActionResult('test', failed), failed],
  ];
  for (const [out, expected] of cases) {
    const m = out.match(/```json\n([\s\S]*?)\n```$/);
    assert.ok(m, `expected fenced JSON block in:\n${out}`);
    assert.ok(!m[1].includes('`'), `code fence body must not contain backticks:\n${m[1]}`);
    assert.ok(m[1].includes('\\u0060'), `code fence body must escape backticks as \\u0060:\n${m[1]}`);
    assert.deepEqual(JSON.parse(m[1]), expected);
  }
});

test('end_turn blocker JSON code fence escapes backticks and preserves parsed text', async () => {
  const g = createMutableFakeGame();
  g.Game.Notifications.getEndTurnBlockingType = () => 1;
  g.EndTurnBlockingTypes = { NONE: 0, CHOOSE_TECH: 1 };
  g.Game.Notifications.findEndTurnBlocking = () => ({ owner: 0, id: 55 });
  g.Game.Notifications.getMessage = () => 'Choose ```\nBREAKOUT``` `tech`';
  const dbg = await startFakeDebugger(expr => vm.runInNewContext(expr, g));
  const diaryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'civ7-mcp-diary-fence-'));
  const client = new Client({ name: 'fence-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: path.join(ROOT, 'node_modules/.bin/tsx'),
    args: [path.join(ROOT, 'src/mcp/index.ts')],
    env: serverEnv({
      CIV7_MCP_TRANSPORT: 'cdp',
      CIV7_MCP_CDP_PORT: String(dbg.port),
      CIV7_MCP_DIARY_DIR: diaryDir,
    }),
  });
  try {
    await client.connect(transport);
    const res = await client.callTool({ name: 'end_turn', arguments: {} });
    const out = textOf(res);
    const m = out.match(/```json\n([\s\S]*?)\n```$/);
    assert.ok(m, `expected fenced JSON block in:\n${out}`);
    assert.ok(!m[1].includes('`'), `end_turn blocker fence must not contain backticks:\n${m[1]}`);
    assert.equal(JSON.parse(m[1]).blockers[0].message, 'Choose ``` BREAKOUT``` `tech`');
  } finally {
    await client.close();
    await dbg.close();
    await fs.rm(diaryDir, { recursive: true, force: true });
  }
});
