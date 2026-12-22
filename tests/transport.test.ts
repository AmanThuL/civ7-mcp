import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { CdpTransport } from '../src/transport/cdp';
import { FireTunerTransport, encodeTunerCommand, parseTunerMarker } from '../src/transport/tuner';
import { AutoTransport } from '../src/transport/auto';
import { GameJsError, TransportError } from '../src/transport/types';
import { startFakeDebugger } from './fake-debugger';
import { startFakeTuner } from './fake-tuner';

test('FireTuner binary frame encoding uses little-endian length, type 3, CMD:65535 prefix and NUL terminator', () => {
  const buf = encodeTunerCommand('Game.turn');
  const len = buf.readUInt32LE(0);
  const type = buf.readUInt32LE(4);
  const payload = buf.subarray(8).toString('utf8');
  assert.equal(type, 3);
  assert.equal(len, Buffer.byteLength('CMD:65535:Game.turn\0', 'utf8'));
  assert.equal(payload, 'CMD:65535:Game.turn\0');
});

test('parseTunerMarker distinguishes ok, error, async and unsolicited payloads', () => {
  assert.deepEqual(parseTunerMarker('__C7R7__{"ok":true}'), { kind: 'ok', id: 7, body: '{"ok":true}' });
  assert.deepEqual(parseTunerMarker('__C7E8__boom'), { kind: 'error', id: 8, body: 'boom' });
  assert.deepEqual(parseTunerMarker('__C7A9__'), { kind: 'async', id: 9 });
  assert.deepEqual(parseTunerMarker('LOG: hello'), { kind: 'unsolicited', body: 'LOG: hello' });
});

test('CdpTransport evaluates expressions serially, supports Promises, and maps JS exceptions to GameJsError', async () => {
  const dbg = await startFakeDebugger(async expr => {
    if (expr.includes('THROW_TEST')) throw new Error('boom inside game');
    return vm.runInNewContext(expr, {});
  });
  const cdp = new CdpTransport({ host: '127.0.0.1', port: dbg.port });
  try {
    const val = await cdp.evaluate<string>('Promise.resolve("async-ok")', { awaitPromise: true });
    assert.equal(val, 'async-ok');
    await assert.rejects(
      () => cdp.evaluate('THROW_TEST'),
      err => err instanceof GameJsError && /boom inside game/.test(err.message),
    );
    const status = await cdp.status();
    assert.equal(status.connected, true);
    assert.equal(status.transport, 'cdp');
  } finally {
    await cdp.close();
    await dbg.close();
  }
});

test('FireTunerTransport handles fragmented frames and ignores unsolicited engine broadcasts', async () => {
  const tunerServer = await startFakeTuner(
    js => vm.runInNewContext(js, { Game: { turn: 23 }, GameContext: { localPlayerID: 0 }, UI: { isInGame: () => true } }),
    { fragmentResponses: true, emitUnsolicitedBeforeReply: true },
  );
  const tuner = new FireTunerTransport({ host: '127.0.0.1', port: tunerServer.port });
  try {
    assert.equal(await tuner.evaluate<number>('Game.turn'), 23);
    assert.deepEqual(await tuner.evaluate<object>('({ turn: Game.turn, arr: [1,2,3] })'), { turn: 23, arr: [1, 2, 3] });
    const status = await tuner.status();
    assert.equal(status.connected, true);
    assert.equal(status.transport, 'tuner');
    assert.equal(status.inGame, true);
    assert.equal(status.turn, 23);
  } finally {
    await tuner.close();
    await tunerServer.close();
  }
});

test('FireTunerTransport rejects Promise results cleanly and propagates JS exceptions', async () => {
  const tunerServer = await startFakeTuner(js => vm.runInNewContext(js, {}));
  const tuner = new FireTunerTransport({ host: '127.0.0.1', port: tunerServer.port });
  try {
    await assert.rejects(
      () => tuner.evaluate('Promise.resolve(1)', { awaitPromise: true }),
      err => err instanceof TransportError && /CDP/.test(err.message),
    );
    await assert.rejects(
      () => tuner.evaluate('(() => { throw new Error("bad js"); })()'),
      err => err instanceof GameJsError && /bad js/.test(err.message),
    );
  } finally {
    await tuner.close();
    await tunerServer.close();
  }
});

test('AutoTransport falls back from unreachable CDP to FireTuner and fails cleanly when both are down', async () => {
  const tunerServer = await startFakeTuner(js =>
    vm.runInNewContext(js, { Game: { turn: 44 }, GameContext: { localPlayerID: 0 }, UI: { isInGame: () => true } }),
  );
  // Use unused local port for CDP to trigger fast connection refused fallback
  const deadCdpPort = 1;
  const auto = new AutoTransport({ host: '127.0.0.1', cdpPort: deadCdpPort, tunerPort: tunerServer.port });
  try {
    const res = await auto.evaluate<number>('Game.turn', { awaitPromise: false });
    assert.equal(res, 44);
    assert.equal(auto.activeKind, 'tuner');
    const st = await auto.status();
    assert.equal(st.connected, true);
    assert.equal(st.transport, 'tuner');
  } finally {
    await auto.close();
    await tunerServer.close();
  }

  const deadAuto = new AutoTransport({ host: '127.0.0.1', cdpPort: 1, tunerPort: 2 });
  try {
    await assert.rejects(() => deadAuto.evaluate('1 + 1'), err => err instanceof TransportError);
    const st = await deadAuto.status();
    assert.equal(st.connected, false);
    assert.equal(st.transport, null);
  } finally {
    await deadAuto.close();
  }
});
