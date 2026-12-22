export type TransportKind = 'cdp' | 'tuner';
export type TransportMode = 'auto' | 'cdp' | 'tuner';

export type EvalOptions = {
  timeoutMs?: number;
  awaitPromise?: boolean;
};

export type ConnectionStatus = {
  connected: boolean;
  transport: TransportKind | null;
  host: string;
  port?: number;
  inGame: boolean;
  pageUrl?: string;
  turn?: number | null;
  localPlayerId?: number | null;
  error?: string;
};

export class TransportError extends Error {
  readonly transport?: TransportKind;
  constructor(message: string, transport?: TransportKind, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'TransportError';
    this.transport = transport;
  }
}

export class GameJsError extends Error {
  readonly transport: TransportKind;
  constructor(message: string, transport: TransportKind) {
    super(message);
    this.name = 'GameJsError';
    this.transport = transport;
  }
}

export interface GameTransport {
  readonly kind: TransportKind | 'auto';
  readonly activeKind: TransportKind | null;
  readonly supportsAsync: boolean;
  evaluate<T = unknown>(expression: string, opts?: EvalOptions): Promise<T>;
  status(): Promise<ConnectionStatus>;
  close(): Promise<void>;
}

export const STATUS_PROBE_EXPRESSION = `(() => {
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const inGame = safe(() => typeof UI !== 'undefined' && typeof UI.isInGame === 'function' ? Boolean(UI.isInGame()) : typeof Game !== 'undefined' && Number.isInteger(Game.turn), false);
  const turn = safe(() => typeof Game !== 'undefined' && Number.isInteger(Game.turn) ? Game.turn : null, null);
  const localPlayerId = safe(() => typeof GameContext !== 'undefined' && Number.isInteger(GameContext.localPlayerID) ? GameContext.localPlayerID : null, null);
  const pageUrl = safe(() => typeof location !== 'undefined' ? String(location.href) : undefined, undefined);
  return JSON.stringify({ inGame, turn, localPlayerId, pageUrl });
})()`;

export function parseStatusPayload(
  raw: unknown,
  transport: TransportKind,
  host: string,
  port: number,
): ConnectionStatus {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      return {
        connected: true,
        transport,
        host,
        port,
        inGame: Boolean(obj.inGame),
        pageUrl: typeof obj.pageUrl === 'string' ? obj.pageUrl : undefined,
        turn: typeof obj.turn === 'number' ? obj.turn : null,
        localPlayerId: typeof obj.localPlayerId === 'number' ? obj.localPlayerId : null,
      };
    }
  } catch {
    // Fall through to connected-with-unknown-status
  }
  return {
    connected: true,
    transport,
    host,
    port,
    inGame: false,
    error: `Unexpected status payload: ${String(raw)}`,
  };
}
