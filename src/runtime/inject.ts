import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../util';

export type RuntimeModule =
  | 'read-state'
  | 'queries'
  | 'actions-units'
  | 'actions-cities'
  | 'actions-empire';

const RUNTIME_DIR = path.join(ROOT, 'src/runtime');

const MODULE_META: Record<RuntimeModule, { file: string; exportName: string }> = {
  'read-state': { file: 'read-state.js', exportName: 'READ_HANDLERS' },
  queries: { file: 'queries.js', exportName: 'QUERY_HANDLERS' },
  'actions-units': { file: 'actions-units.js', exportName: 'UNIT_ACTION_HANDLERS' },
  'actions-cities': { file: 'actions-cities.js', exportName: 'CITY_ACTION_HANDLERS' },
  'actions-empire': { file: 'actions-empire.js', exportName: 'EMPIRE_ACTION_HANDLERS' },
};

const fileCache = new Map<string, string>();

function readStripped(fileName: string): string {
  const cached = fileCache.get(fileName);
  if (cached !== undefined) return cached;
  const fullPath = path.join(RUNTIME_DIR, fileName);
  const code = fs.readFileSync(fullPath, 'utf8').replace(/^export /gm, '');
  fileCache.set(fileName, code);
  return code;
}

export function buildRuntimeCall(
  moduleName: RuntimeModule,
  handlerName: string,
  args: Record<string, unknown> = {},
  isAsync = false,
): string {
  const meta = MODULE_META[moduleName];
  const globalsCode = readStripped('globals.js');
  const modCode = readStripped(meta.file);
  const prefix = isAsync ? '(async () => {' : '(() => {';
  const callExpr = isAsync
    ? `await ${meta.exportName}[${JSON.stringify(handlerName)}](g, ${JSON.stringify(args)})`
    : `${meta.exportName}[${JSON.stringify(handlerName)}](g, ${JSON.stringify(args)})`;
  return (
    `${prefix}\n` +
    `${globalsCode}\n` +
    `${modCode}\n` +
    `const g = {};\n` +
    `for (const n of RUNTIME_GLOBALS) { try { g[n] = eval(n); } catch (e) {} }\n` +
    `if (!Object.prototype.hasOwnProperty.call(${meta.exportName}, ${JSON.stringify(handlerName)})) {\n` +
    `  throw new Error('Unknown runtime handler: ' + ${JSON.stringify(moduleName + '.' + handlerName)});\n` +
    `}\n` +
    `const __res = ${callExpr};\n` +
    `return JSON.stringify(__res);\n` +
    `})()`
  );
}

/** Static safety check used by unit tests to ensure read-only runtime files cannot mutate state. */
export const FORBIDDEN_READ_ONLY_PATTERNS = [
  /\.sendRequest\b/,
  /\.sendTurnComplete\b/,
  /\.saveGame\b/,
  /\.loadGame\b/,
  /\.sendWorkingDeal\b/,
  /\.clearWorkingDeal\b/,
  /\.addItemToWorkingDeal\b/,
  /\.forceDeclareWar\b/,
  /\.changeRelationshipLevel\b/,
  /\.purchasePlot\b/,
  /\.unlockTradition\b/,
  /\.startGoldenAge\b/,
];

export function findForbiddenReadOnlyCalls(source: string): string[] {
  return FORBIDDEN_READ_ONLY_PATTERNS
    .filter(rx => rx.test(source))
    .map(rx => rx.source);
}
