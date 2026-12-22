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

test('civ7-mcp stdio E2E over CDP runs full autonomous turn loop and records diary', async () => {
  const g = createMutableFakeGame();
  const dbg = await startFakeDebugger(expr => vm.runInNewContext(expr, g));
  const diaryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'civ7-mcp-diary-'));
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: path.join(ROOT, 'node_modules/.bin/tsx'),
    args: [path.join(ROOT, 'src/mcp/index.ts')],
    env: {
      ...process.env,
      CIV7_MCP_TRANSPORT: 'cdp',
      CIV7_MCP_CDP_PORT: String(dbg.port),
      CIV7_MCP_DIARY_DIR: diaryDir,
      CIV7_MCP_END_TURN_POLL_MS: '50',
      CIV7_MCP_END_TURN_TIMEOUT_MS: '3000',
    },
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 44);
    const names = new Set(tools.map(t => t.name));
    assert.ok(names.has('get_game_overview'));
    assert.ok(names.has('move_unit'));
    assert.ok(names.has('end_turn'));
    assert.ok(!names.has('run_js'), 'run_js must be disabled by default');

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

test('civ7-mcp CIV7_MCP_READ_ONLY=1 over FireTuner TCP exposes exactly 24 read-only tools', async () => {
  const g = createMutableFakeGame();
  const tuner = await startFakeTuner(js => vm.runInNewContext(js, g));
  const client = new Client({ name: 'readonly-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: path.join(ROOT, 'node_modules/.bin/tsx'),
    args: [path.join(ROOT, 'src/mcp/index.ts')],
    env: {
      ...process.env,
      CIV7_MCP_TRANSPORT: 'tuner',
      CIV7_MCP_TUNER_PORT: String(tuner.port),
      CIV7_MCP_READ_ONLY: '1',
    },
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 24);
    for (const forbidden of ['move_unit', 'attack_target', 'set_city_production', 'end_turn', 'save_game', 'load_game', 'run_js']) {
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
