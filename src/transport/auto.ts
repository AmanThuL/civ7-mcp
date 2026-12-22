import { CdpTransport } from './cdp';
import { FireTunerTransport } from './tuner';
import {
  TransportError,
  type ConnectionStatus,
  type EvalOptions,
  type GameTransport,
  type TransportKind,
  type TransportMode,
} from './types';

export type TransportConfig = {
  mode?: TransportMode;
  host?: string;
  cdpPort?: number;
  tunerPort?: number;
  defaultTimeoutMs?: number;
};

/**
 * Dual transport that tries CDP (9444) first and falls back to FireTuner TCP (4318).
 * CDP is preferred because it supports async Promises (simulate_combat), keeps working in
 * hotseat/MP, and does not restrict Steam achievements.
 */
export class AutoTransport implements GameTransport {
  readonly kind = 'auto' as const;
  readonly host: string;
  private readonly cdp: CdpTransport;
  private readonly tuner: FireTunerTransport;
  private lastWorking: TransportKind | null = null;

  constructor(config: TransportConfig = {}) {
    this.host = config.host ?? '127.0.0.1';
    this.cdp = new CdpTransport({
      host: this.host,
      port: config.cdpPort ?? 9444,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
    this.tuner = new FireTunerTransport({
      host: this.host,
      port: config.tunerPort ?? 4318,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }

  get activeKind(): TransportKind | null {
    return this.lastWorking;
  }

  get supportsAsync(): boolean {
    return this.lastWorking !== 'tuner';
  }

  private order(awaitPromise?: boolean): Array<CdpTransport | FireTunerTransport> {
    if (awaitPromise) {
      return [this.cdp];
    }
    if (this.lastWorking === 'tuner') {
      return [this.tuner, this.cdp];
    }
    return [this.cdp, this.tuner];
  }

  async evaluate<T = unknown>(expression: string, opts: EvalOptions = {}): Promise<T> {
    const candidates = this.order(opts.awaitPromise);
    const errors: string[] = [];
    for (const candidate of candidates) {
      try {
        const result = await candidate.evaluate<T>(expression, opts);
        this.lastWorking = candidate.kind;
        return result;
      } catch (err) {
        if (err instanceof TransportError) {
          errors.push(`${candidate.kind}: ${err.message}`);
          continue;
        }
        // GameJsError means transport connected and ran the script cleanly; do not retry elsewhere.
        this.lastWorking = candidate.kind;
        throw err;
      }
    }
    this.lastWorking = null;
    throw new TransportError(
      `No Civ 7 debug transport reachable on ${this.host}. Tried -> ${errors.join(' | ')}`,
    );
  }

  async status(): Promise<ConnectionStatus> {
    const cdpStatus = await this.cdp.status();
    if (cdpStatus.connected) {
      this.lastWorking = 'cdp';
      return cdpStatus;
    }
    const tunerStatus = await this.tuner.status();
    if (tunerStatus.connected) {
      this.lastWorking = 'tuner';
      return tunerStatus;
    }
    this.lastWorking = null;
    return {
      connected: false,
      transport: null,
      host: this.host,
      inGame: false,
      error: `CDP (9444): ${cdpStatus.error ?? 'unreachable'} | FireTuner (4318): ${tunerStatus.error ?? 'unreachable'}`,
    };
  }

  async close(): Promise<void> {
    await Promise.all([this.cdp.close(), this.tuner.close()]);
  }
}

export function createTransport(config: TransportConfig = {}): GameTransport {
  const mode = config.mode ?? 'auto';
  if (mode === 'cdp') {
    return new CdpTransport({
      host: config.host ?? '127.0.0.1',
      port: config.cdpPort ?? 9444,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }
  if (mode === 'tuner') {
    return new FireTunerTransport({
      host: config.host ?? '127.0.0.1',
      port: config.tunerPort ?? 4318,
      defaultTimeoutMs: config.defaultTimeoutMs,
    });
  }
  return new AutoTransport(config);
}
