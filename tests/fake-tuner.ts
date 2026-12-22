// Local TCP stand-in for Civ 7's FireTuner binary protocol (port 4318).
// Supports fragmented writes and optional unsolicited engine broadcasts to verify marker correlation.
import net from 'node:net';

const MESSAGE_TYPE = 3;
const CMD_PREFIX = 'CMD:65535:';

function encodeFrame(payload: string, msgType = MESSAGE_TYPE): Buffer {
  const body = Buffer.from(`${payload}\0`, 'utf8');
  const header = Buffer.allocUnsafe(8);
  header.writeUInt32LE(body.length, 0);
  header.writeUInt32LE(msgType, 4);
  return Buffer.concat([header, body]);
}

export type FakeTunerOptions = {
  fragmentResponses?: boolean;
  emitUnsolicitedBeforeReply?: boolean;
};

export async function startFakeTuner(
  evaluateJs: (javascript: string) => unknown,
  opts: FakeTunerOptions = {},
) {
  const sockets = new Set<net.Socket>();
  const server = net.createServer(socket => {
    sockets.add(socket);
    let rxBuf: Buffer = Buffer.alloc(0);

    let writeChain = Promise.resolve();
    const sendFrame = (text: string, msgType = MESSAGE_TYPE) => {
      const frame = encodeFrame(text, msgType);
      writeChain = writeChain.then(async () => {
        if (socket.destroyed) return;
        if (!opts.fragmentResponses || frame.length < 12) {
          socket.write(frame);
          return;
        }
        const mid = Math.floor(frame.length / 2);
        socket.write(frame.subarray(0, 3));
        await new Promise(r => setTimeout(r, 2));
        if (!socket.destroyed) socket.write(frame.subarray(3, mid));
        await new Promise(r => setTimeout(r, 2));
        if (!socket.destroyed) socket.write(frame.subarray(mid));
      });
    };

    socket.on('data', chunk => {
      rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
      while (rxBuf.length >= 8) {
        const len = rxBuf.readUInt32LE(0);
        if (rxBuf.length < 8 + len) break;
        const msgType = rxBuf.readUInt32LE(4);
        let body = rxBuf.subarray(8, 8 + len);
        rxBuf = rxBuf.subarray(8 + len);
        if (body.length > 0 && body[body.length - 1] === 0) {
          body = body.subarray(0, body.length - 1);
        }
        if (msgType !== MESSAGE_TYPE) continue;
        const raw = body.toString('utf8');
        const js = raw.startsWith(CMD_PREFIX) ? raw.slice(CMD_PREFIX.length) : raw;
        if (opts.emitUnsolicitedBeforeReply) {
          sendFrame('LOG: unsolicited engine heartbeat');
        }
        const out = evaluateJs(js);
        sendFrame(typeof out === 'string' ? out : String(out));
      }
    });

    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    close: () => {
      for (const s of sockets) s.destroy();
      return new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
