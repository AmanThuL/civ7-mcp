import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildRuntimeCall, type RuntimeModule } from '../runtime/inject';
import type { GameTransport } from '../transport/types';
import { createTransport } from '../transport/auto';
import { appendDiaryEntry, readDiaryEntries, type DiaryReflections } from './diary';
import type { McpConfig } from './config';

const execFileAsync = promisify(execFile);

export function formatSavePath(
  savesRoot: string,
  fullPath: string,
  pathImpl: Pick<typeof path, 'relative'> = path,
): string {
  return pathImpl.relative(savesRoot, fullPath).replace(/\\/g, '/');
}

export function maskHomePath(
  targetPath: string,
  homedir: string,
  platform: NodeJS.Platform = process.platform,
  pathImpl: Pick<typeof path, 'sep'> = platform === 'win32' ? path.win32 : path,
): string {
  const home = homedir.replace(/[\\/]+$/, '');
  if (!home) return targetPath;
  const cmpTarget = platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const cmpHome = platform === 'win32' ? home.toLowerCase() : home;
  return cmpTarget === cmpHome || cmpTarget.startsWith(cmpHome + pathImpl.sep)
    ? `~${targetPath.slice(home.length)}`
    : targetPath;
}

function resolveSavesRoot(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'Firaxis Games', "Sid Meier's Civilization VII", 'Saves');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Civilization VII', 'Saves');
  }
  return path.join(
    os.homedir(),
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
}

export class Civ7Service {
  readonly transport: GameTransport;
  readonly config: McpConfig;
  private landmarkSnap: any = null;
  private lastGameMeta: { leader?: string; mapSeed?: string | number | null } = {};

  constructor(config: McpConfig, transport?: GameTransport) {
    this.config = config;
    this.transport =
      transport ??
      createTransport({
        mode: config.transport,
        host: config.host,
        cdpPort: config.cdpPort,
        tunerPort: config.tunerPort,
      });
  }

  getLandmarks() {
    return this.landmarkSnap;
  }

  async callRuntime<T = any>(
    moduleName: RuntimeModule,
    handlerName: string,
    args: Record<string, unknown> = {},
    isAsync = false,
  ): Promise<T> {
    const expr = buildRuntimeCall(moduleName, handlerName, args, isAsync);
    const raw = await this.transport.evaluate<string | T>(expr, {
      awaitPromise: isAsync,
      timeoutMs: isAsync ? 15_000 : 20_000,
    });
    if (typeof raw === 'string') {
      return JSON.parse(raw) as T;
    }
    return raw as T;
  }

  async getStatus() {
    const conn = await this.transport.status();
    if (!conn.connected) return conn;
    try {
      const info = await this.callRuntime('read-state', 'connectionInfo');
      return { ...conn, ...info };
    } catch {
      return conn;
    }
  }

  async getOverview() {
    const data = await this.callRuntime('read-state', 'overview');
    if (data?.landmarkSeed?.cities?.length && !this.landmarkSnap?.map?.plots?.length) {
      this.landmarkSnap = data.landmarkSeed;
    }
    if (data?.meta) {
      this.lastGameMeta = { leader: data.meta.leader, mapSeed: data.meta.mapSeed };
    }
    return data;
  }

  async getStrategicMap() {
    const snap = await this.callRuntime('read-state', 'strategicMap');
    this.landmarkSnap = snap;
    return snap;
  }

  async getDiary(opts: { lastN?: number; turn?: number; fromTurn?: number; toTurn?: number } = {}) {
    return readDiaryEntries(this.config.diaryDir, {
      leader: this.lastGameMeta.leader,
      mapSeed: this.lastGameMeta.mapSeed,
      ...opts,
    });
  }

  async endTurn(reflections: DiaryReflections = {}) {
    const before = await this.callRuntime('read-state', 'turnSnapshot');
    const sendRes = await this.callRuntime('actions-empire', 'sendEndTurn');
    if (!sendRes.ended) {
      return { ended: false, before, blockers: sendRes.blockers ?? [] };
    }
    const deadline = Date.now() + this.config.endTurnTimeoutMs;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, this.config.endTurnPollMs));
      const info = await this.callRuntime('read-state', 'connectionInfo').catch(() => null);
      if (info && typeof info.turn === 'number' && info.turn > before.turn) {
        const after = await this.callRuntime('read-state', 'turnSnapshot');
        this.lastGameMeta = { leader: after.leader, mapSeed: after.mapSeed };
        const diary = await appendDiaryEntry(this.config.diaryDir, after, reflections);
        return { ended: true, before, after, diaryFile: diary.file };
      }
      // Pause if an active narrative/diplomacy screen interrupts turn processing
      if (info?.screenStack?.some((t: string) => /NARRATIVE|DIPLOMACY|AGE_TRANSITION/i.test(t))) {
        const after = await this.callRuntime('read-state', 'turnSnapshot').catch(() => before);
        return { ended: false, interrupted: true, before, after, blockers: after.blockers ?? [] };
      }
    }
    const after = await this.callRuntime('read-state', 'turnSnapshot').catch(() => before);
    return {
      ended: false,
      timedOut: true,
      before,
      after,
      blockers: after.blockers ?? [],
    };
  }

  async listSaves() {
    const savesRoot = resolveSavesRoot();
    const entries: Array<{ path: string; size: number; mtime: string }> = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 3) return;
      const items = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const item of items) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          await walk(full, depth + 1);
        } else if (item.name.endsWith('.Civ7Save')) {
          const st = await fs.stat(full).catch(() => null);
          if (st) {
            entries.push({
              path: formatSavePath(savesRoot, full),
              size: st.size,
              mtime: st.mtime.toISOString(),
            });
          }
        }
      }
    };
    await walk(savesRoot, 0);
    entries.sort((a, b) => b.mtime.localeCompare(a.mtime));
    const root = maskHomePath(savesRoot, os.homedir());
    return { root, saves: entries.slice(0, 60) };
  }

  async captureScreen() {
    if (process.platform !== 'darwin') {
      throw new Error('capture_screen currently supports macOS (screencapture) only.');
    }
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'civ7-mcp-'));
    const tmpFile = path.join(tmpDir, 'screen.png');
    try {
      await execFileAsync('/usr/sbin/screencapture', ['-x', '-t', 'png', tmpFile], {
        timeout: 15_000,
      });
      const data = await fs.readFile(tmpFile);
      return { mimeType: 'image/png' as const, base64: data.toString('base64') };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async runRawJs(code: string) {
    return this.transport.evaluate(code, { awaitPromise: false, timeoutMs: 20_000 });
  }

  async close() {
    await this.transport.close();
  }
}
