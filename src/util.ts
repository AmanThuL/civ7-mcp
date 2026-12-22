import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const ROOT = path.resolve(__dirname, '..');

/** Writes JSON atomically via temp file + rename so readers never observe partial writes. */
export async function writeJson(p: string, value: unknown) {
  const temp = `${p}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(value, null, 2) + '\n');
  await fs.rename(temp, p);
}
