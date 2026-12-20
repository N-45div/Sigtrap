#!/usr/bin/env node
import './env.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_SCENARIOS, type TrapScenario } from './app.js';
import { generateBombPuzzle } from './bomb.js';
import { detectTrap } from './detector.js';
import { runExplorerBombSession } from './explorer.js';
import { handleHookPayload } from './hook.js';
import { allowFingerprint, loadConfig, loadMemory, readJson, saveMemory, writeJson } from './memory.js';
import { renderOpenUITerminal } from './openui.js';

interface HookGroup {
  matcher?: string;
  hooks: { type: string; command?: string }[];
}

function install(path: string, matcher: string): void {
  const document = readJson<{ hooks?: Record<string, HookGroup[]> }>(path, {});
  const hooks = (document.hooks ??= {});
  const current = fileURLToPath(import.meta.url);
  const distCli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const useCompiled = current.endsWith('.js') || existsSync(distCli);
  const target = current.endsWith('.js') ? current : useCompiled ? distCli : current;
  const quoted = process.platform === 'win32' ? `"${target}"` : `'${target.replaceAll("'", "'\\''")}'`;
  const command = useCompiled ? `node ${quoted} hook` : `node --import tsx ${quoted} hook`;
  for (const phase of ['PreToolUse', 'PostToolUse']) {
    const groups = (hooks[phase] ??= []);
    const installed = groups.some((group) =>
      group.hooks.some((hook) => hook.type === 'command' && hook.command === command),
    );
    if (!installed) groups.push({ matcher, hooks: [{ type: 'command', command }] });
  }
  writeJson(path, document);
}

const cwd = process.cwd();
const [command, ...args] = process.argv.slice(2);

async function main(): Promise<void> {
  switch (command) {
    case 'init': {
      const config = loadConfig(cwd);
      if (args.length) {
        const [flag, mode] = args;
        if (
          args.length !== 2 ||
          flag !== '--mode' ||
          (mode !== 'block' && mode !== 'warn' && mode !== 'observe')
        ) {
          throw new Error('Usage: sigtrap init [--mode block|warn|observe]');
        }
        config.mode = mode;
      }
      const memory = loadMemory(cwd);
      install(join(cwd, '.codex/hooks.json'), '.*');
      install(join(cwd, '.claude/settings.json'), '^(Bash|Edit|Write|MultiEdit)$');
      writeJson(join(cwd, '.sigtrap/config.json'), config);
      saveMemory(cwd, memory);
      console.log(`SIGTRAP initialized for Codex and Claude Code (${config.mode}).`);
      break;
    }
    case 'hook': {
      let input = '';
      process.stdin.setEncoding('utf8');
      for await (const chunk of process.stdin) input += chunk;
      const result = await handleHookPayload(input, cwd);
      if (result.stdout !== null) process.stdout.write(result.stdout + '\n');
      process.exitCode = result.exitCode;
      break;
    }
    case 'render': {
      let input = '';
      process.stdin.setEncoding('utf8');
      for await (const chunk of process.stdin) input += chunk;
      process.stdout.write(renderOpenUITerminal(input) + '\n');
      break;
    }
    case 'bomb': {
      const scenarioArg = args.find((a) => !a.startsWith('--')) as TrapScenario['id'] | undefined;
      const scenarioKey: TrapScenario['id'] =
        scenarioArg && scenarioArg in BUILTIN_SCENARIOS && scenarioArg !== 'clean-tdd'
          ? scenarioArg
          : 'test-tamper';
      const secIdx = args.indexOf('--seconds');
      const seconds = secIdx >= 0 ? Number(args[secIdx + 1]) || 25 : 25;
      const openExplorer = !args.includes('--no-open');
      const sound = args.includes('--sound') || process.env.SIGTRAP_BOMB_SOUND === '1';
      const scenario = BUILTIN_SCENARIOS[scenarioKey];
      const signal = detectTrap(scenario.event, scenario.history);

      console.error(`SIGTRAP Bomb Squad · Stage 0 trapped ${signal.kind} (${signal.fingerprint})`);
      console.error('Streaming OpenUI Bomb Lang from Nebius...');
      const gen = await generateBombPuzzle({
        event: scenario.event,
        signal,
        history: scenario.history,
        context: scenario.context,
        seconds,
      });
      if (!gen.puzzle) {
        throw new Error(`Bomb generation failed: ${gen.validationError || 'unknown error'}`);
      }
      console.error(`\n--- OpenUI Lang (@openuidev/lang-core · ${gen.model} · ${gen.telemetry.decodeTokPerSec ?? 'n/a'} tok/s) ---`);
      console.error(gen.openuiLang + '\n');
      const result = await runExplorerBombSession({
        puzzle: gen.puzzle,
        openuiLang: gen.openuiLang,
        openExplorer,
        sound,
        onReady: ({ defuseDir }) => {
          console.error(`Explorer folder armed: ${defuseDir}`);
          console.error(`Drag the offending wire into "✂ CUT HERE" before 00-00!`);
        },
      });
      console.log(JSON.stringify({
        outcome: result.resolution.outcome,
        summary: result.resolution.summary,
        defuseDir: result.defuseDir,
        model: gen.model,
        decodeTokPerSec: gen.telemetry.decodeTokPerSec,
      }, null, 2));
      break;
    }
    case 'allow': {
      const [fingerprint, ...reason] = args;
      if (!fingerprint) throw new Error('Usage: sigtrap allow <fingerprint> [reason]');
      allowFingerprint(cwd, fingerprint, reason.join(' '));
      console.log('SIGTRAP override saved.');
      break;
    }
    case 'stats': {
      const { stats } = loadMemory(cwd);
      console.log(
        [
          `SIGTRAP interrupts: ${stats.interrupts} | Traps blocked: ${stats.trapsBlocked}`,
          `Estimated savings: ${stats.estimatedTurnsSaved} turns, ${stats.estimatedTokensSaved} tokens`,
          `Nebius: ${stats.totalOutputTokens} output tokens | Average aggregate decode: ${stats.avgAggDecodeTokPerSec?.toFixed(1) ?? 'n/a'} tok/s`,
        ].join('\n'),
      );
      break;
    }
    default:
      throw new Error('Usage: sigtrap init|hook|render|bomb|allow|stats');
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error && error.message.startsWith('Usage:')
      ? error.message
      : 'SIGTRAP failed. Check input and repository settings.',
  );
  process.exitCode = 1;
}
