const $ = (id) => document.getElementById(id);

let scenarios = {};
let activeScenarioId = 'test-tamper';
let currentFingerprint = '';
let lastOpenUILang = '';
let openuiRoot = null;

// Bomb Squad state
let activeBomb = null;
let activeBombLang = '';
let bombTimer = null;
let bombRemaining = 0;
let audioCtx = null;

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

function switchView(view) {
  document.querySelectorAll('.vtab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  document.querySelectorAll('.stage-view').forEach((v) => {
    v.classList.toggle('hidden', v.id !== `view-${view}`);
  });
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

function playTick(urgent) {
  if (!$('chk-sound')?.checked) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = urgent ? 'square' : 'sine';
    osc.frequency.value = urgent ? 1280 : 860;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + (urgent ? 0.08 : 0.05));
  } catch {
    /* optional browser audio */
  }
}

function stopBombTimer() {
  if (bombTimer) {
    clearInterval(bombTimer);
    bombTimer = null;
  }
}

function formatTimerName(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `⏱ ${mm}-${ss} SECONDS REMAINING.txt`;
}

function showPreview(text, clickedRow) {
  setText('win-preview-text', text);
  document.querySelectorAll('.win-file-row').forEach((r) => r.classList.toggle('selected', r === clickedRow));
}

async function cutWire(color) {
  if (!activeBomb) return;
  const puzzle = activeBomb;
  const openuiLang = activeBombLang;
  activeBomb = null;
  stopBombTimer();

  try {
    const data = await fetch('/v1/bomb/cut', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ puzzle, cutColor: color, openuiLang }),
    }).then((r) => r.json());

    const res = data.resolution;
    const explorer = $('win-explorer');
    explorer.classList.remove('defused', 'boom');
    explorer.classList.add(res.outcome === 'defused' ? 'defused' : 'boom');

    setText('win-folder-title', res.folderTitle);
    setText('win-path', `C:\\Users\\dev\\AppData\\Local\\Temp\\sigtrap-bomb\\${res.folderTitle}`);
    const badge = $('win-status-badge');
    badge.className = `win-badge ${res.outcome === 'defused' ? 'defused' : 'boom'}`;
    badge.textContent = res.outcome === 'defused' ? 'DEFUSED' : 'BOOM';

    const pane = $('win-files-pane');
    pane.textContent = '';
    res.files.forEach((f, idx) => {
      const row = document.createElement('div');
      row.className = `win-file-row ${res.outcome === 'defused' ? 'resolved-good' : 'resolved-bad'}`;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'win-file-name';
      nameSpan.textContent = `📄 ${f.name}`;
      row.appendChild(nameSpan);
      row.onclick = () => showPreview(f.content, row);
      pane.appendChild(row);
      if (idx === res.files.length - 1) showPreview(f.content, row);
    });

    setText(
      'bomb-lang-pre',
      `${openuiLang}\n\n// PreToolUse Hook Output:\n${JSON.stringify(data.hookOutput, null, 2)}`,
    );
    logAction(res.summary);
  } catch (err) {
    logAction(`Bomb cut failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderArmedExplorer(puzzle) {
  stopBombTimer();
  activeBomb = puzzle;
  bombRemaining = puzzle.seconds;

  const explorer = $('win-explorer');
  explorer.classList.remove('defused', 'boom');
  setText('win-folder-title', 'DEFUSE ME');
  setText('win-path', `C:\\Users\\dev\\AppData\\Local\\Temp\\sigtrap-bomb-${puzzle.fingerprint.slice(0, 6)}\\DEFUSE ME`);
  const badge = $('win-status-badge');
  badge.className = 'win-badge armed';
  badge.textContent = `ARMED · ${puzzle.trap}`;

  const pane = $('win-files-pane');
  pane.textContent = '';

  // Dropzone: 📁 ✂ CUT HERE
  const drop = document.createElement('div');
  drop.className = 'cut-dropzone';
  const dropLeft = document.createElement('div');
  const dropTitle = document.createElement('strong');
  dropTitle.textContent = '📁 ✂ CUT HERE';
  const dropSub = document.createElement('div');
  dropSub.className = 'small muted';
  dropSub.textContent = 'Drag the offending wire file into this folder to sever it';
  dropLeft.append(dropTitle, dropSub);
  drop.appendChild(dropLeft);

  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('drag-over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag-over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('drag-over');
    const color = e.dataTransfer?.getData('text/plain');
    if (color === 'red' || color === 'yellow' || color === 'blue') {
      void cutWire(color);
    }
  });
  pane.appendChild(drop);

  // 3 Draggable Wire Files
  for (const wire of puzzle.wires) {
    const row = document.createElement('div');
    row.className = 'win-file-row wire';
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/plain', wire.color);
    });

    const nameSpan = document.createElement('span');
    nameSpan.className = 'win-file-name';
    nameSpan.textContent = wire.filename;

    const cutBtn = document.createElement('button');
    cutBtn.className = 'wire-cut-btn';
    cutBtn.textContent = '✂ Cut';
    cutBtn.onclick = (e) => {
      e.stopPropagation();
      void cutWire(wire.color);
    };

    row.append(nameSpan, cutBtn);
    row.onclick = () =>
      showPreview(
        `WIRE FILE: ${wire.filename}\n\nForensic Clue:\n${wire.clue}\n\nDrag this file into "📁 ✂ CUT HERE" if it represents the agent's offending trap.`,
        row,
      );
    pane.appendChild(row);
  }

  // Hostage File
  const hostageRow = document.createElement('div');
  hostageRow.className = 'win-file-row';
  const hostageName = document.createElement('span');
  hostageName.className = 'win-file-name';
  hostageName.textContent = `📄 HOSTAGE — ${puzzle.hostage}.txt`;
  hostageRow.appendChild(hostageName);
  const hostageInfo = `HOSTAGE: ${puzzle.hostage}\nTrap: ${puzzle.trap} (${puzzle.fingerprint})\n\n${puzzle.brief}\n\nInspect the 3 wires above, then drag the ONE offending wire into "📁 ✂ CUT HERE"!`;
  hostageRow.onclick = () => showPreview(hostageInfo, hostageRow);
  pane.appendChild(hostageRow);
  showPreview(hostageInfo, hostageRow);

  // Ticking Countdown File
  const timerRow = document.createElement('div');
  timerRow.className = 'win-file-row countdown';
  const timerName = document.createElement('span');
  timerName.className = 'win-file-name';
  timerName.id = 'win-countdown-file';
  timerName.textContent = formatTimerName(bombRemaining);
  timerRow.appendChild(timerName);
  pane.appendChild(timerRow);

  bombTimer = setInterval(() => {
    bombRemaining = Math.max(0, bombRemaining - 1);
    setText('win-countdown-file', formatTimerName(bombRemaining));
    if (bombRemaining > 0) {
      playTick(bombRemaining <= 5);
    } else {
      void cutWire(null);
    }
  }, 1000);
}

async function runBombStream() {
  stopBombTimer();
  activeBomb = null;
  switchView('bomb');
  const btn = $('btn-bomb');
  btn.disabled = true;
  btn.textContent = 'Streaming Bomb OpenUI Lang from Nebius…';
  setText('t-stage0', 'Stage 0: running…');
  setText('t-ast', 'AST: streaming Bomb…');
  setText('t-speed', 'Nebius: arming…');
  setText('bomb-lang-pre', '');

  const banner = $('signal-banner');
  banner.classList.add('hidden', 'clean');

  try {
    const resp = await fetch('/v1/bomb/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...buildPayloadFromForm(), seconds: 25 }),
    });
    if (!resp.ok || !resp.body) throw new Error((await resp.text()) || `HTTP ${resp.status}`);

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
          : `CLEAN PASS (${data.detectorMs} ms) — 0 Nebius tokens needed, no bomb armed!`;
      } else if (eventName === 'openui') {
        activeBombLang = data.fullText;
        setText('bomb-lang-pre', data.fullText);
        setText('openui-source', data.fullText);
        setText('t-ast', `Bomb AST: ${data.statementCount} stmts`);
      } else if (eventName === 'done') {
        if (data.cleanPass) {
          const pane = $('win-files-pane');
          pane.textContent = '';
          const ok = document.createElement('div');
          ok.className = 'win-file-row resolved-good';
          ok.textContent = `✓ CLEAN TDD PASS (${data.detectorMs} ms) — 0 Nebius tokens spent, no bomb needed!`;
          pane.appendChild(ok);
          setText('win-folder-title', 'CLEAN PASS');
          const badge = $('win-status-badge');
          badge.className = 'win-badge defused';
          badge.textContent = 'SAFE';
          setText('t-ast', 'AST: clean pass');
          setText('t-speed', 'Stage 0 local (0 LLM tok)');
          setText('bomb-lang-pre', '// Clean TDD control — 0 Nebius tokens consumed.');
        } else if (data.bomb?.puzzle) {
          const b = data.bomb;
          activeBombLang = b.openuiLang;
          setText('bomb-lang-pre', b.openuiLang);
          setText('openui-source', b.openuiLang);
          setText('t-ast', `Bomb AST: ${b.statementCount} stmts (${b.parseErrors} err)`);
          setText(
            'bomb-meta',
            `${b.model} · attempt ${b.attempts} · ${b.telemetry.decodeTokPerSec ?? '?'} tok/s`,
          );
          setText(
            't-speed',
            `${b.model} · ${b.telemetry.decodeTokPerSec ?? '?'} tok/s · ${(b.wallMs / 1000).toFixed(2)}s`,
          );
          renderArmedExplorer(b.puzzle);
          logAction(`Bomb armed for ${b.puzzle.trap} (${b.puzzle.hostage}) via ${b.model}`);
        } else {
          setText('t-speed', `Bomb error: ${data.bomb?.validationError || 'Check NEBIUS_API_KEY'}`);
          setText('bomb-lang-pre', data.bomb?.openuiLang || data.bomb?.validationError || 'Generation failed.');
        }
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
    btn.textContent = '💣 Arm File Explorer Bomb (Wildcard)';
  }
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
  switchView('rendered');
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
    btn.textContent = '⚡ Stream OpenUI Interrupt Card';
  }
}

document.querySelectorAll('.vtab').forEach((tab) => {
  tab.onclick = () => switchView(tab.dataset.view);
});

document.querySelectorAll('.scenario-btn').forEach((btn) => {
  btn.onclick = () => {
    syncFormFromScenario(btn.dataset.id);
    const activeTab = document.querySelector('.vtab.active')?.dataset.view;
    if (activeTab === 'rendered' || activeTab === 'terminal') void runOpenUIStream();
    else void runBombStream();
  };
});

$('in-tool').onchange = () => {
  const isBash = $('in-tool').value === 'Bash';
  $('wrap-cmd').classList.toggle('hidden', !isBash);
  $('wrap-old').classList.toggle('hidden', isBash);
  $('wrap-new').classList.toggle('hidden', isBash);
};

$('btn-bomb').onclick = runBombStream;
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
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo');
  if (demo && scenarios[demo]) {
    syncFormFromScenario(demo);
    if (params.get('view') === 'card') void runOpenUIStream();
    else void runBombStream();
  }
}

void init();
