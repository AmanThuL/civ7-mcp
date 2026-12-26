import http from 'node:http';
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

test('CdpTransport accepts /json/devtools/page/0 advertised path including with 0.0.0.0 and different port', async () => {
  const dbgLocal = await startFakeDebugger(
    expr => vm.runInNewContext(expr, {}),
    {
      advertiseUrl: port => `ws://127.0.0.1:${port}/json/devtools/page/0`,
      acceptedPath: '/json/devtools/page/0',
    },
  );
  const cdpLocal = new CdpTransport({ host: '127.0.0.1', port: dbgLocal.port });
  try {
    assert.equal(await cdpLocal.evaluate<number>('2 + 3'), 5);
  } finally {
    await cdpLocal.close();
    await dbgLocal.close();
  }

  const dbgWildcard = await startFakeDebugger(
    expr => vm.runInNewContext(expr, {}),
    {
      advertiseUrl: () => 'ws://0.0.0.0:1/json/devtools/page/0',
      acceptedPath: '/json/devtools/page/0',
    },
  );
  const cdpWildcard = new CdpTransport({ host: '127.0.0.1', port: dbgWildcard.port });
  try {
    assert.equal(await cdpWildcard.evaluate<number>('4 + 5'), 9);
  } finally {
    await cdpWildcard.close();
    await dbgWildcard.close();
  }
});

test('CdpTransport rejects /json/list redirects and pins WebSocket URL to configured host and port', async () => {
  // 1. Redirect from /json/list must be rejected
  let redirectTargetHit = false;
  const targetServer = http.createServer((_req, res) => {
    redirectTargetHit = true;
    res.setHeader('content-type', 'application/json');
    res.end('[]');
  });
  await new Promise<void>(resolve => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = (targetServer.address() as any).port;

  const redirectServer = http.createServer((_req, res) => {
    res.statusCode = 302;
    res.setHeader('location', `http://127.0.0.1:${targetPort}/json/list`);
    res.end();
  });
  await new Promise<void>(resolve => redirectServer.listen(0, '127.0.0.1', resolve));
  const redirectPort = (redirectServer.address() as any).port;

  const redirectCdp = new CdpTransport({ host: '127.0.0.1', port: redirectPort });
  try {
    await assert.rejects(() => redirectCdp.evaluate('1 + 1'), err => err instanceof TransportError);
    assert.equal(redirectTargetHit, false, 'must not follow /json/list redirects');
  } finally {
    await redirectCdp.close();
    await new Promise<void>(resolve => redirectServer.close(() => resolve()));
    await new Promise<void>(resolve => targetServer.close(() => resolve()));
  }

  // 2. Different host/port in webSocketDebuggerUrl is ignored; path + query are kept on configured host/port
  const crypto = await import('node:crypto');
  let observedPath = '';
  const sockets = new Set<any>();
  const customHttp = http.createServer();
  let advertisedUrl: string | undefined = 'ws://0.0.0.0:1/devtools/page/99?tok=abc';
  customHttp.on('request', (_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([{ id: 'fallback-id', webSocketDebuggerUrl: advertisedUrl }]));
  });
  customHttp.on('upgrade', (req, socket) => {
    sockets.add(socket);
    observedPath = req.url ?? '';
    const accept = crypto.createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.once('data', () => {
      const payload = Buffer.from(JSON.stringify({ id: 1, result: { result: { type: 'string', value: 'ok' } } }));
      if (!socket.destroyed) socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
    });
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => customHttp.listen(0, '127.0.0.1', resolve));
  const customPort = (customHttp.address() as any).port;

  try {
    advertisedUrl = 'ws://0.0.0.0:1/devtools/page/99?tok=abc';
    const c1 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c1.evaluate('1'), 'ok');
    assert.equal(observedPath, '/devtools/page/99?tok=abc');
    await c1.close();

    advertisedUrl = 'ws://example.invalid:9/not-devtools/page/1';
    const c2 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c2.evaluate('1'), 'ok');
    assert.equal(observedPath, '/not-devtools/page/1');
    await c2.close();

    advertisedUrl = 'not a valid url';
    const c3 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c3.evaluate('1'), 'ok');
    assert.equal(observedPath, '/devtools/page/fallback-id');
    await c3.close();

    advertisedUrl = 'ws://example.invalid:9/devtools/../escape';
    const c4 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c4.evaluate('1'), 'ok');
    assert.equal(observedPath, '/escape');
    await c4.close();

    advertisedUrl = 'http://example.invalid:9/json/devtools/page/0';
    const c5 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c5.evaluate('1'), 'ok');
    assert.equal(observedPath, '/devtools/page/fallback-id');
    await c5.close();

    advertisedUrl = 'ws://example.invalid:9/';
    const c6 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c6.evaluate('1'), 'ok');
    assert.equal(observedPath, '/');
    await c6.close();

    advertisedUrl = 'ws://example.invalid:9/?tok=root';
    const c6b = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c6b.evaluate('1'), 'ok');
    assert.equal(observedPath, '/?tok=root');
    await c6b.close();

    advertisedUrl = undefined;
    const c6c = new CdpTransport({ host: '127.0.0.1', port: customPort });
    assert.equal(await c6c.evaluate('1'), 'ok');
    assert.equal(observedPath, '/devtools/page/fallback-id');
    await c6c.close();

    observedPath = '';
    advertisedUrl = 'wss://example.invalid:9/json/devtools/page/0?tok=xyz';
    const c7 = new CdpTransport({ host: '127.0.0.1', port: customPort });
    await assert.rejects(
      () => c7.evaluate('1'),
      err =>
        err instanceof TransportError &&
        err.message.includes(`wss://127.0.0.1:${customPort}/json/devtools/page/0?tok=xyz`),
    );
    assert.equal(observedPath, '', 'must not downgrade wss: to plain ws:');
    await c7.close();
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise<void>(resolve => customHttp.close(() => resolve()));
  }
});
