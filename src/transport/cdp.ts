import {
  GameJsError,
  TransportError,
  parseStatusPayload,
  STATUS_PROBE_EXPRESSION,
  type ConnectionStatus,
  type EvalOptions,
  type GameTransport,
} from './types';

export type CdpTransportOptions = {
  host?: string;
  port?: number;
  defaultTimeoutMs?: number;
};

/**
 * Chrome DevTools Protocol client for Civ 7's Cohtml UI debugger (default 127.0.0.1:9444).
 * Serializes all evaluations through a single mutex so only one WebSocket connection runs
 * at a time (Cohtml does not tolerate concurrent debugger clients well).
 */
export class CdpTransport implements GameTransport {
  readonly kind = 'cdp' as const;
  readonly host: string;
  readonly port: number;
  readonly defaultTimeoutMs: number;
  private queue: Promise<unknown> = Promise.resolve();
  private reqId = 1;
  private closed = false;

  constructor(options: CdpTransportOptions = {}) {
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 9444;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
  }

  get activeKind() {
    return 'cdp' as const;
  }

  get supportsAsync() {
    return true;
  }

  private async discoverTargetUrl(timeoutMs: number): Promise<string> {
    let list: Array<Record<string, unknown>>;
    try {
      const res = await fetch(`http://${this.host}:${this.port}/json/list`, {
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      list = (await res.json()) as Array<Record<string, unknown>>;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TransportError(
        `Cannot reach Civ 7 UI Debugger (CDP) at ${this.host}:${this.port}: ${msg}. Ensure the game is running and UIDebugger 1 is enabled in AppOptions.txt.`,
        'cdp',
        err,
      );
    }
    if (!Array.isArray(list) || list.length === 0) {
      throw new TransportError(`UI Debugger at ${this.host}:${this.port} returned no debuggable pages.`, 'cdp');
    }
    const target = list.find(t => typeof t.webSocketDebuggerUrl === 'string') ?? list[0];
    const fallbackUrl = `ws://${this.host}:${this.port}/devtools/page/${String(target.id ?? 0)}`;
    if (typeof target.webSocketDebuggerUrl === 'string') {
      try {
        const parsed = new URL(target.webSocketDebuggerUrl);
        if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') {
          return `${parsed.protocol}//${this.host}:${this.port}${parsed.pathname}${parsed.search}`;
        }
      } catch {
        // Fall through to /devtools/page/<id> fallback
      }
    }
    return fallbackUrl;
  }

  private async evalOnce<T>(expression: string, opts: EvalOptions): Promise<T> {
    if (this.closed) {
      throw new TransportError('CDP transport is closed.', 'cdp');
    }
    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
    const awaitPromise = opts.awaitPromise ?? true;
    const url = await this.discoverTargetUrl(timeoutMs);
    const id = this.reqId++;

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(url);

      const finish = (cb: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
        cb();
      };

      const timer = setTimeout(() => {
        finish(() =>
          reject(new TransportError(`CDP Runtime.evaluate timed out after ${timeoutMs}ms`, 'cdp')),
        );
      }, timeoutMs);

      ws.onerror = () => {
        finish(() =>
          reject(new TransportError(`CDP WebSocket connection failed: ${url}`, 'cdp')),
        );
      };

      ws.onclose = () => {
        if (!settled) {
          finish(() =>
            reject(new TransportError(`CDP WebSocket closed before response: ${url}`, 'cdp')),
          );
        }
      };

      ws.onopen = () => {
        try {
          ws.send(
            JSON.stringify({
              id,
              method: 'Runtime.evaluate',
              params: {
                expression,
                returnByValue: true,
                awaitPromise,
              },
            }),
          );
        } catch (err) {
          finish(() =>
            reject(new TransportError(`CDP send failed: ${err instanceof Error ? err.message : String(err)}`, 'cdp', err)),
          );
        }
      };

      ws.onmessage = event => {
        let msg: Record<string, any>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (msg.id !== id) return;
        if (msg.error) {
          finish(() =>
            reject(new TransportError(`CDP protocol error: ${JSON.stringify(msg.error)}`, 'cdp')),
          );
          return;
        }
        const exc = msg.result?.exceptionDetails;
        if (exc) {
          const desc = exc.exception?.description ?? exc.text ?? 'Unknown JS evaluation error';
          finish(() => reject(new GameJsError(String(desc), 'cdp')));
          return;
        }
        finish(() => resolve(msg.result?.result?.value as T));
      };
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
      return parseStatusPayload(raw, 'cdp', this.host, this.port);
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
    await this.queue;
  }
}
