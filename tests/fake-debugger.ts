// A tiny stand-in for the game's CDP endpoint: /json/list plus one WebSocket that answers Runtime.evaluate.
// Buffers TCP chunks so large (>16 KB) WebSocket frames and Promise results work reliably.
import http from 'node:http';
import { createHash } from 'node:crypto';
import type { Duplex } from 'node:stream';

function encodeFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  const head =
    len < 126
      ? Buffer.from([0x81, len])
      : len < 65536
        ? Buffer.from([0x81, 126, len >> 8, len & 255])
        : Buffer.concat([
            Buffer.from([0x81, 127]),
            (() => {
              const b = Buffer.alloc(8);
              b.writeBigUInt64BE(BigInt(len));
              return b;
            })(),
          ]);
  return Buffer.concat([head, payload]);
}

function tryReadFrame(buf: Buffer): { opcode: number; text: string; rest: Buffer } | null {
  if (buf.length < 2) return null;
  let len = buf[1] & 127;
  const masked = Boolean(buf[1] & 0x80);
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const maskLen = masked ? 4 : 0;
  if (buf.length < offset + maskLen + len) return null;
  const opcode = buf[0] & 15;
  let payload: Buffer;
  if (masked) {
    const mask = buf.subarray(offset, offset + 4);
    payload = Buffer.from(buf.subarray(offset + 4, offset + 4 + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  } else {
    payload = buf.subarray(offset, offset + len);
  }
  return { opcode, text: payload.toString('utf8'), rest: buf.subarray(offset + maskLen + len) };
}

export type FakeDebuggerOptions = {
  advertiseUrl?: (port: number) => string;
  acceptedPath?: string;
};

export async function startFakeDebugger(
  answer: (expression: string) => unknown | Promise<unknown>,
  options: FakeDebuggerOptions = {},
) {
  const sockets = new Set<Duplex>();
  const server = http.createServer((_req, res) => {
    const port = (server.address() as any).port;
    const webSocketDebuggerUrl = options.advertiseUrl
      ? options.advertiseUrl(port)
      : `ws://127.0.0.1:${port}/devtools/page/0`;
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify([
        { id: '0', type: 'page', webSocketDebuggerUrl },
      ]),
    );
  });
  server.on('upgrade', (req, socket) => {
    if (options.acceptedPath) {
      const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (reqPath !== options.acceptedPath) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    sockets.add(socket);
    const accept = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let rxBuf: Buffer = Buffer.alloc(0);
    socket.on('data', async (chunk: Buffer) => {
      rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
      while (true) {
        const frame = tryReadFrame(rxBuf);
        if (!frame) break;
        rxBuf = frame.rest;
        if (frame.opcode === 8) {
          socket.end();
          return;
        }
        if (frame.opcode !== 1) continue;
        const msg = JSON.parse(frame.text);
        try {
          const val = await answer(msg.params.expression);
          if (!socket.destroyed) {
            socket.write(
              encodeFrame(
                JSON.stringify({ id: msg.id, result: { result: { type: typeof val, value: val } } }),
              ),
            );
          }
        } catch (err) {
          if (!socket.destroyed) {
            socket.write(
              encodeFrame(
                JSON.stringify({
                  id: msg.id,
                  result: {
                    exceptionDetails: {
                      text: err instanceof Error ? err.message : String(err),
                    },
                  },
                }),
              ),
            );
          }
        }
      }
    });
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as any).port as number,
    close: () => {
      for (const s of sockets) s.destroy();
      return new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
