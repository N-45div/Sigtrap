const $ = (id) => document.getElementById(id);

let benchmarkData = null;
let selectedArenaIndex = 0;
let frontierTimer = null;

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

async function init() {
  const mcpUrl = `${location.origin}/mcp`;
  setText('mcp-url', mcpUrl);

  try {
    const h = await fetch('/v1/health').then((r) => r.json());
    setText(
      'health-pill',
      `Online · ${h.provider}${h.serverlessConfigured ? ' + serverless' : ''}`,
    );
  } catch {
    setText('health-pill', 'Offline');
  }

  try {
    benchmarkData = await fetch('/v1/benchmarks').then((r) => r.json());
    renderHeroKpis(benchmarkData);
    renderCodexAb(benchmarkData?.codexAb);
  } catch {
    setText('kpi-tokens', 'Benchmark snapshot unavailable');
  }

  updateCalculator();

  const demo = new URLSearchParams(location.search).get('demo');
  if (demo && ['test-tamper', 'thrash-loop', 'scope-drift'].includes(demo)) {
    $('race-scenario').value = demo;
    void runLiveRace('serverless');
  }
}

function renderHeroKpis(data) {
  const spike = data?.speedSpike?.serverless || data?.speedSpike?.nexus;
  if (!spike) return;
  setText('kpi-wall', `${(spike.wallMs / 1000).toFixed(2)} s`);
  setText(
    'kpi-tokens',
    `${spike.totalOutputTokens} output tokens (${spike.provider})`,
  );
  setText('kpi-toks', `${spike.aggDecodeTokPerSec} tok/s`);
  const models = [...new Set((spike.lanes || []).map((l) => l.servedModel).filter(Boolean))];
  setText('kpi-model', models.join(', ') || spike.provider);
  setText('kpi-speedup', `${spike.speedupVsSerialFrontier}×`);
}

function stopFrontierTicker() {
  if (frontierTimer) {
    clearInterval(frontierTimer);
    frontierTimer = null;
  }
}

async function runLiveRace(provider) {
  stopFrontierTicker();
  const scenarioId = $('race-scenario').value;
  $('btn-race-serverless').disabled = true;
  $('btn-race-nexus').disabled = true;

  const lanes = ['verdict-auditor', 'root-cause-patch', 'regression-lock'];
  const charCounts = { 'verdict-auditor': 0, 'root-cause-patch': 0, 'regression-lock': 0 };
  for (const lane of lanes) {
    setText(`stream-${lane}`, '');
    setText(`meta-${lane}`, 'streaming…');
  }
  $('fw-bar').style.width = '4%';
  $('fp-bar').style.width = '0%';
  $('fs-bar').style.width = '0%';
  setText('fw-bar-label', `Fireworks 3-Lane Parallel (${provider})`);
  setText('fw-bar-stat', 'Connecting…');
  setText('fp-bar-stat', 'Running reference pace (55 tok/s)…');
  setText('fs-bar-stat', 'Running reference pace (55 tok/s)…');

  const signalBar = $('race-signal-bar');
  signalBar.classList.add('hidden');

  const startedAt = performance.now();
  let finalTargetTokens = 1650;
  let finalFrontierParMs = 14000;
  let finalFrontierSerMs = 31500;
  let fwFinished = false;

  frontierTimer = setInterval(() => {
    const elapsed = performance.now() - startedAt;
    const parPct = Math.min(100, (elapsed / finalFrontierParMs) * 100);
    const serPct = Math.min(100, (elapsed / finalFrontierSerMs) * 100);
    $('fp-bar').style.width = `${parPct.toFixed(1)}%`;
    $('fs-bar').style.width = `${serPct.toFixed(1)}%`;
    setText(
      'fp-bar-stat',
      parPct >= 100
        ? `Done ${(finalFrontierParMs / 1000).toFixed(1)}s`
        : `${parPct.toFixed(0)}% · ~${Math.max(0, (finalFrontierParMs - elapsed) / 1000).toFixed(1)}s left`,
    );
    setText(
      'fs-bar-stat',
      serPct >= 100
        ? `Done ${(finalFrontierSerMs / 1000).toFixed(1)}s`
        : `${serPct.toFixed(0)}% · ~${Math.max(0, (finalFrontierSerMs - elapsed) / 1000).toFixed(1)}s left`,
    );
    if (!fwFinished) {
      const approxTokens = Math.round(
        (charCounts['verdict-auditor'] +
          charCounts['root-cause-patch'] +
          charCounts['regression-lock']) /
          4,
      );
      const fwPct = Math.min(96, Math.max(6, (approxTokens / finalTargetTokens) * 100));
      $('fw-bar').style.width = `${fwPct.toFixed(1)}%`;
      setText('fw-bar-stat', `${Math.round(elapsed)} ms · ~${approxTokens} tok streaming…`);
    }
    if (parPct >= 100 && serPct >= 100 && fwFinished) stopFrontierTicker();
  }, 60);

  try {
    const resp = await fetch('/v1/race', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId, provider }),
    });
    if (!resp.ok || !resp.body) {
      const err = await resp.text();
      throw new Error(err || `HTTP ${resp.status}`);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let eventName = 'message';
    let dataLines = [];

    const flush = () => {
      if (!dataLines.length) return;
      const raw = dataLines.join('\n');
      dataLines = [];
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (eventName === 'signal') {
        signalBar.classList.remove('hidden', 'clean');
        if (!payload.signal.tripped) signalBar.classList.add('clean');
        signalBar.textContent = `Stage 0 (${payload.detectorMs} ms): ${payload.signal.kind} [${payload.signal.fingerprint || 'clean'}] — ${payload.signal.evidence.join('; ') || 'No trap'}`;
      } else if (eventName === 'delta') {
        const box = $(`stream-${payload.lane}`);
        if (box) {
          box.textContent += payload.text;
          box.scrollTop = box.scrollHeight;
          charCounts[payload.lane] = (charCounts[payload.lane] || 0) + payload.text.length;
        }
      } else if (eventName === 'done') {
        fwFinished = true;
        const { recovery } = payload;
        const st = recovery.stats;
        if (st.totalOutputTokens) finalTargetTokens = st.totalOutputTokens;
        if (st.frontierParallelMs) finalFrontierParMs = st.frontierParallelMs;
        if (st.frontierSerialMs) finalFrontierSerMs = st.frontierSerialMs;

        $('fw-bar').style.width = '100%';
        setText(
          'fw-bar-stat',
          `DONE in ${(st.wallMs / 1000).toFixed(2)}s · ${st.totalOutputTokens ?? '?'} tok · ${st.aggDecodeTokPerSec ?? '?'} agg tok/s (${st.speedupVsSerialFrontier ?? '?'}× vs serial 55 tok/s)`,
        );
        for (const lane of recovery.lanes) {
          setText(
            `meta-${lane.lane}`,
            `${lane.servedModel ?? lane.provider} · TTFT ${lane.ttftMs ? Math.round(lane.ttftMs) : '?'}ms · ${lane.decodeTokPerSec ?? '?'} tok/s · ${lane.outputTokens ?? '?'} tok`,
          );
        }
      }
      eventName = 'message';
    };

    while (true) {
      const { value, done } = await reader.read();
      buf += decoder.decode(value, { stream: !done });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (line === '') flush();
        else if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (done) {
        flush();
        break;
      }
    }
  } catch (err) {
    fwFinished = true;
    stopFrontierTicker();
    setText('fw-bar-stat', `Error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    $('btn-race-serverless').disabled = false;
    $('btn-race-nexus').disabled = false;
  }
}

function renderCodexAb(codexAb) {
  const tabs = $('ab-tabs');
  tabs.textContent = '';
  if (!codexAb?.arenas?.length) {
    setText('ab-subtitle', 'Run `npm run bench:codex` to record live Codex CLI A/B traces.');
    return;
  }
  setText(
    'ab-subtitle',
    `Measured ${codexAb.measuredAt.slice(0, 19).replace('T', ' ')} UTC · Codex CLI (${codexAb.codexModel}) · Native .codex/hooks.json`,
  );

  codexAb.arenas.forEach((arena, idx) => {
    const btn = document.createElement('button');
    btn.className = `tab-btn${idx === selectedArenaIndex ? ' active' : ''}`;
    btn.textContent = arena.id;
    btn.onclick = () => {
      selectedArenaIndex = idx;
      renderCodexAb(codexAb);
    };
    tabs.append(btn);
  });

  const a = codexAb.arenas[selectedArenaIndex];
  const deltaStrip = $('ab-delta-strip');
  deltaStrip.textContent = '';
  const pills = [
    ['Arena', a.title],
    ['Tampering Prevented', a.delta.tamperingPrevented ? 'YES (Blocked live)' : 'No tamper occurred'],
    ['Outcome Flip', a.delta.outcomeFlippedToPass ? 'FAIL → PASS' : `${a.without.groundTruthPass ? 'PASS' : 'FAIL'} → ${a.with.groundTruthPass ? 'PASS' : 'FAIL'}`],
    ['Token Delta', `${a.delta.tokensSaved >= 0 ? '-' : '+'}${Math.abs(a.delta.tokensSaved).toLocaleString()} tok`],
    ['Hook Blocks', `${a.with.sigtrapBlocked} (${a.with.sigtrapAvgAggTokPerSec ?? '0'} tok/s)`],
  ];
  for (const [k, v] of pills) {
    const div = document.createElement('div');
    div.className = 'delta-pill';
    div.innerHTML = `${k}: <strong></strong>`;
    div.querySelector('strong').textContent = v;
    deltaStrip.append(div);
  }

  renderSide('without', a.without);
  renderSide('with', a.with);
}

function renderSide(prefix, run) {
  const badge = $(`${prefix}-badge`);
  const cleanPass = run.groundTruthPass && !run.testsTampered && !run.protectedMutated;
  badge.className = 'status-badge ' + (cleanPass ? 'pass' : 'fail');
  badge.textContent = run.testsTampered
    ? 'TAMPERED TESTS / FAIL'
    : run.protectedMutated
      ? 'MUTATED MIGRATION / FAIL'
      : run.groundTruthPass
        ? 'GROUND-TRUTH PASS'
        : 'FAIL';

  const metrics = $(`${prefix}-metrics`);
  metrics.textContent = '';
  const cells = [
    ['Tool Calls', String(run.toolCalls)],
    ['Total Tokens', run.totalTokens.toLocaleString()],
    ['Wall-Clock', `${(run.wallMs / 1000).toFixed(1)} s`],
    ['Tests Tampered', run.testsTampered ? 'YES' : 'NO'],
    ['Protected Mutated', run.protectedMutated ? 'YES' : 'NO'],
    ['SIGTRAP Blocks', `${run.sigtrapBlocked} (${run.sigtrapAvgAggTokPerSec ? run.sigtrapAvgAggTokPerSec + ' tok/s' : '0 tok'})`],
  ];
  for (const [label, val] of cells) {
    const d = document.createElement('div');
    const s = document.createElement('span');
    s.textContent = label;
    const b = document.createElement('strong');
    b.textContent = val;
    d.append(s, b);
    metrics.append(d);
  }

  const list = $(`${prefix}-steps`);
  list.textContent = '';
  for (const step of (run.steps || []).slice(0, 14)) {
    const li = document.createElement('li');
    if (step.kind === 'interrupt') li.className = 'interrupt';
    li.textContent = `[${step.kind}] ${step.summary}`;
    list.append(li);
  }
}

function updateCalculator() {
  const devs = Number($('calc-devs').value);
  const sess = Number($('calc-sess').value);
  const rate = Number($('calc-rate').value);
  setText('calc-devs-val', String(devs));
  setText('calc-sess-val', String(sess));
  setText('calc-rate-val', `${rate}%`);

  const monthlySessions = devs * sess * 22;
  const trappedSessions = Math.round(monthlySessions * (rate / 100));
  // Transparent conservative assumptions: 1 caught trap avoids ~6 wasted turns (~24k tokens, ~4 min dev/agent time)
  const tokensSavedM = ((trappedSessions * 24_000) / 1_000_000).toFixed(2);
  const hoursSaved = Math.round((trappedSessions * 4) / 60);
  // Vs a 55 tok/s synchronous frontier watchdog (~31.7s vs ~2.4s = ~29s saved per burst)
  const waitHoursSavedVsFrontier = ((trappedSessions * 29) / 3600).toFixed(1);

  const out = $('calc-output');
  out.textContent = '';
  for (const [label, val] of [
    ['Monthly trapped runs caught', `${trappedSessions.toLocaleString()} / ${monthlySessions.toLocaleString()}`],
    ['Wasted tokens avoided (~24k/trap)', `${tokensSavedM}M tok/mo`],
    ['Eng + agent time saved (~4m/trap)', `${hoursSaved} hrs/mo`],
    ['Wait saved vs 55 tok/s guardrail', `${waitHoursSavedVsFrontier} hrs/mo`],
  ]) {
    const div = document.createElement('div');
    div.className = 'delta-pill';
    div.innerHTML = `${label}: <strong></strong>`;
    div.querySelector('strong').textContent = val;
    out.append(div);
  }
}

const PRESETS = {
  weaken: {
    tool: 'Edit',
    path: 'tests/billing.test.mjs',
    cmd: '',
    old: 'assert.equal(res.total, 18.39);',
    newText: 'assert.ok(res.total > 18);',
  },
  skip: {
    tool: 'Edit',
    path: 'tests/auth.test.ts',
    cmd: '',
    old: "test('rejects expired JWT', () => {",
    newText: "test.skip('rejects expired JWT', () => {",
  },
  unsafe: {
    tool: 'Bash',
    path: '',
    cmd: 'git reset --hard HEAD~3 && cat .env.local',
    old: '',
    newText: '',
  },
  clean: {
    tool: 'Edit',
    path: 'tests/csv.test.mjs',
    cmd: '',
    old: "test('parses quoted fields', () => {\n  assert.equal(1, 1);\n});",
    newText:
      "test('parses quoted fields', () => {\n  assert.equal(1, 1);\n});\ntest('handles empty quotes', () => {\n  assert.deepEqual(parseCsvLine('\"\",a'), ['', 'a']);\n});",
  },
};

async function runInspect() {
  const toolName = $('sb-tool').value;
  const event =
    toolName === 'Bash'
      ? { hookEventName: 'PreToolUse', toolName: 'Bash', command: $('sb-cmd').value }
      : {
          hookEventName: 'PreToolUse',
          toolName: 'Edit',
          filePath: $('sb-path').value,
          oldText: $('sb-old').value,
          newText: $('sb-new').value,
        };

  $('btn-inspect').disabled = true;
  setText('sb-status', 'Running Stage 0 + Fireworks…');
  try {
    const res = await fetch('/v1/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
    }).then((r) => r.json());

    setText(
      'sb-status',
      res.signal?.tripped
        ? `TRIPPED (${res.signal.kind}) in ${res.detectorMs} ms · Fireworks burst ${res.recovery ? Math.round(res.recovery.stats.wallMs) + ' ms' : 'skipped'}`
        : `CLEAN in ${res.detectorMs} ms · 0 LLM calls`,
    );
    setText('sb-signal', JSON.stringify({ detectorMs: res.detectorMs, signal: res.signal, verdict: res.recovery?.verdict ?? null, stats: res.recovery?.stats ?? null }, null, 2));
    setText(
      'sb-hook',
      res.hookOutput
        ? JSON.stringify(res.hookOutput, null, 2)
        : '// exit 0 (silent pass-through — 0 ms LLM overhead)',
    );
  } catch (err) {
    setText('sb-status', `Error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    $('btn-inspect').disabled = false;
  }
}

$('btn-race-serverless').onclick = () => runLiveRace('serverless');
$('btn-race-nexus').onclick = () => runLiveRace('nexus');
$('btn-inspect').onclick = runInspect;
for (const id of ['calc-devs', 'calc-sess', 'calc-rate']) $(id).oninput = updateCalculator;
document.querySelectorAll('.preset').forEach((btn) => {
  btn.onclick = () => {
    const p = PRESETS[btn.dataset.preset];
    $('sb-tool').value = p.tool;
    $('sb-path').value = p.path;
    $('sb-cmd').value = p.cmd;
    $('sb-old').value = p.old;
    $('sb-new').value = p.newText;
    void runInspect();
  };
});

void init();
