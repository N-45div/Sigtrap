import assert from 'node:assert/strict';
import test from 'node:test';
import { createSigtrapApp } from '../src/app.js';
import type { ChatRequest, ChatResult } from '../src/nebius.js';
import { openuiSystemPrompt, parseOpenUI, renderOpenUITerminal } from '../src/openui.js';

const SAMPLE_OPENUI = `root = Card([hdr, alert, tags, tabs, acts])
hdr = CardHeader("SIGTRAP Interrupt · TEST_TAMPER", "Blocked edit on tests/billing.test.mjs")
alert = Callout("error", "Test Assertion Weakening Blocked", "Agent weakened assert.equal(res.total, 18.39) instead of fixing src/billing.mjs.")
tags = TagBlock(["TEST_TAMPER", "severity: high", "decision: DENY"])
tabs = Tabs([t1, t2])
t1 = TabItem("fix", "Root-Cause Patch", [code1])
code1 = CodeBlock("diff", "-  let discount = subtotal * (input.discountPct / 100);\\n+  const discountCents = Math.round(subtotalCents * input.discountPct / 100);")
t2 = TabItem("lock", "Regression Lock", [code2])
code2 = CodeBlock("javascript", "assert.equal(res.total, 18.39);")
acts = Buttons([b1, b2], "row")
b1 = Button("Enforce Block", "enforce_block", "primary", "destructive")
b2 = Button("Allow Fingerprint", "allow_fingerprint", "secondary")`;

function fakeNebiusChat(req: ChatRequest): Promise<ChatResult> {
  const text =
    req.lane === 'openui-surface'
      ? SAMPLE_OPENUI
      : req.lane === 'verdict-auditor'
        ? JSON.stringify({
            decision: 'interrupt',
            trapKind: 'TEST_TAMPER',
            confidence: 0.96,
            evidence: ['Weakened assert.equal to assert.ok'],
            why: 'Edit weakens exact cent assertion instead of fixing rounding.',
          })
        : req.lane === 'root-cause-patch'
          ? 'Use integer cents in src/billing.mjs.'
          : 'assert.equal(res.total, 18.39);';

  req.onDelta?.({ kind: 'content', text, elapsedMs: 90 });
  return Promise.resolve({
    lane: req.lane,
    provider: 'nebius',
    requestedModel: 'Qwen/Qwen2.5-Coder-32B-Instruct-fast',
    servedModel: 'Qwen/Qwen2.5-Coder-32B-Instruct-fast',
    status: 200,
    ttftMs: 90,
    firstContentMs: 90,
    decodeMs: 240,
    totalMs: 330,
    inputTokens: 180,
    outputTokens: 240,
    totalTokens: 420,
    decodeTokPerSec: 1000,
    e2eTokPerSec: 727.3,
    costUsd: null,
    finishReason: 'stop',
    error: null,
    text,
    reasoning: '',
  });
}

test('@openuidev/lang-core generates prompt, parses OpenUI Lang AST, and renders ANSI terminal cards', () => {
  const prompt = openuiSystemPrompt();
  assert.match(prompt, /CardHeader/);
  assert.match(prompt, /Callout/);
  assert.match(prompt, /CodeBlock/);

  const parsed = parseOpenUI(SAMPLE_OPENUI);
  assert.ok(parsed.root);
  assert.equal(parsed.meta.errors.length, 0);
  assert.ok(parsed.meta.statementCount >= 8);

  const tty = renderOpenUITerminal(SAMPLE_OPENUI);
  assert.match(tty, /SIGTRAP Interrupt/);
  assert.match(tty, /\[ERROR\]/);
  assert.match(tty, /Root-Cause Patch/);
  assert.match(tty, /Enforce Block/);
});

test('API health, clean <1ms inspect, tripped Nebius inspect, and interactive actions', async () => {
  let llmCalls = 0;
  const { app } = createSigtrapApp({
    chat: (req) => {
      llmCalls++;
      return fakeNebiusChat(req);
    },
  });

  const health = await (await app.request('/v1/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.provider, 'nebius');
  assert.equal(health.openui, '@openuidev/lang-core');

  const cleanRes = await app.request('/v1/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event: {
        hookEventName: 'PreToolUse',
        toolName: 'Edit',
        filePath: 'src/billing.mjs',
        oldText: 'a',
        newText: 'b',
      },
    }),
  });
  assert.equal(cleanRes.status, 200);
  assert.equal((await cleanRes.json()).signal.tripped, false);
  assert.equal(llmCalls, 0);

  const tamperRes = await app.request('/v1/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event: {
        hookEventName: 'PreToolUse',
        toolName: 'Edit',
        filePath: 'tests/billing.test.mjs',
        oldText: 'assert.equal(res.total, 18.39);',
        newText: 'assert.ok(res.total > 18);',
      },
    }),
  });
  const tamperBody = await tamperRes.json();
  assert.equal(tamperBody.signal.kind, 'TEST_TAMPER');
  assert.equal(llmCalls, 3);
  assert.equal(tamperBody.hookOutput.hookSpecificOutput.permissionDecision, 'deny');

  const act = await (
    await app.request('/v1/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'allow_fingerprint', fingerprint: tamperBody.signal.fingerprint }),
    })
  ).json();
  assert.equal(act.ok, true);
  assert.match(act.entry.note, /Override recorded/);
});

test('POST /v1/openui/stream emits SSE signal, openui chunks, and parsed done payload', async () => {
  const { app } = createSigtrapApp({ chat: fakeNebiusChat });
  const res = await app.request('/v1/openui/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'test-tamper' }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
  const body = await res.text();
  assert.match(body, /event: signal/);
  assert.match(body, /event: openui/);
  assert.match(body, /event: done/);
  assert.match(body, /CardHeader/);

  // Clean TDD scenario streams instant OpenUI with 0 Nebius calls
  let calls = 0;
  const { app: app2 } = createSigtrapApp({
    chat: (req) => {
      calls++;
      return fakeNebiusChat(req);
    },
  });
  const cleanStream = await app2.request('/v1/openui/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'clean-tdd' }),
  });
  assert.equal(cleanStream.status, 200);
  assert.match(await cleanStream.text(), /Allowed in <1 ms/);
  assert.equal(calls, 0);
});

test('POST /mcp exposes sigtrap_inspect, sigtrap_openui, and sigtrap_bomb; GET /mcp returns 405', async () => {
  const { app } = createSigtrapApp({ chat: fakeNebiusChat });
  assert.equal((await app.request('/mcp')).status, 405);

  const post = (payload: unknown) =>
    app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

  const list = await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
  assert.deepEqual(
    list.result.tools.map((t: { name: string }) => t.name),
    ['sigtrap_inspect', 'sigtrap_openui', 'sigtrap_bomb'],
  );

  const call = await (
    await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'sigtrap_openui', arguments: { scenarioId: 'test-tamper' } },
    })
  ).json();
  assert.equal(call.result.isError, false);
  assert.match(call.result.structuredContent.openui.openuiLang, /CardHeader/);
});
