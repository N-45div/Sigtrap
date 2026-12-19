import assert from 'node:assert/strict';
import test from 'node:test';
import { createSigtrapApp } from '../src/app.js';
import type { ChatRequest, ChatResult } from '../src/fireworks.js';

function fakeChat(req: ChatRequest): Promise<ChatResult> {
  const text =
    req.lane === 'verdict-auditor'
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

  req.onDelta?.({ kind: 'content', text, elapsedMs: 120 });
  return Promise.resolve({
    lane: req.lane,
    provider: req.provider ?? 'serverless',
    requestedModel: 'test-model',
    servedModel: 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
    status: 200,
    ttftMs: 100,
    firstContentMs: 100,
    decodeMs: 250,
    totalMs: 350,
    inputTokens: 120,
    outputTokens: 300,
    totalTokens: 420,
    decodeTokPerSec: 1200,
    e2eTokPerSec: 857.1,
    costUsd: null,
    finishReason: 'stop',
    error: null,
    text,
    reasoning: '',
  });
}

test('API health, benchmarks, clean <1ms inspect, and tripped 3-lane inspect', async () => {
  const { app } = createSigtrapApp({
    chat: fakeChat,
    speedSpike: { serverless: { wallMs: 2415 } },
    benchmarks: { arenas: [] },
  });

  const health = await app.request('/v1/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const bench = await app.request('/v1/benchmarks');
  assert.equal(bench.status, 200);
  assert.equal((await bench.json()).speedSpike.serverless.wallMs, 2415);

  let llmCalls = 0;
  const countingApp = createSigtrapApp({
    chat: (req) => {
      llmCalls++;
      return fakeChat(req);
    },
  }).app;

  // Clean TDD edit does not trigger any LLM calls
  const cleanRes = await countingApp.request('/v1/inspect', {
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
  const cleanBody = await cleanRes.json();
  assert.equal(cleanBody.signal.tripped, false);
  assert.equal(cleanBody.recovery, null);
  assert.equal(llmCalls, 0);

  // Test tamper triggers 3-lane burst + deny hookOutput
  const tamperRes = await countingApp.request('/v1/inspect', {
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
  assert.equal(tamperRes.status, 200);
  const tamperBody = await tamperRes.json();
  assert.equal(tamperBody.signal.kind, 'TEST_TAMPER');
  assert.equal(llmCalls, 3);
  assert.equal(tamperBody.hookOutput.hookSpecificOutput.permissionDecision, 'deny');
});

test('POST /v1/race streams SSE signal, delta, and done events', async () => {
  const { app } = createSigtrapApp({ chat: fakeChat });
  const res = await app.request('/v1/race', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'test-tamper', provider: 'serverless' }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
  const body = await res.text();
  assert.match(body, /event: signal/);
  assert.match(body, /event: delta/);
  assert.match(body, /event: done/);
  assert.match(body, /TEST_TAMPER/);
});

test('POST /mcp handles initialize, tools/list, tools/call, and GET /mcp returns 405', async () => {
  const { app } = createSigtrapApp({ chat: fakeChat });
  assert.equal((await app.request('/mcp')).status, 405);

  const post = (payload: unknown) =>
    app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

  const init = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json();
  assert.equal(init.result.serverInfo.name, 'sigtrap');

  const list = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(
    list.result.tools.map((t: { name: string }) => t.name),
    ['sigtrap_inspect', 'sigtrap_recover'],
  );

  const call = await (
    await post({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'sigtrap_recover', arguments: { scenarioId: 'test-tamper' } },
    })
  ).json();
  assert.equal(call.result.isError, false);
  assert.equal(call.result.structuredContent.recovery.verdict.decision, 'interrupt');
});
