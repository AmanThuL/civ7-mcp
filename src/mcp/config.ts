import os from 'node:os';
import path from 'node:path';
import type { TransportMode } from '../transport/types';

export type McpConfig = {
  transport: TransportMode;
  host: string;
  cdpPort: number;
  tunerPort: number;
  readOnly: boolean;
  enableScreenshot: boolean;
  enableRawJs: boolean;
  diaryDir: string;
  endTurnTimeoutMs: number;
  endTurnPollMs: number;
};

function envBool(val: string | undefined): boolean {
  if (!val) return false;
  return /^(1|true|yes|on)$/i.test(val.trim());
}

function envPort(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const n = Number(val);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const modeRaw = (env.CIV7_MCP_TRANSPORT ?? 'auto').toLowerCase();
  const transport: TransportMode =
    modeRaw === 'cdp' || modeRaw === 'tuner' ? modeRaw : 'auto';
  return {
    transport,
    host: env.CIV7_MCP_HOST?.trim() || '127.0.0.1',
    cdpPort: envPort(env.CIV7_MCP_CDP_PORT, 9444),
    tunerPort: envPort(env.CIV7_MCP_TUNER_PORT, 4318),
    readOnly: envBool(env.CIV7_MCP_READ_ONLY),
    enableScreenshot: envBool(env.CIV7_MCP_ENABLE_SCREENSHOT),
    enableRawJs: envBool(env.CIV7_MCP_ENABLE_RAW_JS),
    diaryDir: env.CIV7_MCP_DIARY_DIR?.trim() || path.join(os.homedir(), '.civ7-mcp', 'diary'),
    endTurnTimeoutMs: Number(env.CIV7_MCP_END_TURN_TIMEOUT_MS) || 60_000,
    endTurnPollMs: Number(env.CIV7_MCP_END_TURN_POLL_MS) || 500,
  };
}
