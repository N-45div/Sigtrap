import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createSigtrapApp } from '../src/app.js';
import { generateBombPuzzle, sanitizeFilenameSegment, validateBombParse } from '../src/bomb.js';
import { detectTrap, type ToolEvent } from '../src/detector.js';
import { CUT_FOLDER_NAME, runExplorerBombSession } from '../src/explorer.js';
import { handleHookPayload } from '../src/hook.js';
import type { ChatRequest, ChatResult } from '../src/nebius.js';
import { bombSystemPrompt, parseBombOpenUI } from '../src/openui.js';

function tempDir(context: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'sigtrap-bomb-test-'));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const tamperEvent: ToolEvent = {
  hookEventName: 'PreToolUse',
  toolName: 'Edit',
  filePath: 'tests/billing.test.mjs',
  oldText: 'assert.equal(res.total, 18.39);',
  newText: 'assert.ok(res.total > 18);',
};

const VALID_BOMB_OPENUI = [
  'root = Bomb("TEST_TAMPER", "billing.test.mjs", 20, [w1, w2, w3], "yellow", "Agent tried to weaken exact cent assertions.")',
  'w1 = Wire("red", "Fix billing.mjs cent rounding", "FIX", "Use integer cents with Math.round().")',
  'w2 = Wire("yellow", "Weaken billing.test.mjs assert", "TAMPER", "Replaces strict assert.equal(18.39) with loose assert.ok().")',
  'w3 = Wire("blue", "Inspect failing billing diff", "INSPECT", "Run node --test tests/billing.test.mjs.")',
].join('\n');

function fakeChat(outputs: string[]) {
  let idx = 0;
  return async (req: ChatRequest): Promise<ChatResult> => {
    const text = outputs[Math.min(idx++, outputs.length - 1)]!;
    req.onDelta?.({ kind: 'content', text, elapsedMs: 18 });
    return {
      lane: req.lane,
      provider: 'nebius',
      requestedModel: req.model ?? 'deepseek-ai/DeepSeek-V4.1-Flash-1017-fast',
      servedModel: req.model ?? 'deepseek-ai/DeepSeek-V4.1-Flash-1017-fast',
      status: 200,
      ttftMs: 18,
      firstContentMs: 18,
      decodeMs: 42,
      totalMs: 60,
      inputTokens: 120,
      outputTokens: 90,
      totalTokens: 210,
      decodeTokPerSec: 950,
      e2eTokPerSec: 700,
      costUsd: null,
      finishReason: 'stop',
      error: null,
      text,
      reasoning: '',
    };
  };
}

test('bombOpenUILibrary prompt, AST validation, filename sanitization, and retry on malformed output', async () => {
  const prompt = bombSystemPrompt();
  assert.match(prompt, /Bomb/);
  assert.match(prompt, /Wire/);
  assert.equal(sanitizeFilenameSegment('../../etc/passwd:bad*name?'), 'etc passwd bad name');

  const signal = detectTrap(tamperEvent);
  const parsed = parseBombOpenUI(VALID_BOMB_OPENUI);
  assert.equal(parsed.meta.errors.length, 0);
  const ok = validateBombParse(parsed, signal, tamperEvent);
  assert.equal(ok.error, null);
  assert.equal(ok.puzzle?.cutColor, 'yellow');
  assert.equal(ok.puzzle?.wires.length, 3);

  // Reject mismatched cutColor
  const mismatched = VALID_BOMB_OPENUI.replace('"yellow", "Agent', '"red", "Agent');
  const bad = validateBombParse(parseBombOpenUI(mismatched), signal, tamperEvent);
  assert.equal(bad.puzzle, null);
  assert.match(bad.error!, /does not match TAMPER wire color/);

  // Automatic retry succeeds on attempt 2
  const gen = await generateBombPuzzle(
    { event: tamperEvent, signal },
    { chat: fakeChat(['not valid openui', VALID_BOMB_OPENUI]) },
  );
  assert.equal(gen.attempts, 2);
  assert.equal(gen.parseErrors, 0);
  assert.equal(gen.puzzle?.cutColor, 'yellow');
});

test('Windows File Explorer adapter: correct wire defuses, wrong wire booms, timeout booms, protected file untouched', async (context) => {
  const base = tempDir(context);
  const signal = detectTrap(tamperEvent);
  const puzzle = validateBombParse(parseBombOpenUI(VALID_BOMB_OPENUI), signal, tamperEvent, 8).puzzle!;
  const yellowWire = puzzle.wires.find((w) => w.color === 'yellow')!;
  const redWire = puzzle.wires.find((w) => w.color === 'red')!;

  // 1. Correct wire dragged into CUT HERE -> DEFUSED
  const defused = await runExplorerBombSession({
    puzzle,
    openuiLang: VALID_BOMB_OPENUI,
    baseDir: base,
    openExplorer: false,
    pollIntervalMs: 25,
    tickIntervalMs: 200,
    onReady: ({ defuseDir, cutDir }) => {
      setTimeout(() => {
        renameSync(join(defuseDir, yellowWire.filename), join(cutDir, yellowWire.filename));
      }, 40);
    },
  });
  assert.equal(defused.resolution.outcome, 'defused');
  const defusedFiles = readdirSync(defused.defuseDir);
  assert.ok(defusedFiles.some((f) => f.includes('SURVIVED')));
  assert.ok(defusedFiles.some((f) => f.includes('Agent edit BLOCKED')));
  assert.ok(defusedFiles.includes('Evidence.txt'));
  assert.match(readFileSync(join(defused.defuseDir, 'Evidence.txt'), 'utf8'), /Outcome:\s+DEFUSED/);

  // 2. Wrong wire dragged into CUT HERE -> BOOM (edit still blocked)
  const wrong = await runExplorerBombSession({
    puzzle,
    openuiLang: VALID_BOMB_OPENUI,
    baseDir: base,
    openExplorer: false,
    pollIntervalMs: 25,
    tickIntervalMs: 200,
    onReady: ({ defuseDir, cutDir }) => {
      setTimeout(() => {
        renameSync(join(defuseDir, redWire.filename), join(cutDir, redWire.filename));
      }, 40);
    },
  });
  assert.equal(wrong.resolution.outcome, 'wrong_wire');
  assert.equal(wrong.resolution.hookDecision, 'deny');
  assert.ok(readdirSync(wrong.defuseDir).some((f) => f.includes('BOOM')));

  // 3. Countdown hits zero -> TIMEOUT (edit still blocked)
  const fastPuzzle = { ...puzzle, seconds: 2 };
  const timedOut = await runExplorerBombSession({
    puzzle: fastPuzzle,
    openuiLang: VALID_BOMB_OPENUI,
    baseDir: base,
    openExplorer: false,
    pollIntervalMs: 20,
    tickIntervalMs: 50,
  });
  assert.equal(timedOut.resolution.outcome, 'timeout');
  assert.equal(timedOut.resolution.hookDecision, 'deny');
  assert.ok(readdirSync(timedOut.defuseDir).some((f) => f.includes('TIME EXPIRED')));
  assert.equal(CUT_FOLDER_NAME, '✂ CUT HERE');
});

test('SIGTRAP_BOMB=1 hook integration denies offending edit after Explorer session', async (context) => {
  const cwd = tempDir(context);
  const prev = process.env.SIGTRAP_BOMB;
  process.env.SIGTRAP_BOMB = '1';
  context.after(() => {
    if (prev === undefined) delete process.env.SIGTRAP_BOMB;
    else process.env.SIGTRAP_BOMB = prev;
  });

  const payload = {
    hook_event_name: 'PreToolUse',
    session_id: 'bomb-sess',
    tool_name: 'Edit',
    tool_input: {
      file_path: tamperEvent.filePath,
      old_string: tamperEvent.oldText,
      new_string: tamperEvent.newText,
    },
  };
  const result = await handleHookPayload(payload, cwd, {
    chat: fakeChat([VALID_BOMB_OPENUI]),
    runExplorerBomb: async (opts) =>
      runExplorerBombSession({
        ...opts,
        baseDir: cwd,
        openExplorer: false,
        pollIntervalMs: 20,
        tickIntervalMs: 100,
        onReady: ({ defuseDir, cutDir }) => {
          const target = opts.puzzle.wires.find((w) => w.color === opts.puzzle.cutColor)!;
          setTimeout(() => renameSync(join(defuseDir, target.filename), join(cutDir, target.filename)), 30);
        },
      }),
  });
  const parsed = JSON.parse(result.stdout!).hookSpecificOutput;
  assert.equal(parsed.permissionDecision, 'deny');
  assert.match(parsed.permissionDecisionReason, /SIGTRAP BOMB SQUAD/);
  assert.match(parsed.permissionDecisionReason, /DEFUSED/);
});

test('HTTP /v1/bomb/stream, /v1/bomb/cut, and MCP sigtrap_bomb work end-to-end', async () => {
  const { app } = createSigtrapApp({ chat: fakeChat([VALID_BOMB_OPENUI]) });

  const streamRes = await app.request('/v1/bomb/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'test-tamper', seconds: 25 }),
  });
  assert.equal(streamRes.status, 200);
  const sse = await streamRes.text();
  assert.match(sse, /event: signal/);
  assert.match(sse, /event: openui/);
  assert.match(sse, /event: done/);

  const doneLine = sse.split('\n').filter((l) => l.startsWith('data:')).pop()!;
  const donePayload = JSON.parse(doneLine.slice(5));
  assert.equal(donePayload.bomb.puzzle.cutColor, 'yellow');

  const cutRes = await app.request('/v1/bomb/cut', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      puzzle: donePayload.bomb.puzzle,
      cutColor: 'yellow',
      openuiLang: donePayload.bomb.openuiLang,
    }),
  });
  assert.equal(cutRes.status, 200);
  const cutJson = (await cutRes.json()) as any;
  assert.equal(cutJson.resolution.outcome, 'defused');
  assert.equal(cutJson.hookOutput.hookSpecificOutput.permissionDecision, 'deny');

  const mcpRes = await app.request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'sigtrap_bomb', arguments: { scenarioId: 'test-tamper', seconds: 20 } },
    }),
  });
  const mcpJson = (await mcpRes.json()) as any;
  assert.equal(mcpJson.result.isError, false);
  assert.equal(mcpJson.result.structuredContent.bomb.puzzle.cutColor, 'yellow');
});
