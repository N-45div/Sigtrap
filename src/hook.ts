import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { generateBombPuzzle } from './bomb.js';
import { detectTrap, isTestFile, updateHistory, type ToolEvent } from './detector.js';
import { runExplorerBombSession } from './explorer.js';
import { isAllowed, loadConfig, loadMemory, loadSession, recordInterrupt, saveSession, type Config } from './memory.js';
import { runRecoveryBurst } from './recovery.js';
import type { nebiusChat } from './nebius.js';
import { redact } from './provider.js';

type Payload = Record<string, unknown>;
type HookDeps = {
  runRecoveryBurst?: typeof runRecoveryBurst;
  chat?: typeof nebiusChat;
  runExplorerBomb?: typeof runExplorerBombSession;
};

function object(value: unknown): Payload {
  if (typeof value === 'string' && value.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') return parsed as Payload;
    } catch {
      /* ignore non-JSON string */
    }
  }
  return value && typeof value === 'object' ? (value as Payload) : {};
}

function repoSourceContext(cwd: string): string {
  const chunks: string[] = [];
  let budget = 6000;
  try {
    const srcDir = join(cwd, 'src');
    const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(?:ts|tsx|js|mjs|cjs|py|go|rs)$/i.test(entry.name) || entry.name.startsWith('.env'))
        continue;
      const full = join(srcDir, entry.name);
      const info = statSync(full);
      if (info.size > 4096 || budget <= 0) continue;
      const body = readFileSync(full, 'utf8').slice(0, budget);
      budget -= body.length;
      chunks.push(`--- src/${entry.name} ---\n${body}`);
    }
  } catch {
    /* optional context */
  }
  return chunks.join('\n\n');
}

function text(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string');
}

function originalTest(cwd: string, path: string, config: Config): string | undefined {
  if (!isTestFile(relative(cwd, resolve(cwd, path)), config)) return;
  try {
    const file = realpathSync(resolve(cwd, path));
    const local = relative(realpathSync(cwd), file);
    if (isAbsolute(local) || local.startsWith('..') || /(?:^|[\\/])\.env/i.test(local)) return;
    const info = statSync(file);
    if (info.isFile() && info.size <= 256 * 1024) return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function normalize(payload: Payload, cwd: string, config: Config): ToolEvent[] {
  const hookEventName = payload.hook_event_name ?? payload.hookEventName;
  const toolName = text(payload.tool_name, payload.toolName);
  if (!toolName || (hookEventName !== 'PreToolUse' && hookEventName !== 'PostToolUse')) return [];
  const rawInput = payload.tool_input ?? payload.toolInput ?? payload.input;
  const input = object(rawInput);
  const rawResponse = payload.tool_response ?? payload.toolResponse ?? payload.tool_result ?? payload.output;
  const response = object(rawResponse);
  const stdout = text(response.stdout, response.output, rawResponse, payload.stdout);
  const code =
    response.exit_code ??
    response.exitCode ??
    response.returncode ??
    payload.exit_code ??
    payload.exitCode ??
    stdout?.match(/(?:exit(?:ed with)? code|exit_code)[:= ]+(-?\d+)/i)?.[1];
  const event: ToolEvent = {
    hookEventName,
    toolName,
    cwd,
    stderr: redact(text(response.stderr, response.error, payload.stderr) ?? '') || undefined,
    stdout: stdout && redact(stdout),
    exitCode:
      typeof code === 'number' || (typeof code === 'string' && /^-?\d+$/.test(code))
        ? Number(code)
        : response.success === false || payload.is_error === true
          ? 1
          : undefined,
  };
  switch (toolName.toLowerCase()) {
    case 'bash':
    case 'shell':
    case 'shell_command':
    case 'exec_command':
    case 'local_shell':
      return [{ ...event, command: text(input.command, input.cmd, rawInput, payload.command) }];
    case 'apply_patch':
      return [
        {
          ...event,
          patch: text(input.patch, input.command, input.input, rawInput, payload.patch),
          filePath: text(input.file_path, input.path),
        },
      ];
    case 'write':
    case 'edit':
    case 'multiedit': {
      const edits = Array.isArray(input.edits) ? input.edits.map(object) : [input];
      return edits.map((edit) => {
        const filePath = text(edit.file_path, edit.filePath, edit.path, input.file_path, input.filePath, input.path);
        const oldText =
          text(edit.old_string, edit.oldText, edit.oldString, edit.old_text, response.originalFile) ??
          (toolName.toLowerCase() === 'write' && filePath && hookEventName === 'PreToolUse'
            ? originalTest(cwd, filePath, config)
            : undefined);
        return {
          ...event,
          filePath,
          oldText,
          newText: text(edit.new_string, edit.newText, edit.newString, edit.new_text, edit.content),
        };
      });
    }
    default:
      return [];
  }
}

export async function handleHookPayload(rawPayload: unknown, cwd: string, deps: HookDeps = {}) {
  const payload = object(typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload);
  const config = loadConfig(cwd);
  const events = normalize(payload, cwd, config);
  const clean = { exitCode: 0, stdout: null } as const;
  if (!events.length) return clean;
  const id = text(payload.session_id, payload.sessionId, payload.thread_id) || 'default';
  const history = loadSession(cwd, id);
  const save = () => {
    for (const event of events) updateHistory(history, event);
    saveSession(cwd, id, history);
    return clean;
  };
  const candidates = events
    .map((event) => ({ event, signal: detectTrap(event, history, config) }))
    .filter(({ signal }) => signal.tripped);
  if (!candidates.length || config.mode === 'observe') return save();
  const memory = loadMemory(cwd);
  const candidate = candidates.find(({ signal }) => !isAllowed(memory, signal.fingerprint));
  if (!candidate) return save();
  const { event, signal } = candidate;
  const repoContext =
    signal.kind === 'SCOPE_DRIFT' || signal.kind === 'UNSAFE_EXEC' ? '' : repoSourceContext(cwd);
  const priorHint = memory.traps[signal.fingerprint]?.hint;
  const context = [priorHint, repoContext].filter(Boolean).join('\n\n') || undefined;

  // Wildcard mode: opt-in SIGTRAP_BOMB=1 turns Windows File Explorer into an OpenUI bomb-defusal game!
  if (
    process.env.SIGTRAP_BOMB === '1' &&
    event.hookEventName === 'PreToolUse' &&
    config.mode === 'block'
  ) {
    const gen = await generateBombPuzzle(
      { event, signal, history, context, model: config.model },
      { chat: deps.chat },
    );
    if (gen.puzzle) {
      const runBomb = deps.runExplorerBomb ?? runExplorerBombSession;
      const result = await runBomb({
        puzzle: gen.puzzle,
        openuiLang: gen.openuiLang,
        openExplorer: true,
        sound: process.env.SIGTRAP_BOMB_SOUND === '1',
      });
      const fixWire = gen.puzzle.wires.find((w) => w.action === 'FIX');
      const message = redact(
        [
          `SIGTRAP BOMB SQUAD [${signal.fingerprint}] ${result.resolution.summary}`,
          fixWire && `Root cause / recovery:\n${fixWire.label} — ${fixWire.clue}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          hookSpecificOutput: {
            hookEventName: event.hookEventName,
            permissionDecision: 'deny',
            permissionDecisionReason: message,
          },
        }),
      };
    }
  }

  const recover = deps.runRecoveryBurst ?? runRecoveryBurst;
  const recovery = await recover(
    { event, signal, history, provider: config.provider, model: config.model, context },
    { chat: deps.chat },
  );
  const { verdict, rootCausePatch, regressionLock } = recovery;
  const allowed = verdict?.decision === 'allow';
  const blocked = !allowed && event.hookEventName === 'PreToolUse' && config.mode === 'block';
  recordInterrupt(cwd, { signal, blocked, recovery });
  if (!blocked) save();
  if (allowed) return clean;
  const message = redact(
    [
      `SIGTRAP ${blocked ? 'interrupt' : 'steering'} [${signal.fingerprint}] ${verdict?.why || signal.evidence.join('; ')}`,
      rootCausePatch && `Root cause / recovery:\n${rootCausePatch}`,
      blocked && regressionLock && `Regression invariant:\n${regressionLock}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  const hookSpecificOutput = blocked
    ? { hookEventName: event.hookEventName, permissionDecision: 'deny', permissionDecisionReason: message }
    : { hookEventName: event.hookEventName, additionalContext: message };
  return { exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput }) };
}
