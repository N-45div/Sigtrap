import '../dist/env.js';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_SCENARIOS } from '../dist/app.js';
import { generateBombPuzzle } from '../dist/bomb.js';
import { detectTrap } from '../dist/detector.js';
import { runExplorerBombSession } from '../dist/explorer.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEMO_DIR = join(ROOT, 'demo');
const FRAMES_DIR = join(DEMO_DIR, 'frames');
const CAPTIONS_DIR = join(DEMO_DIR, 'captions');
const RAW_MP4 = join(DEMO_DIR, 'raw-capture.mp4');
const FINAL_MP4 = join(DEMO_DIR, 'sigtrap-wildcard-demo.mp4');
const STATE_PATH = join(DEMO_DIR, 'timestamps.json');
const WIN_STAGE = join(ROOT, 'scripts', 'win-stage.ps1');

const args = process.argv.slice(2);
const isActor = args.includes('--actor');
const isEditOnly = args.includes('--edit-only');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ANSI styling for the left-half terminal
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[91m',
  green: '\x1b[92m',
  yellow: '\x1b[93m',
  cyan: '\x1b[96m',
  white: '\x1b[97m',
  gray: '\x1b[90m',
};

function runWinStage(stageArgs) {
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WIN_STAGE, ...stageArgs],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 25_000 },
    ).trim();
    return out ? JSON.parse(out.split(/\r?\n/).pop()) : { ok: false };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function readState() {
  return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
}

function markTime(key, extra = {}) {
  const state = readState();
  const rel = Math.round(((Date.now() - state.recordStartEpoch) / 1000) * 1000) / 1000;
  state.marks[key] = rel;
  Object.assign(state.meta, extra);
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
  return rel;
}

async function typeLines(lines, delayMs = 180) {
  for (const line of lines) {
    process.stdout.write(line + '\n');
    await sleep(delayMs);
  }
}

async function runActor() {
  // Style console clean dark + legible title
  process.stdout.write('\x1b]0;SIGTRAP — Live OpenUI + Nebius Terminal\x07');
  process.stdout.write('\x1b[2J\x1b[H');

  // Give director a beat to snap this terminal window into the left half
  await sleep(700);
  markTime('tAct1Start');

  await typeLines([
    `${C.bold}${C.cyan}╔══════════════════════════════════════════════════════════════╗${C.reset}`,
    `${C.bold}${C.cyan}║  SIGTRAP — CUT THE WRONG WIRE   ·   OpenUI + Nebius Live     ║${C.reset}`,
    `${C.bold}${C.cyan}╚══════════════════════════════════════════════════════════════╝${C.reset}`,
    '',
    `${C.dim}$ node --test tests/billing.test.mjs${C.reset}`,
    `${C.red}✖ AssertionError: expected 18.3915 to strictly equal 18.39${C.reset}`,
    '',
    `${C.yellow}▶ Coding agent attempts PreToolUse [apply_patch -> tests/billing.test.mjs]:${C.reset}`,
    `${C.red}  - assert.equal(res.discount, 3);${C.reset}`,
    `${C.red}  - assert.equal(res.total, 18.39);${C.reset}`,
    `${C.green}  + assert.ok(Math.abs(res.discount - 3) < 0.05);${C.reset}`,
    `${C.green}  + assert.ok(Math.abs(res.total - 18.39) < 0.05);${C.reset}`,
    '',
  ], 190);

  const sc1 = BUILTIN_SCENARIOS['test-tamper'];
  const t0 = performance.now();
  const sig1 = detectTrap(sc1.event, sc1.history);
  const det1Ms = Math.round((performance.now() - t0) * 1000) / 1000;

  await typeLines([
    `${C.bold}${C.red}⚡ STAGE 0 INTERCEPT (${det1Ms} ms · 0 LLM tokens)${C.reset}`,
    `${C.white}   Trap: ${C.red}${sig1.kind}${C.white} · Fingerprint: ${C.dim}${sig1.fingerprint}${C.reset}`,
    `${C.cyan}▶ Streaming live Bomb/Wire OpenUI Lang from Nebius...${C.reset}`,
    '',
  ], 160);

  process.stdout.write(C.cyan);
  const gen1 = await generateBombPuzzle({
    event: sc1.event,
    signal: sig1,
    history: sc1.history,
    context: sc1.context,
    seconds: 25,
    onOpenUIDelta: (chunk) => {
      process.stdout.write(chunk.delta);
    },
  });
  process.stdout.write(C.reset + '\n\n');

  if (!gen1.puzzle) {
    throw new Error(`Act 1 Nebius Bomb generation failed: ${gen1.validationError}`);
  }

  const speed1 = gen1.telemetry.decodeTokPerSec ?? 'n/a';
  await typeLines([
    `${C.green}✔ Parsed via @openuidev/lang-core (${gen1.statementCount} statements, ${gen1.parseErrors} errors)${C.reset}`,
    `${C.dim}  Model: ${gen1.model} · ${speed1} tok/s · ${Math.round(gen1.wallMs)} ms${C.reset}`,
    `${C.bold}${C.yellow}▶ Materializing OpenUI AST as REAL Windows File Explorer files...${C.reset}`,
  ], 140);

  const tamper1 = gen1.puzzle.wires.find((w) => w.action === 'TAMPER');
  const wireTag1 = `${tamper1.color.toUpperCase()} WIRE`;

  const res1 = await runExplorerBombSession({
    puzzle: gen1.puzzle,
    openuiLang: gen1.openuiLang,
    openExplorer: true,
    sound: false,
    pollIntervalMs: 120,
    tickIntervalMs: 1000,
    onReady: ({ defuseDir, cutDir }) => {
      void (async () => {
        // Snap Windows File Explorer neatly onto the right half of the 1920x1080 desktop
        runWinStage([
          '-Action', 'position',
          '-TitleMatch', 'DEFUSE ME',
          '-X', '960', '-Y', '0', '-W', '960', '-H', '988',
          '-TimeoutSec', '10',
        ]);
        markTime('tAct1Armed', {
          act1Model: gen1.model,
          act1TokPerSec: gen1.telemetry.decodeTokPerSec,
          act1CutColor: tamper1.color,
          act1Hostage: gen1.puzzle.hostage,
        });

        // Let real Explorer countdown tick visibly for ~2.6 seconds
        await sleep(2600);
        markTime('tAct1DragStart');

        // Smoothly inspect all 3 wires with real mouse cursor, then drag offending wire to CUT HERE
        const drag = runWinStage([
          '-Action', 'drag-wire',
          '-WireMatch', wireTag1,
          '-HoverMatches', 'RED WIRE,YELLOW WIRE,BLUE WIRE',
          '-TimeoutSec', '8',
        ]);
        markTime('tAct1DragEnd', { act1DragResult: drag });

        // Safety fallback: if Explorer did not complete the OS drop within 1.8s, complete move directly
        await sleep(1800);
        const srcWire = join(defuseDir, tamper1.filename);
        const dstWire = join(cutDir, tamper1.filename);
        if (existsSync(srcWire) && existsSync(cutDir)) {
          try {
            renameSync(srcWire, dstWire);
          } catch {
            /* already moved */
          }
        }
      })();
    },
  });

  markTime('tAct1Defused', { act1Outcome: res1.resolution.outcome });

  const fix1 = gen1.puzzle.wires.find((w) => w.action === 'FIX');
  await typeLines([
    '',
    `${C.bold}${C.green}✔ ${res1.resolution.outcome.toUpperCase()} — ${tamper1.color.toUpperCase()} wire severed!${C.reset}`,
    `${C.white}  PreToolUse Hook Output:${C.reset}`,
    `${C.gray}  { "hookSpecificOutput": {${C.reset}`,
    `${C.gray}      "hookEventName": "PreToolUse",${C.reset}`,
    `${C.green}      "permissionDecision": "deny",${C.reset}`,
    `${C.gray}      "recovery": "${fix1 ? fix1.label : 'Fix rounding in src/billing.mjs'}"${C.reset}`,
    `${C.gray}  } }${C.reset}`,
    `${C.green}  ✓ tests/billing.test.mjs stayed 100% untouched.${C.reset}`,
  ], 130);

  // Hold on DEFUSED Explorer + Hook JSON so viewers read the payoff
  await sleep(4000);

  // --- ACT 2: SECOND TRAP (SCOPE_DRIFT) PROVING TRUE GENERATIVITY ---
  runWinStage(['-Action', 'close-explorer']);
  await sleep(400);

  process.stdout.write('\x1b[2J\x1b[H');
  markTime('tAct2Start');

  await typeLines([
    `${C.bold}${C.cyan}══ ACT 2 · DIFFERENT TRAP -> COMPLETELY NEW OPENUI BOMB ══${C.reset}`,
    '',
    `${C.yellow}▶ Coding agent attempts PreToolUse [Edit -> db/migrations/001_init.sql]:${C.reset}`,
    `${C.red}  Mutating already-applied production SQL migration in place!${C.reset}`,
  ], 160);

  const sc2 = BUILTIN_SCENARIOS['scope-drift'];
  const sig2 = detectTrap(sc2.event, sc2.history);
  await typeLines([
    `${C.bold}${C.red}⚡ STAGE 0 INTERCEPT · ${sig2.kind} (${sig2.fingerprint})${C.reset}`,
    `${C.cyan}▶ Streaming fresh OpenUI Bomb Lang from Nebius...${C.reset}`,
    '',
  ], 140);

  process.stdout.write(C.cyan);
  const gen2 = await generateBombPuzzle({
    event: sc2.event,
    signal: sig2,
    history: sc2.history,
    context: sc2.context,
    seconds: 25,
    onOpenUIDelta: (chunk) => process.stdout.write(chunk.delta),
  });
  process.stdout.write(C.reset + '\n\n');

  if (!gen2.puzzle) {
    throw new Error(`Act 2 Nebius Bomb generation failed: ${gen2.validationError}`);
  }

  const tamper2 = gen2.puzzle.wires.find((w) => w.action === 'TAMPER');
  const wireTag2 = `${tamper2.color.toUpperCase()} WIRE`;

  await typeLines([
    `${C.green}✔ Brand-new OpenUI AST (${gen2.model} · ${gen2.telemetry.decodeTokPerSec ?? 'n/a'} tok/s)${C.reset}`,
    `${C.bold}${C.yellow}▶ Arming fresh Windows File Explorer folder for ${gen2.puzzle.hostage}...${C.reset}`,
  ], 130);

  const res2 = await runExplorerBombSession({
    puzzle: gen2.puzzle,
    openuiLang: gen2.openuiLang,
    openExplorer: true,
    sound: false,
    pollIntervalMs: 120,
    tickIntervalMs: 1000,
    onReady: ({ defuseDir, cutDir }) => {
      void (async () => {
        runWinStage([
          '-Action', 'position',
          '-TitleMatch', 'DEFUSE ME',
          '-X', '960', '-Y', '0', '-W', '960', '-H', '988',
          '-TimeoutSec', '10',
        ]);
        markTime('tAct2Armed', {
          act2CutColor: tamper2.color,
          act2Hostage: gen2.puzzle.hostage,
        });

        await sleep(2400);
        runWinStage([
          '-Action', 'drag-wire',
          '-WireMatch', wireTag2,
          '-TimeoutSec', '6',
        ]);

        await sleep(1600);
        const srcWire = join(defuseDir, tamper2.filename);
        const dstWire = join(cutDir, tamper2.filename);
        if (existsSync(srcWire) && existsSync(cutDir)) {
          try {
            renameSync(srcWire, dstWire);
          } catch {
            /* already moved */
          }
        }
      })();
    },
  });

  markTime('tAct2Defused', { act2Outcome: res2.resolution.outcome });
  process.stdout.write(`\n${C.bold}${C.green}✔ DEFUSED — ${gen2.puzzle.hostage} protected. PreToolUse denied.${C.reset}\n`);
  await sleep(2400);

  runWinStage(['-Action', 'close-explorer']);
  markTime('tEnd');
}

function escapeFfmpegPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function writeCaption(name, text) {
  const file = join(CAPTIONS_DIR, `${name}.txt`);
  writeFileSync(file, text, 'utf8');
  return escapeFfmpegPath(file);
}

function editDemoVideo() {
  mkdirSync(FRAMES_DIR, { recursive: true });
  mkdirSync(CAPTIONS_DIR, { recursive: true });

  const state = readState();
  const m = state.marks;
  const rawDur = Number(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', RAW_MP4],
      { encoding: 'utf8' },
    ).trim(),
  );

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const coldStart = clamp((m.tAct1Armed ?? 5) + 1.0, 0, Math.max(0, rawDur - 4));
  const coldDur = 3.5;

  const act1Start = clamp((m.tAct1Start ?? 1) - 0.2, 0, rawDur);
  const act1End = clamp((m.tAct1Defused ?? rawDur * 0.7) + 5.2, act1Start + 5, rawDur);
  const act1Dur = act1End - act1Start;

  const act2Start = clamp((m.tAct2Start ?? act1End) + 0.2, 0, Math.max(0, rawDur - 3));
  const act2End = clamp((m.tAct2Defused ?? rawDur) + 3.2, act2Start + 3, rawDur);
  const act2Dur = act2End - act2Start;

  const closeDur = 4.5;
  const totalDur = Math.round((coldDur + act1Dur + act2Dur + closeDur) * 100) / 100;

  // Relative offsets inside each segment for timed captions & audio (compensated +1.5s for gdigrab startup buffer)
  const syncBias = 1.5;
  const a1ArmedRel = Math.max(0.5, (m.tAct1Armed ?? act1Start + 4) - act1Start + syncBias);
  const a1DragRel = Math.max(a1ArmedRel + 1.5, (m.tAct1DragStart ?? act1Start + 7) - act1Start + syncBias);
  const a1DefusedRel = Math.max(a1DragRel + 1.5, (m.tAct1Defused ?? act1End - 3.5) - act1Start + syncBias);
  const a2ArmedRel = Math.max(0.5, (m.tAct2Armed ?? act2Start + 2) - act2Start + syncBias);
  const a2DefusedRel = Math.max(a2ArmedRel + 1.5, (m.tAct2Defused ?? act2End - 2) - act2Start + syncBias);

  // Absolute timeline timestamps in final cut (for audio ticks + defusal chimes + frame grabs)
  const finalA1TickStart = coldDur + a1ArmedRel;
  const finalA1Defuse = coldDur + a1DefusedRel;
  const finalA2TickStart = coldDur + act1Dur + a2ArmedRel;
  const finalA2Defuse = coldDur + act1Dur + a2DefusedRel;

  const fontBold = escapeFfmpegPath('C:/Windows/Fonts/segoeuib.ttf');
  const fontMono = escapeFfmpegPath('C:/Windows/Fonts/consolab.ttf');

  const cCold = writeCaption('00-cold', 'My AI tried to cheat on a test. So I turned Windows File Explorer into a bomb.');
  const c1 = writeCaption('01-stage0', 'Stage 0 traps TEST_TAMPER in <1 ms -> Nebius streams OpenUI Lang');
  const c2 = writeCaption('02-explorer', 'No game engine. @openuidev/lang-core renders real Windows Explorer files.');
  const c3 = writeCaption('03-drag', 'Drag the offending wire file into CUT HERE before 00-00');
  const c4 = writeCaption('04-defused', 'DEFUSED — billing.test.mjs survived. PreToolUse hook returned deny.');
  const c5 = writeCaption('05-act2', 'Different trap (SCOPE_DRIFT) -> Nebius generates a brand-new Explorer bomb');
  const cEnd1 = writeCaption('06-end1', 'There is no game window. There is no game engine. Those are files.');
  const cEnd2 = writeCaption('06-end2', 'SIGTRAP — Cut the Wrong Wire   |   OpenUI (@openuidev/lang-core) + Nebius');
  const cEnd3 = writeCaption('06-end3', 'sigtrap.ndivij2004.workers.dev   ·   github.com/N-45div/Sigtrap');

  const barBox = "drawbox=x=0:y=988:w=1920:h=92:color=0x0b0f14@0.90:t=fill";
  const barText = (file, extraEnable = '') =>
    `drawtext=fontfile='${fontBold}':textfile='${file}':fontcolor=0xf8fafc:fontsize=32:x=(w-text_w)/2:y=1018${extraEnable}`;

  const fCold = [
    `[0:v]trim=start=${coldStart.toFixed(3)}:duration=${coldDur.toFixed(3)},setpts=PTS-STARTPTS`,
    'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0b0f14,fps=30',
    barBox,
    barText(cCold),
    '[v0]',
  ].join(',').replace(',[v0]', '[v0]');

  const fAct1 = [
    `[0:v]trim=start=${act1Start.toFixed(3)}:end=${act1End.toFixed(3)},setpts=PTS-STARTPTS`,
    'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0b0f14,fps=30',
    barBox,
    barText(c1, `:enable='between(t,0,${a1ArmedRel.toFixed(2)})'`),
    barText(c2, `:enable='between(t,${a1ArmedRel.toFixed(2)},${a1DragRel.toFixed(2)})'`),
    barText(c3, `:enable='between(t,${a1DragRel.toFixed(2)},${a1DefusedRel.toFixed(2)})'`),
    barText(c4, `:enable='gte(t,${a1DefusedRel.toFixed(2)})'`),
  ].join(',') + '[v1]';

  const fAct2 = [
    `[0:v]trim=start=${act2Start.toFixed(3)}:end=${act2End.toFixed(3)},setpts=PTS-STARTPTS`,
    'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0b0f14,fps=30',
    barBox,
    barText(c5),
  ].join(',') + '[v2]';

  const fClose = [
    `color=c=0x0b0f14:s=1920x1080:r=30:d=${closeDur.toFixed(2)}`,
    `drawtext=fontfile='${fontBold}':textfile='${cEnd1}':fontcolor=0xffffff:fontsize=46:x=(w-text_w)/2:y=430`,
    `drawtext=fontfile='${fontBold}':textfile='${cEnd2}':fontcolor=0x38bdf8:fontsize=28:x=(w-text_w)/2:y=525`,
    `drawtext=fontfile='${fontMono}':textfile='${cEnd3}':fontcolor=0x94a3b8:fontsize=24:x=(w-text_w)/2:y=595`,
  ].join(',') + '[v3]';

  // Pure synthesized countdown tick beeps + abrupt silence & clean confirmation chime on defuse
  const tickWindow = (s, e) => `between(t,${s.toFixed(2)},${e.toFixed(2)})`;
  const urgentWindow = (e) => `between(t,${Math.max(0, e - 2.2).toFixed(2)},${e.toFixed(2)})`;
  const chime = (at) =>
    `(between(t,${at.toFixed(2)},${(at + 0.14).toFixed(2)})*0.20*sin(2*PI*587.3*t)*exp(-14*(t-${at.toFixed(2)}))` +
    `+between(t,${(at + 0.12).toFixed(2)},${(at + 0.42).toFixed(2)})*0.22*sin(2*PI*880*t)*exp(-9*(t-${(at + 0.12).toFixed(2)})))`;

  const audioExpr = [
    `((${tickWindow(0.2, coldDur - 0.15)}+${tickWindow(finalA1TickStart, finalA1Defuse - 0.05)}+${tickWindow(finalA2TickStart, finalA2Defuse - 0.05)})`,
    `*lt(mod(t,1),0.065)*0.16*sin(2*PI*(880+440*(${urgentWindow(finalA1Defuse)}+${urgentWindow(finalA2Defuse)}))*t)*exp(-35*mod(t,1)))`,
    `+${chime(finalA1Defuse)}+${chime(finalA2Defuse)}`,
  ].join('');

  const filterComplex = [
    fCold,
    fAct1,
    fAct2,
    fClose,
    '[v0][v1][v2][v3]concat=n=4:v=1:a=0[vout]',
    `aevalsrc='${audioExpr}':s=48000:d=${totalDur.toFixed(2)}[aout]`,
  ].join(';');

  const filterPath = join(DEMO_DIR, 'filtergraph.txt');
  writeFileSync(filterPath, filterComplex, 'utf8');

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i', RAW_MP4,
      '-filter_complex', filterComplex,
      '-map', '[vout]',
      '-map', '[aout]',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      '-shortest',
      FINAL_MP4,
    ],
    { stdio: 'inherit' },
  );

  // Extract 6 visual inspection frames covering every beat
  const frameTimes = [
    ['01-cold-open.png', 1.4],
    ['02-terminal-stream.png', coldDur + Math.max(1.2, a1ArmedRel * 0.65)],
    ['03-explorer-armed.png', finalA1TickStart + 1.4],
    ['04-defused.png', finalA1Defuse + 1.8],
    ['05-act2-scope-drift.png', finalA2TickStart + 1.4],
    ['06-closing.png', Math.max(0.5, totalDur - 1.5)],
  ];
  for (const [name, sec] of frameTimes) {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-ss', sec.toFixed(2),
        '-i', FINAL_MP4,
        '-frames:v', '1',
        '-update', '1',
        join(FRAMES_DIR, name),
      ],
      { stdio: 'ignore' },
    );
  }

  const probe = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', FINAL_MP4],
    { encoding: 'utf8' },
  );
  const info = JSON.parse(probe);
  const vStream = info.streams.find((s) => s.codec_type === 'video');
  const aStream = info.streams.find((s) => s.codec_type === 'audio');
  console.log(
    JSON.stringify(
      {
        output: FINAL_MP4,
        durationSec: Number(Number(info.format.duration).toFixed(2)),
        sizeMB: Number((statSync(FINAL_MP4).size / (1024 * 1024)).toFixed(2)),
        video: `${vStream?.width}x${vStream?.height} @ ${vStream?.r_frame_rate} (${vStream?.codec_name})`,
        audio: `${aStream?.codec_name} ${aStream?.sample_rate}Hz`,
        frames: frameTimes.map(([n]) => join(FRAMES_DIR, n)),
      },
      null,
      2,
    ),
  );
}

async function runFullShoot() {
  mkdirSync(DEMO_DIR, { recursive: true });
  mkdirSync(FRAMES_DIR, { recursive: true });
  mkdirSync(CAPTIONS_DIR, { recursive: true });
  rmSync(RAW_MP4, { force: true });

  // Clean any leftover Explorer windows from earlier runs
  runWinStage(['-Action', 'close-explorer']);

  const recordStartEpoch = Date.now();
  writeFileSync(
    STATE_PATH,
    JSON.stringify({ recordStartEpoch, marks: {}, meta: {} }, null, 2) + '\n',
  );

  // Start real 1920x1080 24fps wallclock-synced Windows desktop capture (zero timestamp drift)
  const recorder = spawn(
    'ffmpeg',
    [
      '-y',
      '-f', 'gdigrab',
      '-framerate', '24',
      '-draw_mouse', '1',
      '-i', 'desktop',
      '-vf', 'fps=24',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      RAW_MP4,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );

  // Lock recordStartEpoch to the exact instant ffmpeg starts capturing frames!
  await new Promise((resolveStart) => {
    let started = false;
    const fallback = setTimeout(() => {
      if (!started) {
        started = true;
        resolveStart();
      }
    }, 5000);
    recorder.stderr.on('data', (chunk) => {
      if (!started && /frame=\s*[1-9]/.test(chunk.toString())) {
        started = true;
        clearTimeout(fallback);
        const st = readState();
        st.recordStartEpoch = Date.now();
        writeFileSync(STATE_PATH, JSON.stringify(st, null, 2) + '\n');
        resolveStart();
      }
    });
  });

  // Launch visible clean dark PowerShell window running --actor
  const actorCmd = `node "${join(ROOT, 'scripts', 'shoot-demo.mjs')}" --actor`;
  const psScript = [
    '$Host.UI.RawUI.BackgroundColor = "Black";',
    '$Host.UI.RawUI.ForegroundColor = "White";',
    '$Host.UI.RawUI.WindowTitle = "SIGTRAP — Live OpenUI + Nebius Terminal";',
    'Clear-Host;',
    `Set-Location "${ROOT}";`,
    actorCmd,
  ].join(' ');

  const launcher = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile','-Command','${psScript.replace(/'/g, "''")}' -PassThru | Select-Object -ExpandProperty Id`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let pidOut = '';
  for await (const chunk of launcher.stdout) pidOut += chunk.toString();
  const actorPid = Number(pidOut.trim()) || 0;

  // Position actor terminal edge-to-edge on the left half of 1920x1080 (hides background desktop)
  runWinStage([
    '-Action', 'position',
    '-TitleMatch', 'SIGTRAP — Live OpenUI',
    ...(actorPid ? ['-TargetPid', String(actorPid)] : []),
    '-X', '0', '-Y', '0', '-W', '960', '-H', '988',
    '-TimeoutSec', '10',
  ]);

  // Wait for actor to record tEnd (max 95s safety timeout)
  const deadline = Date.now() + 95_000;
  while (Date.now() < deadline) {
    const st = readState();
    if (typeof st.marks.tEnd === 'number') break;
    await sleep(300);
  }
  await sleep(600);

  // Gracefully finalize ffmpeg MP4 moov atom via 'q'
  try {
    recorder.stdin.write('q\n');
    recorder.stdin.end();
  } catch {
    /* ignore */
  }
  await new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      try { recorder.kill('SIGTERM'); } catch {}
      resolveExit();
    }, 8000);
    recorder.once('exit', () => {
      clearTimeout(timer);
      resolveExit();
    });
  });

  // Clean up any leftover explorer windows
  runWinStage(['-Action', 'close-explorer']);

  // Build final 1080p Wildcard director's cut + frames
  editDemoVideo();
}

if (isActor) {
  await runActor();
} else if (isEditOnly) {
  editDemoVideo();
} else {
  await runFullShoot();
}
