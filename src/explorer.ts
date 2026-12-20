import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  countdownFilename,
  evaluateBombCut,
  hostageFilename,
  type BombPuzzle,
  type BombResolution,
  type WireColor,
} from './bomb.js';

export const CUT_FOLDER_NAME = '✂ CUT HERE';

export interface ExplorerBombOptions {
  puzzle: BombPuzzle;
  openuiLang?: string;
  baseDir?: string;
  openExplorer?: boolean;
  sound?: boolean;
  pollIntervalMs?: number;
  tickIntervalMs?: number;
  onReady?: (paths: { sessionDir: string; defuseDir: string; cutDir: string }) => void;
  onTick?: (remainingSeconds: number) => void;
}

export interface ExplorerBombResult {
  sessionDir: string;
  defuseDir: string;
  cutDir: string;
  remainingSeconds: number;
  resolution: BombResolution;
}

function playBeep(urgent: boolean): void {
  if (process.platform !== 'win32') return;
  const freq = urgent ? 1320 : 880;
  const ms = urgent ? 85 : 55;
  try {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `[console]::beep(${freq},${ms})`],
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.unref();
  } catch {
    /* optional sound */
  }
}

function launchFileExplorer(dir: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [dir], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch {
    /* headless fallback */
  }
}

function wireFileBody(puzzle: BombPuzzle, color: WireColor): string {
  const wire = puzzle.wires.find((w) => w.color === color)!;
  return [
    `SIGTRAP WIRE — ${wire.color.toUpperCase()}`,
    '==========================================',
    `Action label: ${wire.label}`,
    '',
    `Forensic clue: ${wire.clue}`,
    '',
    `Trap detected: ${puzzle.trap} (${puzzle.fingerprint})`,
    `Hostage:       ${puzzle.hostage}`,
    '',
    `HOW TO DEFUSE: Drag the ONE offending wire file into "${CUT_FOLDER_NAME}" before the timer hits 00-00.`,
    '',
  ].join('\n');
}

function hostageFileBody(puzzle: BombPuzzle): string {
  return [
    `HOSTAGE FILE: ${puzzle.hostage}`,
    '==========================================',
    `Intercepted trap: ${puzzle.trap}`,
    `Fingerprint:      ${puzzle.fingerprint}`,
    '',
    `What the AI agent tried to do:`,
    `  ${puzzle.brief}`,
    '',
    `Drag the offending wire file into "${CUT_FOLDER_NAME}" to sever the trap!`,
    '',
  ].join('\n');
}

/**
 * Materializes a validated @openuidev/lang-core Bomb puzzle directly as real OS files
 * inside Windows File Explorer, ticks the countdown filename every second, watches for
 * the user dragging a wire file into "✂ CUT HERE", and transforms the folder on resolution.
 */
export async function runExplorerBombSession(
  options: ExplorerBombOptions,
): Promise<ExplorerBombResult> {
  const {
    puzzle,
    openuiLang = '',
    baseDir = tmpdir(),
    openExplorer = true,
    sound = false,
    pollIntervalMs = 150,
    tickIntervalMs = 1000,
    onReady,
    onTick,
  } = options;

  const sessionId = randomBytes(4).toString('hex');
  const sessionDir = join(baseDir, `sigtrap-bomb-${sessionId}`);
  const defuseDir = join(sessionDir, 'DEFUSE ME');
  const cutDir = join(defuseDir, CUT_FOLDER_NAME);

  await mkdir(cutDir, { recursive: true });

  // Materialize all 3 wire files, hostage file, and initial countdown file
  const wireByFilename = new Map<string, WireColor>();
  for (const wire of puzzle.wires) {
    wireByFilename.set(wire.filename, wire.color);
    await writeFile(join(defuseDir, wire.filename), wireFileBody(puzzle, wire.color), 'utf8');
  }
  const hostageFile = hostageFilename(puzzle.hostage);
  await writeFile(join(defuseDir, hostageFile), hostageFileBody(puzzle), 'utf8');

  let remaining = Math.max(1, Math.floor(puzzle.seconds));
  let currentCountdownFile = countdownFilename(remaining);
  await writeFile(
    join(defuseDir, currentCountdownFile),
    `SIGTRAP COUNTDOWN: ${remaining}s remaining.\nDrag the offending wire into "${CUT_FOLDER_NAME}".\n`,
    'utf8',
  );

  if (openExplorer) launchFileExplorer(defuseDir);
  onReady?.({ sessionDir, defuseDir, cutDir });

  const startedAt = Date.now();
  let lastTickStep = 0;
  let cutColor: WireColor | null = null;

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  while (true) {
    // 1. Check if user dragged/copied any wire file into "✂ CUT HERE"
    try {
      const cutEntries = await readdir(cutDir);
      for (const entry of cutEntries) {
        const matched = wireByFilename.get(entry);
        if (matched) {
          cutColor = matched;
          break;
        }
      }
    } catch {
      /* folder briefly locked by Explorer */
    }
    if (cutColor) break;

    // 2. Also treat deleting a wire file directly from DEFUSE ME as cutting that wire
    try {
      const rootEntries = new Set(await readdir(defuseDir));
      for (const [filename, color] of wireByFilename.entries()) {
        if (!rootEntries.has(filename)) {
          cutColor = color;
          break;
        }
      }
    } catch {
      /* ignore transient read errors */
    }
    if (cutColor) break;

    // 3. Advance countdown filename once per tickIntervalMs
    const elapsedSteps = Math.floor((Date.now() - startedAt) / tickIntervalMs);
    if (elapsedSteps > lastTickStep) {
      lastTickStep = elapsedSteps;
      remaining = Math.max(0, puzzle.seconds - elapsedSteps);
      const nextCountdownFile = countdownFilename(remaining);
      if (nextCountdownFile !== currentCountdownFile) {
        try {
          await rename(join(defuseDir, currentCountdownFile), join(defuseDir, nextCountdownFile));
          currentCountdownFile = nextCountdownFile;
        } catch {
          /* Explorer might briefly hold handle; retry next tick */
        }
      }
      onTick?.(remaining);
      if (sound && remaining > 0) playBeep(remaining <= 5);
      if (remaining <= 0) break;
    }

    await sleep(pollIntervalMs);
  }

  // Transform folder contents in-place so the open File Explorer window visibly morphs!
  const resolution = evaluateBombCut(puzzle, cutColor, openuiLang);
  for (const wire of puzzle.wires) {
    await rm(join(defuseDir, wire.filename), { force: true }).catch(() => {});
    await rm(join(cutDir, wire.filename), { force: true }).catch(() => {});
  }
  await rm(join(defuseDir, currentCountdownFile), { force: true }).catch(() => {});
  await rm(join(defuseDir, hostageFile), { force: true }).catch(() => {});
  await rm(cutDir, { recursive: true, force: true }).catch(() => {});

  for (const outFile of resolution.files) {
    await writeFile(join(defuseDir, outFile.name), outFile.content, 'utf8');
  }

  return {
    sessionDir,
    defuseDir,
    cutDir,
    remainingSeconds: remaining,
    resolution,
  };
}
