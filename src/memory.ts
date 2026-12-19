import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultProtectedGlobs, defaultTestGlobs, type SessionHistory, type TrapSignal } from './detector.js';
import type { Provider } from './nebius.js';
import type { RecoveryResult } from './recovery.js';
import { redact } from './provider.js';

export interface Config {
  mode: 'block' | 'warn' | 'observe';
  protectedGlobs: string[];
  testGlobs: string[];
  provider?: Provider;
  model?: string;
}

interface InterruptEntry {
  signal: TrapSignal;
  blocked: boolean;
  recovery: RecoveryResult;
}

export interface Memory {
  allows: Record<string, { reason: string; at: string }>;
  traps: Record<string, { trapKind: TrapSignal['kind']; fileGlob: string; hits: number; hint: string }>;
  bursts: Array<
    Pick<RecoveryResult, 'lanes' | 'stats' | 'provider'> & {
      fingerprint: string;
      at: string;
      decision: 'interrupt' | 'allow' | 'unavailable';
      blocked: boolean;
    }
  >;
  stats: {
    interrupts: number;
    trapsBlocked: number;
    estimatedTurnsSaved: number;
    estimatedTokensSaved: number;
    totalOutputTokens: number;
    measuredBursts: number;
    avgAggDecodeTokPerSec: number | null;
  };
}

export function readJson<Type>(path: string, fallback: Type): Type {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  renameSync(temp, path);
}

export function loadConfig(cwd: string): Config {
  const config = readJson<Partial<Config>>(join(cwd, '.sigtrap/config.json'), {});
  return { mode: 'block', testGlobs: defaultTestGlobs, protectedGlobs: defaultProtectedGlobs, ...config };
}

export function loadMemory(cwd: string): Memory {
  const memory = readJson<Partial<Memory>>(join(cwd, '.sigtrap/memory.json'), {});
  return {
    allows: {},
    traps: {},
    bursts: [],
    ...memory,
    stats: {
      interrupts: 0,
      trapsBlocked: 0,
      estimatedTurnsSaved: 0,
      estimatedTokensSaved: 0,
      totalOutputTokens: 0,
      measuredBursts: 0,
      avgAggDecodeTokPerSec: null,
      ...memory.stats,
    },
  };
}

export function saveMemory(cwd: string, mem: Memory): void {
  writeJson(join(cwd, '.sigtrap/memory.json'), mem);
}

export function recordInterrupt(cwd: string, { signal, blocked, recovery }: InterruptEntry): void {
  const mem = loadMemory(cwd);
  const { fingerprint, kind, matchedFiles } = signal;
  const { stats, lanes, provider, verdict } = recovery;
  const decision = verdict?.decision ?? 'unavailable';
  mem.bursts.push({
    fingerprint,
    at: new Date().toISOString(),
    decision,
    blocked,
    provider,
    stats,
    lanes: lanes.map((lane) => ({ ...lane, error: lane.error ? 'Request failed' : null })),
  });
  mem.bursts = mem.bursts.slice(-20);
  const totals = mem.stats;
  for (const lane of lanes) totals.totalOutputTokens += lane.outputTokens ?? 0;
  if (stats.aggDecodeTokPerSec !== null) {
    const previous = (totals.avgAggDecodeTokPerSec ?? 0) * totals.measuredBursts;
    totals.measuredBursts++;
    totals.avgAggDecodeTokPerSec = (previous + stats.aggDecodeTokPerSec) / totals.measuredBursts;
  }
  if (decision !== 'allow') {
    totals.interrupts++;
    const hits = (mem.traps[fingerprint]?.hits ?? 0) + 1;
    mem.traps[fingerprint] = {
      trapKind: kind,
      fileGlob: matchedFiles.join(', '),
      hits,
      hint: redact(verdict?.why || signal.evidence.join('; ')).split('\n')[0]!.slice(0, 200),
    };
    if (blocked) {
      totals.trapsBlocked++;
      totals.estimatedTurnsSaved++;
      totals.estimatedTokensSaved +=
        lanes.find((lane) => lane.lane === 'root-cause-patch')?.outputTokens ?? 0;
    }
  }
  saveMemory(cwd, mem);
}

export function allowFingerprint(cwd: string, fp: string, reason = ''): void {
  const mem = loadMemory(cwd);
  mem.allows = { ...mem.allows, [fp]: { reason: redact(reason), at: new Date().toISOString() } };
  saveMemory(cwd, mem);
}

export function isAllowed(mem: Memory, fp: string): boolean {
  return Object.hasOwn(mem.allows, fp);
}

function sessionPath(cwd: string, id: string): string {
  return join(cwd, '.sigtrap', `session-${encodeURIComponent(id).slice(0, 160)}.json`);
}

export function loadSession(cwd: string, id: string): SessionHistory {
  return readJson(sessionPath(cwd, id), {});
}

export function saveSession(cwd: string, id: string, history: SessionHistory): void {
  writeJson(sessionPath(cwd, id), history);
}
