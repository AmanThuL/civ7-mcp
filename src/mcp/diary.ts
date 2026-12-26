import fs from 'node:fs/promises';
import path from 'node:path';

export type DiaryReflections = {
  tactical?: string;
  strategic?: string;
  planning?: string;
  hypothesis?: string;
};

export type DiaryEntry = {
  v: 1;
  savedAt: string;
  turn: number;
  age: string | null;
  leader: string | null;
  civilization: string | null;
  mapSeed: number | string | null;
  gold: number | null;
  influence: number | null;
  netYields: Record<string, number | null>;
  settlements: number;
  settlementCap: number | null;
  exploredPct: number;
  agePoints: number | null;
  ageMax: number | null;
  tech: string | null;
  civic: string | null;
  legacyScores: Record<string, number>;
  reflections: DiaryReflections;
};

const MAX_REFLECTION_LEN = 4000;

function cleanReflection(value: string): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= MAX_REFLECTION_LEN) return cleaned;
  let cut = cleaned.slice(0, MAX_REFLECTION_LEN);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut;
}

const slug = (s: unknown) => String(s ?? 'unknown').replace(/[^\p{L}\p{N}_-]/gu, '-');

export function diaryFilePath(dir: string, leader: unknown, mapSeed: unknown): string {
  return path.join(dir, `diary_${slug(leader)}_${slug(mapSeed)}.jsonl`);
}

export async function appendDiaryEntry(
  dir: string,
  snap: any,
  reflections: DiaryReflections = {},
): Promise<{ file: string; entry: DiaryEntry }> {
  await fs.mkdir(dir, { recursive: true });
  const file = diaryFilePath(dir, snap.leader, snap.mapSeed ?? 'noseed');
  const entry: DiaryEntry = {
    v: 1,
    savedAt: new Date().toISOString(),
    turn: snap.turn,
    age: snap.age ?? null,
    leader: snap.leader ?? null,
    civilization: snap.civilization ?? null,
    mapSeed: snap.mapSeed ?? null,
    gold: snap.gold ?? null,
    influence: snap.influence ?? null,
    netYields: snap.netYields ?? {},
    settlements: snap.settlements ?? (snap.cities?.length ?? 0),
    settlementCap: snap.settlementCap ?? null,
    exploredPct: snap.exploredPct ?? 0,
    agePoints: snap.agePoints ?? null,
    ageMax: snap.ageMax ?? null,
    tech: snap.tech ?? null,
    civic: snap.civic ?? null,
    legacyScores: snap.legacyScores ?? {},
    reflections: Object.fromEntries(
      Object.entries(reflections)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0)
        .map(([k, v]) => [k, cleanReflection(v)])
        .filter(([, v]) => v.length > 0),
    ),
  };
  await fs.appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8');
  return { file, entry };
}

export async function readDiaryEntries(
  dir: string,
  opts: { leader?: string; mapSeed?: string | number | null; lastN?: number; turn?: number; fromTurn?: number; toTurn?: number } = {},
): Promise<DiaryEntry[]> {
  let file: string | null = null;
  if (opts.leader) {
    file = diaryFilePath(dir, opts.leader, opts.mapSeed ?? 'noseed');
  } else {
    const files = (await fs.readdir(dir).catch(() => [] as string[]))
      .filter(f => f.startsWith('diary_') && f.endsWith('.jsonl'));
    if (!files.length) return [];
    const stats = await Promise.all(files.map(async f => ({ f, mtime: (await fs.stat(path.join(dir, f))).mtimeMs })));
    stats.sort((a, b) => b.mtime - a.mtime);
    file = path.join(dir, stats[0].f);
  }
  const raw = await fs.readFile(file, 'utf8').catch(() => '');
  if (!raw.trim()) return [];
  let entries: DiaryEntry[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line) as DiaryEntry);
    } catch {
      // Skip malformed line
    }
  }
  if (opts.turn !== undefined) entries = entries.filter(e => e.turn === opts.turn);
  if (opts.fromTurn !== undefined) entries = entries.filter(e => e.turn >= opts.fromTurn!);
  if (opts.toTurn !== undefined) entries = entries.filter(e => e.turn <= opts.toTurn!);
  const n = opts.lastN ?? 5;
  if (n > 0 && opts.turn === undefined && opts.fromTurn === undefined && opts.toTurn === undefined) {
    entries = entries.slice(-n);
  }
  return entries;
}

export function formatDiaryEntries(entries: DiaryEntry[]): string {
  if (!entries.length) return '# Turn Diary\n- No diary entries recorded yet.';
  const lines = ['# Turn Diary'];
  for (const e of entries) {
    lines.push(`\n## Turn ${e.turn} (${e.age ?? '?'})`);
    lines.push(`- Gold: ${e.gold ?? '?'} | Influence: ${e.influence ?? '?'} | Settlements: ${e.settlements}/${e.settlementCap ?? '?'} | Explored: ${e.exploredPct}% | Age: ${e.agePoints ?? '?'}/${e.ageMax ?? '?'}`);
    lines.push(`- Tech: ${e.tech ?? 'none'} | Civic: ${e.civic ?? 'none'}`);
    for (const [k, v] of Object.entries(e.reflections ?? {})) {
      if (typeof v !== 'string') continue;
      const cleaned = cleanReflection(v);
      if (cleaned) lines.push(`- ${k}: ${cleaned}`);
    }
  }
  return lines.join('\n');
}
