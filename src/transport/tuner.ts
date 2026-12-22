import net from 'node:net';
import {
  GameJsError,
  TransportError,
  parseStatusPayload,
  STATUS_PROBE_EXPRESSION,
  type ConnectionStatus,
  type EvalOptions,
  type GameTransport,
} from './types';

const MESSAGE_TYPE = 3;
const CMD_PREFIX = 'CMD:65535:';
const HEADER_SIZE = 8;
const RESULT_PREFIX = '__C7R';
const ERROR_PREFIX = '__C7E';
const ASYNC_PREFIX = '__C7A';

export type FireTunerTransportOptions = {
  host?: string;
  port?: number;
  defaultTimeoutMs?: number;
};

export function encodeTunerCommand(javascript: string): Buffer {
  const payload = Buffer.from(`${CMD_PREFIX}${javascript}\0`, 'utf8');
  const header = Buffer.allocUnsafe(HEADER_SIZE);
  header.writeUInt32LE(payload.length, 0);
  header.writeUInt32LE(MESSAGE_TYPE, 4);
  return Buffer.concat([header, payload]);
}

export function wrapTunerExpression(expression: string, reqId: number): string {
  const okMarker = `${RESULT_PREFIX}${reqId}__`;
  const errMarker = `${ERROR_PREFIX}${reqId}__`;
  const asyncMarker = `${ASYNC_PREFIX}${reqId}__`;
  return (
    `(() => {` +
    ` try {` +
    ` const __r = eval(${JSON.stringify(expression)});` +
    ` if (__r && typeof __r === 'object' && typeof __r.then === 'function') return ${JSON.stringify(asyncMarker)};` +
    ` if (typeof __r === 'object' && __r !== null) return ${JSON.stringify(okMarker)} + JSON.stringify(__r, (k, v) => typeof v === 'bigint' ? v.toString() : v);` +
    ` if (__r === undefined) return ${JSON.stringify(okMarker)} + "null";` +
    ` return ${JSON.stringify(okMarker)} + JSON.stringify(__r);` +
    ` } catch (__e) {` +
    ` return ${JSON.stringify(errMarker)} + String(__e && __e.message ? __e.message : __e);` +
    ` }` +
    ` })()`
  );
}

type ParsedMarker =
  | { kind: 'ok'; id: number; body: string }
  | { kind: 'error'; id: number; body: string }
  | { kind: 'async'; id: number }
  | { kind: 'unsolicited'; body: string };

export function parseTunerMarker(payload: string): ParsedMarker {
  for (const [prefix, kind] of [
    [RESULT_PREFIX, 'ok'],
    [ERROR_PREFIX, 'error'],
    [ASYNC_PREFIX, 'async'],
  ] as const) {
    if (payload.startsWith(prefix)) {
      const end = payload.indexOf('__', prefix.length);
      if (end !== -1) {
        const idText = payload.slice(prefix.length, end);
        if (/^\d+$/.test(idText)) {
          const id = Number(idText);
          if (kind === 'async') return { kind: 'async', id };
          return { kind, id, body: payload.slice(end + 2) };
        }
      }
    }
  }
  return { kind: 'unsolicited', body: payload };
}

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  awaitPromise: boolean;
};

/**
 * Binary TCP client for Civ 7's FireTuner debug port (default 127.0.0.1:4318).
 * Protocol matches ghost-ng/FiretunerTerminal:
 *   Frame: [u32 LE byteLength][u32 LE msgType=3][UTF-8 payload + "\0"]
 *   Command payload: "CMD:65535:<javascript>"
 * Correlates responses with __C7R<id>__ markers so unsolicited engine frames never desync.
 */
export class FireTunerTransport implements GameTransport {
  readonly kind = 'tuner' as const;
  readonly host: string;
  readonly port: number;
  readonly defaultTimeoutMs: number;
  private socket: net.Socket | null = null;
  private rxBuf: Buffer = Buffer.alloc(0);
  private pending = new Map<number, PendingRequest>();
  private reqId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(options: FireTunerTransportOptions = {}) {
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 4318;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
  }

  get activeKind() {
    return 'tuner' as const;
  }

  get supportsAsync() {
    return false;
  }

  private async ensureConnected(timeoutMs: number): Promise<net.Socket> {
    if (this.closed) {
      throw new TransportError('FireTuner transport is closed.', 'tuner');
    }
    if (this.socket && !this.socket.destroyed && this.socket.writable) {
      return this.socket;
    }
    this.destroySocket();
    return new Promise<net.Socket>((resolve, reject) => {
      const sock = new net.Socket();
      let connected = false;
      const timer = setTimeout(() => {
        if (!connected) {
          sock.destroy();
          reject(
            new TransportError(
              `Timed out connecting to Civ 7 FireTuner at ${this.host}:${this.port} after ${timeoutMs}ms.`,
              'tuner',
            ),
          );
        }
      }, timeoutMs);

      sock.once('connect', () => {
        connected = true;
        clearTimeout(timer);
        sock.setNoDelay(true);
        this.socket = sock;
        this.rxBuf = Buffer.alloc(0);
        sock.on('data', chunk => this.onData(chunk));
        sock.on('close', () => this.onDisconnect('FireTuner socket closed by game.'));
        sock.on('error', err => this.onDisconnect(`FireTuner socket error: ${err.message}`, err));
        resolve(sock);
      });

      sock.once('error', err => {
        if (!connected) {
          clearTimeout(timer);
          sock.destroy();
          reject(
            new TransportError(
              `Cannot reach Civ 7 FireTuner at ${this.host}:${this.port}: ${err.message}. Enable EnableTuner 1 in AppOptions.txt if using FireTuner mode.`,
              'tuner',
              err,
            ),
          );
        }
      });

      sock.connect(this.port, this.host);
    });
  }

  private destroySocket() {
    if (this.socket) {
      const sock = this.socket;
      this.socket = null;
      sock.removeAllListeners();
      sock.destroy();
    }
    this.rxBuf = Buffer.alloc(0);
  }

  private onDisconnect(message: string, err?: unknown) {
    this.destroySocket();
    const error = new TransportError(message, 'tuner', err);
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(error);
    }
  }

  private onData(chunk: Buffer) {
    this.rxBuf = this.rxBuf.length === 0 ? chunk : Buffer.concat([this.rxBuf, chunk]);
    while (this.rxBuf.length >= HEADER_SIZE) {
      const payloadLen = this.rxBuf.readUInt32LE(0);
      // Sanity guard against corrupted stream
      if (payloadLen > 64 * 1024 * 1024) {
        this.onDisconnect(`FireTuner protocol framing error: implausible payload length ${payloadLen}`);
        return;
      }
      if (this.rxBuf.length < HEADER_SIZE + payloadLen) {
        return;
      }
      const msgType = this.rxBuf.readUInt32LE(4);
      let payloadBuf = this.rxBuf.subarray(HEADER_SIZE, HEADER_SIZE + payloadLen);
      this.rxBuf = this.rxBuf.subarray(HEADER_SIZE + payloadLen);
      if (msgType !== MESSAGE_TYPE) {
        continue;
      }
      if (payloadBuf.length > 0 && payloadBuf[payloadBuf.length - 1] === 0) {
        payloadBuf = payloadBuf.subarray(0, payloadBuf.length - 1);
      }
      const text = payloadBuf.toString('utf8');
      const parsed = parseTunerMarker(text);
      if (parsed.kind === 'unsolicited') {
        continue;
      }
      const entry = this.pending.get(parsed.id);
      if (!entry) {
        continue;
      }
      clearTimeout(entry.timer);
      this.pending.delete(parsed.id);

      if (parsed.kind === 'error') {
        entry.reject(new GameJsError(parsed.body, 'tuner'));
      } else if (parsed.kind === 'async') {
        entry.reject(
          new TransportError(
            'Async JS evaluation (Promise) is not supported over FireTuner TCP (port 4318). Enable/connect via CDP (UIDebugger 1, port 9444) for async queries such as simulate_combat.',
            'tuner',
          ),
        );
      } else {
        try {
          entry.resolve(JSON.parse(parsed.body));
        } catch {
          entry.resolve(parsed.body);
        }
      }
    }
  }

  private async evalOnce<T>(expression: string, opts: EvalOptions): Promise<T> {
    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
    const sock = await this.ensureConnected(Math.min(timeoutMs, 5_000));
    const id = this.reqId++;
    const wrapped = wrapTunerExpression(expression, id);
    const frame = encodeTunerCommand(wrapped);

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.destroySocket();
        reject(new TransportError(`FireTuner command timed out after ${timeoutMs}ms.`, 'tuner'));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: value => resolve(value as T),
        reject,
        timer,
        awaitPromise: Boolean(opts.awaitPromise),
      });

      sock.write(frame, err => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            this.destroySocket();
            entry.reject(new TransportError(`FireTuner write failed: ${err.message}`, 'tuner', err));
          }
        }
      });
    });
  }

  evaluate<T = unknown>(expression: string, opts: EvalOptions = {}): Promise<T> {
    const run = this.queue.then(
      () => this.evalOnce<T>(expression, opts),
      () => this.evalOnce<T>(expression, opts),
    );
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async status(): Promise<ConnectionStatus> {
    try {
      const raw = await this.evaluate<string>(STATUS_PROBE_EXPRESSION, { timeoutMs: 3_000, awaitPromise: false });
      return parseStatusPayload(raw, 'tuner', this.host, this.port);
    } catch (err) {
      return {
        connected: false,
        transport: null,
        host: this.host,
        port: this.port,
        inGame: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.onDisconnect('FireTuner transport closed.');
    await this.queue;
  }
}
