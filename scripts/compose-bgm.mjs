// scripts/compose-bgm.mjs
// SIGTRAP — Cut the Wrong Wire
// Procedural cinematic score and synchronized sound design.
// Node.js 24+ | ESM | 48 kHz | Stereo | PCM 16-bit | Zero dependencies

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const inputPath = fileURLToPath(new URL('../demo/audio-cues.json', import.meta.url));
const outputPath = fileURLToPath(new URL('../demo/soundtrack.wav', import.meta.url));

const cues = JSON.parse(readFileSync(inputPath, 'utf8'));

const {
  totalDur,
  introEnd,
  coldEnd,
  act1TickStart,
  act1Defuse,
  bumperStart,
  bumperEnd,
  act2TickStart,
  act2Defuse,
  outroStart,
} = cues;

const SR = 48_000;
const BPM = 120;
const BEAT = 60 / BPM;
const STEP = BEAT / 4;
const TAU = Math.PI * 2;
const INV_SR = 1 / SR;
const TARGET_DB = -1.5;
const TARGET_PEAK = 10 ** (TARGET_DB / 20);

const frame = (seconds) => Math.round(seconds * SR);
const N = frame(totalDur);

const timeline = [
  0,
  introEnd,
  coldEnd,
  act1TickStart,
  act1Defuse,
  act1Defuse + 0.25,
  bumperStart,
  bumperEnd,
  act2TickStart,
  act2Defuse,
  act2Defuse + 0.18,
  outroStart,
  totalDur,
];

if (
  timeline.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= timeline[i - 1])) ||
  !Number.isSafeInteger(N) ||
  N * 4 + 36 > 0xffffffff
) {
  throw new Error('Invalid audio cue timeline or RIFF duration.');
}

const L = new Float32Array(N);
const R = new Float32Array(N);

const cut1Start = frame(act1Defuse);
const cut1End = cut1Start + frame(0.25);
const cut2Start = frame(act2Defuse);
const cut2End = cut2Start + frame(0.18);

const release1 = cut1End / SR;
const release2 = cut2End / SR;

// -----------------------------------------------------------------------------
// Deterministic oscillators, noise, envelopes, and musical tuning
// -----------------------------------------------------------------------------

let randomState = 0x53494754;

function noise() {
  randomState ^= randomState << 13;
  randomState ^= randomState >>> 17;
  randomState ^= randomState << 5;
  return randomState * (1 / 2147483648);
}

const TABLE_SIZE = 16384;
const MASK = TABLE_SIZE - 1;
const SINE = new Float32Array(TABLE_SIZE + 1);

for (let i = 0; i <= TABLE_SIZE; i++) {
  SINE[i] = Math.sin((i / TABLE_SIZE) * TAU);
}

function sin(phase) {
  const x = phase * TABLE_SIZE;
  const i = Math.floor(x);
  const j = i & MASK;
  return SINE[j] + (SINE[j + 1] - SINE[j]) * (x - i);
}

function smooth(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x * x * (3 - 2 * x);
}

function hz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

function panGains(pan) {
  const angle = (pan + 1) * Math.PI * 0.25;
  return [Math.cos(angle), Math.sin(angle)];
}

function pole(cutoff) {
  return 1 - Math.exp(-TAU * cutoff / SR);
}

function decay(seconds) {
  return Math.exp(-1 / (SR * seconds));
}

function saw(phase, dt) {
  let x = 2 * phase - 1;

  // PolyBLEP correction suppresses oscillator discontinuity aliasing.
  if (phase < dt) {
    const t = phase / dt;
    x -= t + t - t * t - 1;
  } else if (phase > 1 - dt) {
    const t = (phase - 1) / dt;
    x -= t * t + t + t + 1;
  }

  return x;
}

const D1 = hz(26);
const D2 = hz(38);
const A5 = hz(81);
const D6 = hz(86);

const DM9 = [50, 53, 57, 60, 64];
const OPEN_D = [50, 57, 62, 69];
const D_ADD9 = [50, 57, 62, 66, 69, 76];

// -----------------------------------------------------------------------------
// Cinematic low-frequency impact
// -----------------------------------------------------------------------------

function boom(start, duration, frequency, level) {
  const from = frame(start);
  const length = frame(duration);
  const end = Math.min(N, from + length);

  let phase = 0;
  let pitch = 68;
  let body = 1;
  let transient = 1;
  let dust = 1;
  let low = 0;
  let rumble = 0;

  const pitchDecay = decay(0.064);
  const bodyDecay = decay(duration * 0.33);
  const transientDecay = decay(0.038);
  const dustDecay = decay(0.32);
  const lowPole = pole(190);
  const rumblePole = pole(85);

  for (let i = from; i < end; i++) {
    const j = i - from;
    const env = smooth(j / 100) * smooth((length - j) / (SR * 0.22));

    phase += (frequency + pitch) * INV_SR;

    const n = noise();
    low += lowPole * (n - low);
    rumble += rumblePole * (low - rumble);

    const core =
      sin(phase) +
      0.25 * sin(2 * phase + 0.035) +
      0.085 * sin(3 * phase);

    const impact =
      core * body +
      transient * (0.26 * n + 0.32 * sin(4.1 * phase)) +
      dust * 1.65 * (low - rumble);

    const sample = level * env * impact;

    L[i] += sample;
    R[i] += sample;

    pitch *= pitchDecay;
    body *= bodyDecay;
    transient *= transientDecay;
    dust *= dustDecay;
  }
}

// -----------------------------------------------------------------------------
// Stereo analog pad with independent detuning and a two-pole filter sweep
// -----------------------------------------------------------------------------

function pad(start, endTime, notes, level, options = {}) {
  const {
    attack = 0.65,
    release = 0.8,
    lowCut = 340,
    highCut = 2300,
    detune = 7,
    shimmer = 0.12,
    pulse = 0,
  } = options;

  const from = frame(start);
  const end = Math.min(N, frame(endTime));
  const length = end - from;

  if (length <= 0) return;

  const voices = notes.length;
  const phaseL = new Float64Array(voices);
  const phaseR = new Float64Array(voices);
  const stepL = new Float64Array(voices);
  const stepR = new Float64Array(voices);
  const gainL = new Float64Array(voices);
  const gainR = new Float64Array(voices);

  for (let v = 0; v < voices; v++) {
    const frequency = hz(notes[v]);
    const cents = detune * (0.72 + 0.28 * (v % 3));

    phaseL[v] = (0.137 + v * 0.271) % 1;
    phaseR[v] = (0.381 + v * 0.193) % 1;

    stepL[v] = frequency * 2 ** (-cents / 1200) * INV_SR;
    stepR[v] = frequency * 2 ** (cents / 1200) * INV_SR;

    const weight = 1 / (1 + v * 0.115);
    const pan = v % 2 === 0 ? -0.32 : 0.32;
    const [gl, gr] = panGains(pan);

    gainL[v] = gl * weight;
    gainR[v] = gr * weight;
  }

  const attackFrames = Math.max(1, frame(attack));
  const releaseFrames = Math.max(1, frame(release));
  const gain = level / Math.sqrt(voices);

  let lpL = 0;
  let lpR = 0;
  let lp2L = 0;
  let lp2R = 0;
  let airL = 0;
  let airR = 0;

  let filter = pole(lowCut);

  for (let i = from; i < end; i++) {
    const j = i - from;
    const t = j * INV_SR;
    const progress = j / length;

    if ((j & 63) === 0) {
      const sweep =
        0.12 +
        0.78 * smooth(progress * 2.5) +
        0.1 * sin(t * 0.17);

      filter = pole(Math.max(100, lowCut + (highCut - lowCut) * sweep));
    }

    let left = 0;
    let right = 0;

    for (let v = 0; v < voices; v++) {
      let pl = phaseL[v] + stepL[v];
      let pr = phaseR[v] + stepR[v];

      if (pl >= 1) pl -= 1;
      if (pr >= 1) pr -= 1;

      phaseL[v] = pl;
      phaseR[v] = pr;

      const a = saw(pl, stepL[v]);
      const b = saw(pr, stepR[v]);

      left += (a * 0.84 + b * 0.16) * gainL[v];
      right += (b * 0.84 + a * 0.16) * gainR[v];
    }

    lpL += filter * (left - lpL);
    lpR += filter * (right - lpR);
    lp2L += filter * (lpL - lp2L);
    lp2R += filter * (lpR - lp2R);

    airL += 0.018 * (lp2L - airL);
    airR += 0.018 * (lp2R - airR);

    const env =
      smooth(j / attackFrames) *
      smooth((length - 1 - j) / releaseFrames);

    const motion = 0.94 + 0.06 * sin(t * 0.23);
    const duck = 1 - pulse * Math.exp(-((t % BEAT) / 0.09));

    const amp = gain * env * motion * duck;

    L[i] += amp * (lp2L + shimmer * (lp2L - airL));
    R[i] += amp * (lp2R + shimmer * (lp2R - airR));
  }
}

// -----------------------------------------------------------------------------
// Punchy electronic kick
// -----------------------------------------------------------------------------

function kick(start, level, limit = totalDur) {
  const from = frame(start);
  const end = Math.min(N, frame(limit), from + frame(0.34));

  let phase = 0;
  let bend = 116;
  let env = 1;
  let click = 1;
  let prev = 0;

  const bendDecay = decay(0.024);
  const bodyDecay = decay(0.087);
  const clickDecay = decay(0.0045);

  for (let i = from; i < end; i++) {
    const j = i - from;

    phase += (49 + bend) * INV_SR;

    const n = noise();
    const top = n - prev;
    prev = n;

    const hit =
      (sin(phase) + 0.16 * sin(2 * phase)) * env +
      0.115 * top * click;

    const amp =
      level *
      Math.min(1, j / 22) *
      Math.min(1, (end - i) / 280);

    const sample = hit * amp;

    L[i] += sample;
    R[i] += sample;

    bend *= bendDecay;
    env *= bodyDecay;
    click *= clickDecay;
  }
}

// -----------------------------------------------------------------------------
// Filtered metallic hats and restrained percussion
// -----------------------------------------------------------------------------

function hat(start, level, pan, open = false, limit = totalDur) {
  const from = frame(start);
  const end = Math.min(N, frame(limit), from + frame(open ? 0.19 : 0.068));
  const [gl, gr] = panGains(pan);

  let env = 1;
  let hpState = 0;
  let lpState = 0;
  let p1 = 0;
  let p2 = 0;

  const envDecay = decay(open ? 0.047 : 0.014);
  const hp = pole(6800);
  const lp = pole(14500);

  for (let i = from; i < end; i++) {
    p1 += 7391 * INV_SR;
    p2 += 9683 * INV_SR;

    const n = noise() + 0.22 * sin(p1) + 0.15 * sin(p2);

    hpState += hp * (n - hpState);
    lpState += lp * (n - hpState - lpState);

    const sample =
      lpState *
      env *
      level *
      Math.min(1, (i - from) / 12) *
      Math.min(1, (end - i) / 75);

    L[i] += sample * gl;
    R[i] += sample * gr;

    env *= envDecay;
  }
}

function rim(start, level, pan, limit) {
  const from = frame(start);
  const end = Math.min(N, frame(limit), from + frame(0.105));
  const [gl, gr] = panGains(pan);

  let a = 1;
  let b = 1;
  let high = 0;

  const d1 = decay(0.021);
  const d2 = decay(0.008);
  const hp = pole(1800);

  for (let i = from; i < end; i++) {
    const t = (i - from) * INV_SR;
    const n = noise();

    high += hp * (n - high);

    const s =
      level *
      (a * (sin(470 * t) + 0.43 * sin(813 * t)) +
        b * 0.69 * (n - high)) *
      Math.min(1, (i - from) / 15) *
      Math.min(1, (end - i) / 120);

    L[i] += s * gl;
    R[i] += s * gr;

    a *= d1;
    b *= d2;
  }
}

// -----------------------------------------------------------------------------
// Muted cyber-heist bass
// -----------------------------------------------------------------------------

function bass(start, duration, midi, level, limit) {
  const from = frame(start);
  const length = frame(duration);
  const end = Math.min(N, frame(limit), from + length);
  const frequency = hz(midi);
  const dt = frequency * INV_SR;

  let phase = 0;
  let bend = 0.09;
  let env = 1;
  let filterEnv = 1;
  let lp = 0;
  let lp2 = 0;

  const bendDecay = decay(0.018);
  const envDecay = decay(duration * 1.15);
  const filterDecay = decay(0.055);

  for (let i = from; i < end; i++) {
    const j = i - from;

    phase += dt * (1 + bend);
    if (phase >= 1) phase -= 1;

    const raw =
      0.59 * sin(phase) +
      0.29 * saw(phase, dt) +
      0.19 * sin(phase * 2) +
      0.055 * sin(phase * 3);

    const filter = 0.041 + 0.17 * filterEnv;

    lp += filter * (raw - lp);
    lp2 += filter * (lp - lp2);

    const amp =
      level *
      env *
      smooth(j / 155) *
      smooth((length - 1 - j) / 1250);

    const sample = amp * (lp2 * 0.9 + 0.1 * sin(phase));

    L[i] += sample;
    R[i] += sample;

    env *= envDecay;
    bend *= bendDecay;
    filterEnv *= filterDecay;
  }
}

// -----------------------------------------------------------------------------
// Plucked synth sequencer
// -----------------------------------------------------------------------------

function pluck(start, duration, midi, level, pan, limit, bright = false) {
  const from = frame(start);
  const end = Math.min(N, frame(limit), from + frame(duration));
  const [gl, gr] = panGains(pan);
  const frequency = hz(midi);
  const dt = frequency * INV_SR;

  let phase = 0;
  let phase2 = 0.21;
  let env = 1;
  let filterEnv = 1;
  let lp = 0;
  let lp2 = 0;

  const envDecay = decay(duration * 0.27);
  const filterDecay = decay(bright ? 0.085 : 0.037);

  for (let i = from; i < end; i++) {
    const j = i - from;

    phase += dt;
    phase2 += dt * 1.0035;

    if (phase >= 1) phase -= 1;
    if (phase2 >= 1) phase2 -= 1;

    const raw =
      0.49 * saw(phase, dt) +
      0.18 * saw(phase2, dt * 1.0035) +
      0.48 * sin(phase) +
      (bright ? 0.17 : 0.075) * sin(phase * 2);

    const filter = (bright ? 0.16 : 0.078) + 0.34 * filterEnv;

    lp += filter * (raw - lp);
    lp2 += filter * (lp - lp2);

    const s =
      level *
      env *
      lp2 *
      Math.min(1, j / 65) *
      Math.min(1, (end - i) / 260);

    L[i] += s * gl;
    R[i] += s * gr;

    env *= envDecay;
    filterEnv *= filterDecay;
  }
}

function arpeggio(start, end, notes, level, bright = false) {
  for (let k = 0; ; k++) {
    const t = start + k * STEP;
    if (t >= end) break;

    const note = notes[k % notes.length];
    if (note === null) continue;

    const accent = [1, 0.57, 0.79, 0.64, 0.91, 0.53, 0.76, 0.61][k & 7];
    const pan = 0.48 * sin(k * 0.173);

    pluck(
      t,
      bright ? 0.32 : 0.185,
      note,
      level * accent,
      pan,
      end,
      bright,
    );

    // Quiet, tempo-synchronized stereo reflection.
    if ((k & 1) === 0 && t + 0.1875 < end) {
      pluck(
        t + 0.1875,
        0.16,
        note,
        level * accent * 0.18,
        -pan * 1.35,
        end,
        bright,
      );
    }
  }
}

// -----------------------------------------------------------------------------
// Metallic 1 Hz bomb countdown
// -----------------------------------------------------------------------------

function tick(start, level, index, limit) {
  const from = frame(start);
  const end = Math.min(N, frame(limit), from + frame(0.155));

  const pan = index % 2 === 0 ? -0.105 : 0.105;
  const [gl, gr] = panGains(pan);

  let strike = 1;
  let metal = 1;
  let ring = 1;
  let wood = 1;
  let low = 0;
  let top = 0;

  const strikeDecay = decay(0.0023);
  const metalDecay = decay(0.014);
  const ringDecay = decay(0.033);
  const woodDecay = decay(0.008);
  const hp = pole(3700);
  const lp = pole(12500);

  for (let i = from; i < end; i++) {
    const j = i - from;
    const t = j * INV_SR;
    const n = noise();

    low += hp * (n - low);
    top += lp * (n - low - top);

    const transient = strike * (0.8 * top + 0.14 * n);

    const mechanism =
      wood * 0.31 * sin(957 * t + 0.06) +
      metal * (
        0.57 * sin(2681 * t + 0.035) +
        0.29 * sin(4217 * t + 0.12) +
        0.16 * sin(6131 * t)
      );

    const resonance =
      ring * (
        0.19 * sin(3287 * t + 0.05) +
        0.085 * sin(5303 * t)
      );

    const latchTime = t - 0.012;

    const latch = latchTime > 0 && latchTime < 0.032
      ? 0.16 *
        Math.exp(-latchTime / 0.005) *
        (sin(1873 * latchTime) + 0.42 * top)
      : 0;

    const sample =
      level *
      (transient + mechanism + resonance + latch) *
      Math.min(1, (j + 1) / 8) *
      Math.min(1, (end - i) / 140);

    L[i] += sample * gl;
    R[i] += sample * gr;

    strike *= strikeDecay;
    metal *= metalDecay;
    ring *= ringDecay;
    wood *= woodDecay;
  }
}

function countdown(start, end, level) {
  for (let k = 0; start + k < end; k++) {
    const t = start + k;
    const urgency = smooth((t - (end - 3)) / 3);

    tick(t, level * (1 + 0.16 * urgency), k, end);
  }
}

// -----------------------------------------------------------------------------
// Accelerating tension riser
// -----------------------------------------------------------------------------

function riser(start, endTime, level) {
  const from = frame(start);
  const end = Math.min(N, frame(endTime));
  const length = end - from;

  let p1 = 0;
  let p2 = 0;
  let pulsePhase = 0;
  let lpL = 0;
  let lpR = 0;
  let hpL = 0;
  let hpR = 0;
  let filter = 0;

  const highpass = pole(850);

  for (let i = from; i < end; i++) {
    const j = i - from;
    const x = j / length;
    const x2 = x * x;

    const frequency = 146.832 * (1 + 1.7 * x + 5.3 * x2 * x);

    p1 += frequency * INV_SR;
    p2 += frequency * (1.009 + 0.004 * x) * INV_SR;

    pulsePhase += (2 + 14 * x2) * INV_SR;

    const pulse = 0.46 + 0.54 * (0.5 + 0.5 * sin(pulsePhase));
    const swell = smooth(x * 1.35) * (0.18 + 0.82 * x2);

    if ((j & 63) === 0) {
      filter = pole(1100 + 10500 * x2);
    }

    const nL = noise();
    const nR = noise();

    lpL += filter * (nL - lpL);
    lpR += filter * (nR - lpR);

    hpL += highpass * (lpL - hpL);
    hpR += highpass * (lpR - hpR);

    const toneL = sin(p1) + 0.26 * sin(2 * p1);
    const toneR = sin(p2) + 0.26 * sin(2 * p2);

    const amp = level * swell;

    L[i] += amp * (0.53 * toneL * pulse + 0.74 * (lpL - hpL));
    R[i] += amp * (0.53 * toneR * pulse + 0.74 * (lpR - hpR));
  }
}

// -----------------------------------------------------------------------------
// Harmonic defusal bells with alternating stereo reflections
// -----------------------------------------------------------------------------

function bellVoice(start, frequency, level, pan, limit, brightness = 1) {
  const from = frame(start);
  const end = Math.min(N, frame(limit), from + frame(2.65));

  if (from >= end) return;

  const [gl, gr] = panGains(pan);

  let fundamental = 1;
  let second = 1;
  let third = 1;
  let sparkle = 1;
  let transient = 1;

  const d1 = decay(0.69);
  const d2 = decay(0.43);
  const d3 = decay(0.26);
  const d4 = decay(0.14);
  const d5 = decay(0.008);

  let p = 0;
  let q = 0;

  for (let i = from; i < end; i++) {
    const j = i - from;

    p += frequency * INV_SR;
    q += frequency * 1.0018 * INV_SR;

    const env =
      Math.min(1, (j + 1) / 125) *
      smooth((end - 1 - i) / 5200);

    const body =
      0.69 * fundamental * sin(p + 0.02) +
      0.16 * fundamental * sin(q + 0.04);

    const harmonics =
      0.26 * second * sin(2 * p + 0.045) +
      0.115 * third * sin(3 * p + 0.09) +
      0.063 * sparkle * sin(4.003 * p + 0.1) +
      0.028 * sparkle * sin(6.01 * p) +
      0.022 * transient * noise();

    const sample = level * env * (body + brightness * harmonics);

    L[i] += sample * gl;
    R[i] += sample * gr;

    fundamental *= d1;
    second *= d2;
    third *= d3;
    sparkle *= d4;
    transient *= d5;
  }
}

function defusalChime(start, limit, level, brightness = 1) {
  const notes = [
    [0, A5, 0.88, -0.23],
    [0.1875, D6, 1, 0.23],
  ];

  for (const [offset, frequency, weight, pan] of notes) {
    const t = start + offset;

    bellVoice(t, frequency, level * weight, pan, limit, brightness);

    for (let tap = 1; tap <= 4; tap++) {
      const echoTime = t + tap * 0.25;
      const echoPan = (tap % 2 === 1 ? 1 : -1) * (pan < 0 ? 0.72 : -0.72);

      bellVoice(
        echoTime,
        frequency * (tap % 2 === 1 ? 1.0007 : 0.9994),
        level * weight * 0.235 * 0.54 ** (tap - 1),
        echoPan,
        limit,
        brightness * 0.68,
      );
    }
  }

  bellVoice(start + 0.2, D6 * 2, level * 0.10, 0.5, limit, 0.7);
}

// -----------------------------------------------------------------------------
// Wide band-pass sci-fi transition
// -----------------------------------------------------------------------------

function whoosh(start, endTime, level) {
  const from = frame(start);
  const end = Math.min(N, frame(endTime));
  const length = end - from;

  let lowL = 0;
  let lowR = 0;
  let bandL = 0;
  let bandR = 0;
  let airL = 0;
  let airR = 0;

  let phaseL = 0;
  let phaseR = 0;
  let coefficient = 0;
  let airFilter = 0;

  for (let i = from; i < end; i++) {
    const j = i - from;
    const x = j / length;
    const rise = smooth(x / 0.78);
    const env = smooth(x / 0.13) * smooth((1 - x) / 0.32);
    const center = 130 + 5900 * rise * rise;

    if ((j & 31) === 0) {
      coefficient = 2 * Math.sin(Math.PI * center / SR);
      airFilter = pole(900 + 11000 * rise);
    }

    const nL = noise();
    const nR = noise();

    const highL = nL - lowL - 0.64 * bandL;
    const highR = nR - lowR - 0.64 * bandR;

    bandL += coefficient * highL;
    bandR += coefficient * highR;

    lowL += coefficient * bandL;
    lowR += coefficient * bandR;

    airL += airFilter * (nL - airL);
    airR += airFilter * (nR - airR);

    phaseL += (73.416 + 820 * rise * rise) * INV_SR;
    phaseR += (74.1 + 827 * rise * rise) * INV_SR;

    const pan = 0.64 * sin(x * 0.73 - 0.2);
    const amp = level * env * (0.55 + 0.45 * rise);

    L[i] +=
      amp *
      (1 - 0.38 * pan) *
      (0.52 * bandL + 0.29 * airL + 0.2 * sin(phaseL));

    R[i] +=
      amp *
      (1 + 0.38 * pan) *
      (0.52 * bandR + 0.29 * airR + 0.2 * sin(phaseR));
  }
}

// -----------------------------------------------------------------------------
// Groove arrangement
// -----------------------------------------------------------------------------

function groove(start, end, energetic = false, gridOrigin = start) {
  const roots = [38, 41, 43, 34, 33]; // D2, F2, G2, Bb1, A1

  const pattern = energetic
    ? [
        [0, 0.205, 1.00, 0],
        [3, 0.095, 0.54, 12],
        [4, 0.165, 0.80, 0],
        [6, 0.135, 0.68, 0],
        [8, 0.190, 0.92, 0],
        [10, 0.105, 0.55, 12],
        [11, 0.095, 0.45, 0],
        [12, 0.185, 0.80, 0],
        [15, 0.090, 0.54, 0],
      ]
    : [
        [0, 0.220, 1.00, 0],
        [3, 0.110, 0.48, 0],
        [6, 0.160, 0.63, 0],
        [8, 0.210, 0.84, 0],
        [11, 0.105, 0.43, 12],
        [14, 0.155, 0.62, 0],
      ];

  const firstBar = Math.floor((start - gridOrigin) / (BEAT * 4));

  for (let bar = firstBar; ; bar++) {
    const barTime = gridOrigin + bar * BEAT * 4;
    if (barTime >= end) break;

    const root = roots[((bar % roots.length) + roots.length) % roots.length];

    for (const [position, duration, velocity, offset] of pattern) {
      const t = barTime + position * STEP;
      if (t < start || t >= end) continue;

      bass(
        t,
        duration,
        root + offset,
        (energetic ? 0.255 : 0.195) * velocity,
        end,
      );
    }

    const kickPositions = energetic ? [0, 4, 8, 11, 12] : [0, 8, 14];

    for (const position of kickPositions) {
      const t = barTime + position * STEP;
      if (t < start || t >= end) continue;

      const accent = position % 4 === 0 ? 1 : 0.58;
      kick(t, (energetic ? 0.285 : 0.205) * accent, end);
    }

    for (let pos = 0; pos < 16; pos++) {
      const t = barTime + pos * STEP;
      if (t < start || t >= end) continue;

      if (pos % 2 === 0 || (energetic && pos % 4 === 3)) {
        const velocity = pos % 4 === 2 ? 1 : pos % 2 === 0 ? 0.57 : 0.33;

        hat(
          t,
          (energetic ? 0.085 : 0.054) * velocity,
          pos % 4 === 2 ? 0.31 : -0.27,
          energetic && pos === 14,
          end,
        );
      }

      if (pos === 4 || pos === 12) {
        rim(t, energetic ? 0.088 : 0.052, pos === 4 ? -0.13 : 0.13, end);
      }
    }

    const upper = energetic
      ? [62, 69, 72, 76, 74, 69, 65, 69]
      : [62, 69, 65, 72];

    const spacing = energetic ? 2 : 4;

    for (let k = 0; k < upper.length; k++) {
      const t = barTime + (k * spacing + 1) * STEP;
      if (t < start || t >= end) continue;

      pluck(
        t,
        energetic ? 0.175 : 0.145,
        upper[k],
        energetic ? 0.065 : 0.034,
        k % 2 === 0 ? -0.38 : 0.38,
        end,
      );
    }
  }
}

// -----------------------------------------------------------------------------
// I. Intro — D minor ninth, cinematic sub, sixteenth-note heist sequence
// -----------------------------------------------------------------------------

boom(0, Math.min(3.4, introEnd), D1, 0.52);

pad(0, introEnd, DM9, 0.235, {
  attack: 0.38,
  release: 0.48,
  lowCut: 280,
  highCut: 3100,
  detune: 8,
  shimmer: 0.16,
  pulse: 0.19,
});

arpeggio(
  0,
  introEnd,
  [
    62, 69, 65, 72,
    76, 69, 65, 69,
    62, 69, 72, 77,
    76, 72, 69, 65,
  ],
  0.121,
);

for (let k = 0; k * BEAT < introEnd; k++) {
  const t = k * BEAT;

  kick(t, k === 0 ? 0.22 : k % 4 === 0 ? 0.35 : 0.285, introEnd);

  if (t + STEP * 2 < introEnd) {
    hat(t + STEP * 2, 0.098, k % 2 === 0 ? 0.32 : -0.32, false, introEnd);
  }

  if (k > 0 && t + STEP * 3 < introEnd) {
    hat(t + STEP * 3, 0.041, -0.22, false, introEnd);
  }

  if (k % 2 === 1) {
    rim(t, 0.083, 0.12, introEnd);
  }
}

for (let t = 1; t < introEnd; t += BEAT) {
  bass(t, 0.255, 38, 0.205, introEnd);
}

// -----------------------------------------------------------------------------
// II. Cold open and Act 1 — restrained groove, isolated countdown, rising tension
// -----------------------------------------------------------------------------

groove(introEnd, act1Defuse, false);

countdown(introEnd + 0.2, coldEnd - 0.15, 0.335);
countdown(act1TickStart, act1Defuse, 0.36);

riser(Math.max(introEnd, act1Defuse - 3), act1Defuse, 0.155);

// -----------------------------------------------------------------------------
// III. Act 1 release — exactly 12,000 silent frames, then A5 → D6
// -----------------------------------------------------------------------------

defusalChime(release1, bumperStart, 0.365);

pad(release1, bumperStart, OPEN_D, 0.185, {
  attack: 0.88,
  release: 0.69,
  lowCut: 300,
  highCut: 1580,
  detune: 5,
  shimmer: 0.055,
});

for (let t = release1 + 0.75; t < bumperStart - 0.3; t += 1) {
  pluck(t, 0.68, 69, 0.055, -0.41, bumperStart, true);

  if (t + 0.375 < bumperStart) {
    pluck(t + 0.375, 0.64, 74, 0.047, 0.41, bumperStart, true);
  }
}

// -----------------------------------------------------------------------------
// IV. 3D bumper and Act 2 — spectral sweep, impact, energized groove
// -----------------------------------------------------------------------------

boom(bumperStart, Math.min(2.4, act2Defuse - bumperStart), D1, 0.51);
whoosh(bumperStart, bumperEnd, 0.245);

pad(bumperStart, bumperEnd, [50, 57, 60, 64], 0.167, {
  attack: 0.16,
  release: 0.24,
  lowCut: 290,
  highCut: 3900,
  detune: 10,
  shimmer: 0.21,
  pulse: 0.1,
});

kick(bumperStart, 0.32, bumperEnd);

groove(bumperEnd, act2Defuse, true, bumperStart);

countdown(act2TickStart, act2Defuse, 0.38);

riser(Math.max(bumperEnd, act2Defuse - 2.5), act2Defuse, 0.138);

// -----------------------------------------------------------------------------
// V. Act 2 release — 180 ms of digital silence, then brighter resolution
// -----------------------------------------------------------------------------

defusalChime(release2, outroStart, 0.395, 1.18);

pad(release2, outroStart, [50, 57, 62, 69, 76], 0.192, {
  attack: 0.65,
  release: 0.55,
  lowCut: 390,
  highCut: 2100,
  detune: 5.5,
  shimmer: 0.11,
});

for (let t = release2 + 0.625; t < outroStart - 0.2; t += 0.5) {
  const k = Math.round((t - release2 - 0.625) / 0.5);
  const notes = [69, 74, 76, 81];

  pluck(t, 0.52, notes[k & 3], 0.047, k % 2 ? 0.46 : -0.46, outroStart, true);
}

// -----------------------------------------------------------------------------
// VI. 3D outro — D major add9, deep impact, sparkling upper register
// -----------------------------------------------------------------------------

boom(outroStart, Math.min(3.6, totalDur - outroStart), D1, 0.48);

pad(outroStart, totalDur, D_ADD9, 0.255, {
  attack: 0.34,
  release: 0.32,
  lowCut: 420,
  highCut: 3400,
  detune: 6,
  shimmer: 0.16,
  pulse: 0.075,
});

arpeggio(
  outroStart,
  totalDur,
  [
    74, null, 81, 78,
    76, null, 81, 86,
    78, null, 76, 81,
    86, 81, 78, null,
  ],
  0.078,
  true,
);

bellVoice(outroStart + 0.025, hz(74), 0.145, -0.25, totalDur, 0.8);
bellVoice(outroStart + 0.15, hz(78), 0.105, 0.24, totalDur, 0.85);
bellVoice(outroStart + 0.275, hz(81), 0.095, 0.46, totalDur, 0.8);

for (let k = 0; ; k++) {
  const t = outroStart + k * BEAT;

  if (t >= totalDur - 1.2) break;

  if (k % 2 === 0) {
    kick(t, k === 0 ? 0.22 : 0.16, totalDur);
    bass(t, 0.36, k % 4 === 0 ? 38 : 33, 0.165, totalDur);
  }

  if (t + 0.25 < totalDur - 1.2) {
    hat(t + 0.25, 0.046, k % 2 === 0 ? 0.3 : -0.3, false, totalDur);
  }
}

// -----------------------------------------------------------------------------
// Mastering
// DC removal, gentle stereo-linked dynamic control, saturation, hard silence,
// exact end fade, and sample-peak normalization.
// -----------------------------------------------------------------------------

const fadeFrames = frame(1.2);
const fadeStart = Math.max(0, N - fadeFrames);

const dcCoefficient = Math.exp(-TAU * 18 / SR);
const compressorAttack = decay(0.0035);
const compressorRelease = decay(0.105);

let prevInL = 0;
let prevInR = 0;
let prevOutL = 0;
let prevOutR = 0;
let detector = 0;
let compressorGain = 1;
let peak = 0;

for (let i = 0; i < N; i++) {
  const silent =
    (i >= cut1Start && i < cut1End) ||
    (i >= cut2Start && i < cut2End);

  if (silent) {
    L[i] = 0;
    R[i] = 0;

    // Clear all state so no filter or compressor tails cross the hard cuts.
    prevInL = 0;
    prevInR = 0;
    prevOutL = 0;
    prevOutR = 0;
    detector = 0;
    compressorGain = 1;

    continue;
  }

  const inL = L[i];
  const inR = R[i];

  const dryL = inL - prevInL + dcCoefficient * prevOutL;
  const dryR = inR - prevInR + dcCoefficient * prevOutR;

  prevInL = inL;
  prevInR = inR;
  prevOutL = dryL;
  prevOutR = dryR;

  const magnitude = Math.max(Math.abs(dryL), Math.abs(dryR));
  const coeff = magnitude > detector ? compressorAttack : compressorRelease;

  detector = magnitude + coeff * (detector - magnitude);

  let desiredGain = 1;

  if (detector > 0.39) {
    desiredGain = 0.39 / detector;
    desiredGain = 0.58 + 0.42 * desiredGain;
  }

  compressorGain +=
    (desiredGain - compressorGain) *
    (desiredGain < compressorGain ? 0.011 : 0.00042);

  const drive = compressorGain * 1.43;

  let left = Math.tanh(dryL * drive);
  let right = Math.tanh(dryR * drive);

  if (i >= fadeStart) {
    const remaining = (N - 1 - i) / Math.max(1, N - 1 - fadeStart);
    const fade = smooth(remaining);

    left *= fade;
    right *= fade;
  }

  L[i] = left;
  R[i] = right;

  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}

if (!Number.isFinite(peak) || peak <= 0) {
  throw new Error('Mastering failed: invalid or empty audio signal.');
}

const normalization = TARGET_PEAK / peak;

// -----------------------------------------------------------------------------
// RIFF WAVE — little-endian, interleaved stereo PCM 16-bit
// -----------------------------------------------------------------------------

const CHANNELS = 2;
const BITS = 16;
const BLOCK_ALIGN = CHANNELS * (BITS / 8);
const DATA_BYTES = N * BLOCK_ALIGN;
const wav = Buffer.allocUnsafe(44 + DATA_BYTES);

wav.write('RIFF', 0, 4, 'ascii');
wav.writeUInt32LE(36 + DATA_BYTES, 4);
wav.write('WAVE', 8, 4, 'ascii');
wav.write('fmt ', 12, 4, 'ascii');
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(CHANNELS, 22);
wav.writeUInt32LE(SR, 24);
wav.writeUInt32LE(SR * BLOCK_ALIGN, 28);
wav.writeUInt16LE(BLOCK_ALIGN, 32);
wav.writeUInt16LE(BITS, 34);
wav.write('data', 36, 4, 'ascii');
wav.writeUInt32LE(DATA_BYTES, 40);

let pcmPeak = 0;
let offset = 44;

const pcmCeiling = Math.round(TARGET_PEAK * 32767);

for (let i = 0; i < N; i++) {
  const silent =
    (i >= cut1Start && i < cut1End) ||
    (i >= cut2Start && i < cut2End);

  let left = 0;
  let right = 0;

  if (!silent && i !== N - 1) {
    // TPDF dither is excluded from digital silence and fades with the outro.
    const ditherGain = i >= fadeStart
      ? smooth((N - 1 - i) / Math.max(1, N - 1 - fadeStart))
      : 1;

    const ditherL = (noise() + noise()) * 0.5 * ditherGain;
    const ditherR = (noise() + noise()) * 0.5 * ditherGain;

    left = Math.round(L[i] * normalization * 32767 + ditherL);
    right = Math.round(R[i] * normalization * 32767 + ditherR);

    left = Math.max(-pcmCeiling, Math.min(pcmCeiling, left));
    right = Math.max(-pcmCeiling, Math.min(pcmCeiling, right));
  }

  wav.writeInt16LE(left, offset);
  wav.writeInt16LE(right, offset + 2);

  pcmPeak = Math.max(pcmPeak, Math.abs(left), Math.abs(right));
  offset += BLOCK_ALIGN;
}

// -----------------------------------------------------------------------------
// Verify both the floating-point master and the final encoded PCM before writing.
// -----------------------------------------------------------------------------

function verifySilence(start, end, expectedFrames) {
  if (end - start !== expectedFrames) {
    throw new Error(`Unexpected silence length: ${end - start} frames.`);
  }

  let maxAbs = 0;

  for (let i = start; i < end; i++) {
    const position = 44 + i * BLOCK_ALIGN;

    maxAbs = Math.max(
      maxAbs,
      Math.abs(L[i]),
      Math.abs(R[i]),
      Math.abs(wav.readInt16LE(position)),
      Math.abs(wav.readInt16LE(position + 2)),
    );
  }

  if (maxAbs !== 0) {
    throw new Error(`Digital silence verification failed: maxAbs=${maxAbs}`);
  }

  return end - start;
}

const silentFramesVerified = verifySilence(cut1Start, cut1End, 12_000);
verifySilence(cut2Start, cut2End, 8_640);

if (
  wav.readInt16LE(wav.length - 4) !== 0 ||
  wav.readInt16LE(wav.length - 2) !== 0
) {
  throw new Error('Outro did not fade to digital zero.');
}

if (offset !== wav.length || pcmPeak <= 0) {
  throw new Error('Invalid encoded WAV payload.');
}

writeFileSync(outputPath, wav);

console.log(JSON.stringify({
  output: 'demo/soundtrack.wav',
  durationSec: N / SR,
  sampleRate: SR,
  peakDb: Number((20 * Math.log10(pcmPeak / 32767)).toFixed(3)),
  silentFramesVerified,
}));
