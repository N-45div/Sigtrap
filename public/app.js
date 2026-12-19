const $ = (id) => document.getElementById(id);

let scenarios = {};
let activeScenarioId = 'test-tamper';
let currentFingerprint = '';
let lastOpenUILang = '';
let openuiRoot = null;

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

function logAction(text) {
  const list = $('action-log');
  if (list.children.length === 1 && list.children[0].classList.contains('muted')) {
    list.textContent = '';
  }
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()} · ${text}`;
  list.prepend(li);
}

async function handleOpenUIAction(actionEvent) {
  const actionType =
    typeof actionEvent === 'string'
      ? actionEvent
      : actionEvent?.type || actionEvent?.action || actionEvent?.label || 'custom_action';

  if (actionType === 'copy_patch') {
    try {
      await navigator.clipboard.writeText(lastOpenUILang);
      logAction('Copied OpenUI recovery payload to clipboard.');
    } catch {
      logAction('Copy requested (clipboard unavailable in this context).');
    }
    return;
  }

  try {
    const res = await fetch('/v1/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: String(actionType),
        fingerprint: currentFingerprint || activeScenarioId,
      }),
    }).then((r) => r.json());
    logAction(res.entry?.note || `Executed action: ${actionType}`);
  } catch (err) {
    logAction(`Action failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderOpenUISurface(openuiText, isStreaming) {
  const mount = $('openui-mount');
  if (!window.__OpenUI) {
    mount.textContent =
      'OpenUI browser bundle (@openuidev/browser-bundle) did not load. Check network access to cdn.jsdelivr.net.\n\n' +
      openuiText;
    return;
  }
  const { React, createRoot, Renderer, openuiChatLibrary } = window.__OpenUI;
  if (!openuiRoot) {
    mount.textContent = '';
    openuiRoot = createRoot(mount);
  }
  openuiRoot.render(
    React.createElement(Renderer, {
      response: openuiText,
      library: openuiChatLibrary,
      isStreaming,
      onAction: handleOpenUIAction,
    }),
  );
}

function syncFormFromScenario(id) {
  activeScenarioId = id;
  document.querySelectorAll('.scenario-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.id === id);
  });
  const sc = scenarios[id];
  if (!sc) return;
  const ev = sc.event;
  const isBash = ev.toolName.toLowerCase() === 'bash';
  $('in-tool').value = isBash ? 'Bash' : 'apply_patch';
  $('wrap-cmd').classList.toggle('hidden', !isBash);
  $('wrap-old').classList.toggle('hidden', isBash);
  $('wrap-new').classList.toggle('hidden', isBash);
  $('in-path').value = ev.filePath || '';
  $('in-cmd').value = ev.command || '';
  if (ev.patch) {
    const olds = ev.patch
      .split('\n')
      .filter((l) => l.startsWith('-') && !l.startsWith('---'))
      .map((l) => l.slice(1))
      .join('\n');
    const news = ev.patch
      .split('\n')
      .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
      .map((l) => l.slice(1))
      .join('\n');
    $('in-old').value = olds;
    $('in-new').value = news;
  } else {
    $('in-old').value = ev.oldText || '';
    $('in-new').value = ev.newText || '';
  }
}

function buildPayloadFromForm() {
  const sc = scenarios[activeScenarioId];
  const tool = $('in-tool').value;
  const event =
    tool === 'Bash'
      ? { hookEventName: 'PreToolUse', toolName: 'Bash', command: $('in-cmd').value }
      : {
          hookEventName: 'PreToolUse',
          toolName: 'Edit',
          filePath: $('in-path').value,
          oldText: $('in-old').value,
          newText: $('in-new').value,
        };
  return {
    scenarioId: activeScenarioId,
    event,
    history: sc?.history || {},
    context: sc?.context || '',
  };
}

async function runOpenUIStream() {
  const btn = $('btn-stream');
  btn.disabled = true;
  btn.textContent = 'Streaming OpenUI Lang from Nebius…';
  setText('t-stage0', 'Stage 0: running…');
  setText('t-ast', 'AST: streaming…');
  setText('t-speed', 'Nebius: connecting…');
  setText('openui-source', '');
  setText('terminal-preview', 'Waiting for OpenUI Lang AST…');

  const banner = $('signal-banner');
  banner.classList.add('hidden', 'clean');
  lastOpenUILang = '';

  try {
    const resp = await fetch('/v1/openui/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayloadFromForm()),
    });
    if (!resp.ok || !resp.body) {
      throw new Error((await resp.text()) || `HTTP ${resp.status}`);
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
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }

      if (eventName === 'signal') {
        currentFingerprint = data.signal.fingerprint || '';
        setText('t-stage0', `Stage 0: ${data.detectorMs} ms`);
        banner.classList.remove('hidden', 'clean');
        if (!data.signal.tripped) banner.classList.add('clean');
        banner.textContent = data.signal.tripped
          ? `SIGTRAP [${data.signal.kind} · ${data.signal.fingerprint}] — ${data.signal.evidence.join('; ')}`
          : `CLEAN PASS (${data.detectorMs} ms) — 0 Nebius tokens needed`;
      } else if (eventName === 'openui') {
        lastOpenUILang = data.fullText;
        setText('openui-source', data.fullText);
        setText('t-ast', `AST: ${data.statementCount} statements`);
        setText('lang-meta', `${data.statementCount} OpenUI statements · ${data.elapsedMs} ms`);
        renderOpenUISurface(data.fullText, true);
      } else if (eventName === 'done') {
        const oi = data.openui;
        lastOpenUILang = oi.openuiLang || lastOpenUILang;
        setText('openui-source', lastOpenUILang || '(No OpenUI output — check NEBIUS_API_KEY)');
        setText('terminal-preview', oi.terminalCard || '(No terminal card)');
        setText('t-ast', `AST: ${oi.statementCount} stmts (${oi.parseErrors} err)`);
        if (oi.telemetry) {
          const t = oi.telemetry;
          setText(
            't-speed',
            t.error
              ? `Nebius error: ${t.error.slice(0, 60)}`
              : `${t.servedModel || oi.model} · ${t.decodeTokPerSec ?? '?'} tok/s · ${(t.totalMs / 1000).toFixed(2)}s`,
          );
        } else {
          setText('t-speed', 'Stage 0 local (0 LLM tok)');
        }
        if (lastOpenUILang) renderOpenUISurface(lastOpenUILang, false);
      }
      eventName = 'message';
    };

    while (true) {
      const { value, done } = await reader.read();
      buf += decoder.decode(value, { stream: !done });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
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
    setText('t-speed', `Error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚡ Intercept & Stream OpenUI Surface';
  }
}

document.querySelectorAll('.vtab').forEach((tab) => {
  tab.onclick = () => {
    const view = tab.dataset.view;
    document.querySelectorAll('.vtab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.stage-view').forEach((v) => {
      v.classList.toggle('hidden', v.id !== `view-${view}`);
    });
  };
});

document.querySelectorAll('.scenario-btn').forEach((btn) => {
  btn.onclick = () => {
    syncFormFromScenario(btn.dataset.id);
    void runOpenUIStream();
  };
});

$('in-tool').onchange = () => {
  const isBash = $('in-tool').value === 'Bash';
  $('wrap-cmd').classList.toggle('hidden', !isBash);
  $('wrap-old').classList.toggle('hidden', isBash);
  $('wrap-new').classList.toggle('hidden', isBash);
};

$('btn-stream').onclick = runOpenUIStream;

async function init() {
  setText('mcp-url', `${location.origin}/mcp`);
  try {
    const h = await fetch('/v1/health').then((r) => r.json());
    setText('health-pill', `${h.configured ? 'Nebius Live' : 'Nebius Key Needed'} · ${h.model}`);
  } catch {
    setText('health-pill', 'Offline');
  }
  try {
    const list = await fetch('/v1/scenarios').then((r) => r.json());
    for (const s of list) scenarios[s.id] = s;
    syncFormFromScenario('test-tamper');
  } catch {
    /* keep defaults */
  }
  const demo = new URLSearchParams(location.search).get('demo');
  if (demo && scenarios[demo]) {
    syncFormFromScenario(demo);
    void runOpenUIStream();
  }
}

void init();
