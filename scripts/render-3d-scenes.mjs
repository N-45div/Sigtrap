// scripts/render-3d-scenes.mjs
// Node.js 24+ · Windows · Chrome or Edge · ffmpeg on PATH

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WIDTH = 1920, HEIGHT = 1080, FPS = 30;
const demo = fileURLToPath(new URL('../demo/', import.meta.url));
const htmlPath = join(demo, 'scene-3d.html');
const browser = [
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
].find(existsSync);

if (!browser) throw new Error('Google Chrome or Microsoft Edge is required.');

function scene() {
  const c = document.querySelector('canvas').getContext('2d', { alpha: false });
  const W = 1920, H = 1080, PI = Math.PI, TAU = PI * 2;
  const RED = '#ff3b5c', GOLD = '#facc15', BLUE = '#38bdf8', GREEN = '#2dd4a0';
  const WHITE = '#f1f6ff', MUTED = '#a9bbcf', BG = '#06090f';
  const UI = '"Segoe UI", sans-serif', MONO = 'Consolas, monospace';
  const { sin, cos, pow, floor, max, min } = Math;
  const clamp = x => max(0, min(1, x));
  const smooth = x => (x = clamp(x), x * x * (3 - 2 * x));
  const ease = x => 1 - pow(1 - clamp(x), 3);
  const mix = (a, b, t) => a + (b - a) * t;
  const frac = x => x - floor(x);
  const rand = n => frac(sin(n * 127.1 + 311.7) * 43758.5453);
  const tint = (color, a) => color + Math.round(clamp(a) * 255).toString(16).padStart(2, '0');
  let time, phase, yaw, pitch, distance, horizon, faces;

  function project(x, y, z) {
    const X = x * cos(yaw) - z * sin(yaw);
    const Z = x * sin(yaw) + z * cos(yaw);
    const Y = y * cos(pitch) - Z * sin(pitch);
    const depth = distance + Z * cos(pitch) + y * sin(pitch);
    const s = 1250 / max(40, depth);
    return { x: 960 + X * s, y: horizon + Y * s, s, depth };
  }

  function glow(x, y, r, color, alpha = 1) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, tint(color, alpha));
    g.addColorStop(.28, tint(color, alpha * .42));
    g.addColorStop(1, tint(color, 0));
    c.fillStyle = g;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  function dot(x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
  }

  function path(points, stroke, width = 1, fill = null, closed = false) {
    c.beginPath();
    points.forEach(({ x, y }, i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
    if (closed) c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
  }

  function line3(a, b, color, width = 1) {
    path([project(...a), project(...b)], color, width);
  }

  function rect(x, y, w, h, r, fill, stroke, width = 1) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
  }

  function text(str, x, y, size, color = WHITE, weight = 600, font = UI, align = 'center') {
    c.font = `${weight} ${size}px ${font}`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(str, x, y);
  }

  function plane(x, y, z, draw, angle = 0) {
    const p = project(x, y, z);
    const a = project(x + cos(angle), y, z + sin(angle));
    const b = project(x, y + 1, z);
    c.save();
    c.transform(a.x - p.x, a.y - p.y, b.x - p.x, b.y - p.y, p.x, p.y);
    draw();
    c.restore();
  }

  function face(vertices, fill, edge) {
    const points = vertices.map(v => project(...v));
    faces.push({ points, fill, edge, d: points.reduce((s, p) => s + p.depth, 0) / points.length });
  }

  function extrude(shape, front, back, fill, side, edge) {
    const a = shape.map(([x, y]) => [x, y, front]);
    const b = shape.map(([x, y]) => [x, y, back]);
    face(b, side, edge);
    a.forEach((v, i) => {
      const j = (i + 1) % a.length;
      face([v, a[j], b[j], b[i]], side, edge);
    });
    face(a, fill, edge);
  }

  function flush() {
    faces.sort((a, b) => b.d - a.d);
    for (const f of faces) path(f.points, f.edge, 1.5, f.fill, true);
    faces = [];
  }

  function background(accent, success = false) {
    c.fillStyle = BG;
    c.fillRect(0, 0, W, H);
    glow(960, 410, 1000, accent, .105);
    glow(450, 300, 700, '#19418c', .13);
    glow(1530, 490, 620, accent, .065);
    c.save();
    c.beginPath();
    c.rect(0, 0, W, 850);
    c.clip();
    for (let i = -22; i <= 22; i++) {
      line3([i * 90, 238, -570], [i * 90, 238, 2700], tint(accent, .105));
    }
    for (let i = 0; i < 38; i++) {
      const z = i * 90 - 570 + (time * 23) % 90;
      line3([-2300, 238, z], [2300, 238, z], tint(accent, .12 * (1 - i / 42)));
    }
    c.restore();
    const fade = c.createLinearGradient(0, 590, 0, 880);
    fade.addColorStop(0, tint(BG, 0));
    fade.addColorStop(1, BG);
    c.fillStyle = fade;
    c.fillRect(0, 590, W, 490);
    for (let i = 0; i < 155; i++) {
      const x = rand(i) * W + 14 * sin(time * .4 + i);
      const y = frac(rand(i + 500) - time * (success ? .055 : .012)) * 860;
      const a = (.2 + .6 * rand(i + 100)) * smooth(y / 100) * smooth((850 - y) / 180);
      const r = .6 + rand(i + 70) * 1.7;
      dot(x, y, r, tint(i % 4 ? accent : WHITE, a));
      if (i % 9 === 0) glow(x, y, 12, accent, a * .35);
    }
  }

  function folder(success) {
    const accent = success ? GREEN : '#f5b942';
    const grad = c.createLinearGradient(0, 240, 0, 660);
    grad.addColorStop(0, success ? '#126d59' : '#ffda72');
    grad.addColorStop(1, success ? '#07342f' : '#c78019');
    const p = project(0, 40, 0);
    glow(p.x, p.y, 480 * p.s, accent, .18);
    extrude([[-250,-125],[-236,-143],[-83,-143],[-42,-104],[223,-104],
      [241,-86],[241,143],[225,157],[-235,157],[-250,142]],
      20, 68, success ? '#105441' : '#e69a25', success ? '#062e27' : '#845016', accent);
    flush();
    extrude([[-225,-81],[221,-81],[221,108],[-225,108]],
      0, 12, success ? '#87dfc7' : '#e8edf5', '#536578', '#b8cad7');
    flush();
    extrude([[-250,-54],[-235,-69],[242,-69],[254,-55],[237,160],
      [224,174],[-224,174],[-238,160]],
      -52, -10, grad, success ? '#085441' : '#9f6015', accent);
    flush();
    plane(0, 0, -56, () => {
      rect(-209, -42, 418, 188, 13, success ? '#062a25' : '#111721', tint(accent, .85), 2);
      if (success) {
        c.shadowColor = GREEN;
        c.shadowBlur = 22;
        path([{x:-27,y:9},{x:-7,y:29},{x:34,y:-14}], GREEN, 9);
        c.shadowBlur = 0;
        text('DEFUSED', 0, 85, 57, GREEN, 800);
      } else {
        text('DEFUSE ME', 0, -9, 25, '#ffdb83', 800, MONO);
        rect(-155, 14, 310, 104, 10, '#130b14', '#632334', 2);
        const timer = '00:' + (25 - min(2, floor(time / 1.8)));
        c.shadowColor = RED;
        c.shadowBlur = 24;
        text(timer, 0, 66, 78, RED, 700, MONO);
        c.shadowBlur = 0;
        for (const x of [-184, 184]) {
          for (const y of [-18, 122]) dot(x, y, 4, '#637184');
        }
      }
    });
  }

  function bezier(points, t) {
    const u = 1 - t;
    return points[0].map((v, i) => u ** 3 * v + 3 * u * u * t * points[1][i]
      + 3 * u * t * t * points[2][i] + t ** 3 * points[3][i]);
  }

  function sparks(p, color, count = 12, strength = 1) {
    for (let i = 0; i < count; i++) {
      const t = frac(time * 2.7 + rand(i + 80));
      const a = rand(i + 51) * TAU;
      const d = t * (18 + rand(i + 90) * 62) * strength;
      const x = p.x + cos(a) * d, y = p.y + sin(a) * d + 27 * t * t;
      const alpha = (1 - t) * strength;
      path([{x,y},{x:x - cos(a)*8,y:y - sin(a)*8}], tint(color, alpha), 2);
      glow(x, y, 7, color, alpha * .65);
    }
  }

  function cable(points, color, offset = 0, current = true) {
    const curve = t => project(...bezier(points, t));
    const pts = Array.from({ length: 65 }, (_, i) => curve(i / 64));
    const s = pts[32].s;
    c.save();
    c.shadowColor = color;
    c.shadowBlur = 22;
    path(pts, tint(color, .36), 18 * s);
    c.shadowBlur = 0;
    path(pts, '#080d15', 16 * s);
    path(pts, color, 10 * s);
    path(pts.map(p => ({ x: p.x, y: p.y - 2 * s })), '#ffffff66', 2 * s);
    c.restore();
    if (current) {
      for (let i = 0; i < 4; i++) {
        const p = curve(frac(time * .43 + i / 4 + offset));
        glow(p.x, p.y, 23 * s, color, .9);
        dot(p.x, p.y, 3.4 * s, WHITE);
      }
    }
    return pts.at(-1);
  }

  function card(x, y, z, angle, title, code, color) {
    plane(x, y + sin(time * 1.3 + x) * 7, z, () => {
      rect(-214, -52, 428, 112, 14, '#03070dcc', '#243449', 2);
      rect(-214, -59, 428, 112, 14, '#0d1828', tint(color, .72), 1.6);
      dot(-188, -32, 5, color);
      text(title, -172, -32, 16, color, 700, MONO, 'left');
      rect(-193, -12, 386, 1, 0, '#27384c');
      text(code, -193, 19, 19, '#deebff', 500, MONO, 'left');
    }, angle);
  }

  function intro() {
    yaw = -.19 + .27 * smooth(phase);
    pitch = -.105 + .025 * phase;
    distance = 1510 - 235 * ease(phase);
    horizon = 422;
    background(BLUE);
    folder(false);
    const wires = [
      [[-205,126,-65],[-395,195,-145],[-405,-202,-80],[-210,-108,-14]],
      [[-65,166,-62],[-215,282,-145],[130,262,-130],[88,166,-64]],
      [[205,126,-65],[395,208,-155],[412,-185,-60],[205,-90,-15]],
    ];
    wires.forEach((wire, i) => {
      wire[1][1] += sin(time * 2 + i) * 8;
      const color = [RED, GOLD, BLUE][i];
      const end = cable(wire, color, i * .19);
      for (const v of [wire[0], wire[3]]) {
        const p = project(...v);
        dot(p.x, p.y, 12 * p.s, '#152030');
        dot(p.x, p.y, 7 * p.s, color);
        glow(p.x, p.y, 27, color, .48);
      }
      if (i !== 1) sparks(end, color, 8, .72);
    });
    card(-662, -105, 85, .15, 'OpenUI Lang  /  01', 'root = Bomb("TEST_TAMPER", ...)', BLUE);
    card(666, 65, 80, -.15, 'OpenUI Lang  /  02', 'w1 = Wire("red", ...)', RED);
    rect(523, 55, 874, 56, 28, '#0d1725', '#29415d', 1.5);
    text('BURN THE CHAT · WILDCARD   |   @openuidev/lang-core + NEBIUS', 960, 83, 21, '#c7dcf4', 600, MONO);
    const lift = 24 * (1 - ease(time / .8));
    text('SIGTRAP — CUT THE WRONG WIRE', 960, 831 + lift, 78, WHITE, 800);
    text('My AI tried to cheat on a test. OpenUI turned Windows File Explorer into a bomb.',
      960, 924 + lift, 32, MUTED, 500);
    rect(869, 989, 182 * ease(time / 1.1), 3, 2, RED);
  }

  function ring(y, radius, color, width, rotation = 0) {
    const pts = Array.from({ length: 97 }, (_, i) => {
      const a = i / 96 * TAU + rotation;
      return project(radius * cos(a), y, radius * sin(a));
    });
    path(pts, color, width);
  }

  function bumper() {
    yaw = -.7 + phase * 1.8;
    pitch = -.24;
    distance = 1550 - 330 * ease(phase * 2);
    horizon = 376;
    background('#ff9738');
    const amber = '#ffae43';
    glow(960, 380, 440, '#ff751b', .15);
    for (let i = 0; i < 32; i++) {
      const a = i / 32 * TAU + time * .8;
      const x = 202 * cos(a), z = 202 * sin(a);
      line3([x,-151,z], [x,151,z], tint(amber, .22 + .47 * (1 - sin(a + yaw)) / 2), 1.8);
    }
    for (let i = -3; i <= 3; i++) ring(i * 50, 202, tint(amber, i % 3 ? .35 : .92), i % 3 ? 1.5 : 3);
    for (const y of [-150, 0, 150]) ring(y, 185, '#ffbd6580', 1.3);
    const scan = -164 + 328 * (.5 - .5 * cos(phase * TAU));
    c.save();
    c.shadowColor = RED;
    c.shadowBlur = 26;
    ring(scan, 228, RED, 6);
    ring(scan, 235, '#ffbe64', 2);
    c.restore();
    rect(783, 336, 354, 79, 12, '#120f14f5', amber, 2);
    text('001_init.sql', 960, 376, 39, '#ffd18c', 700, MONO);
    const shift = 100 * (1 - ease(time / .47));
    text('NEW TRAP DETECTED · SCOPE_DRIFT', 960 + shift, 739, 68, WHITE, 800);
    text('Nebius generates a brand-new Explorer bomb live', 960, 828, 36, '#ffc38d', 500);
    const sweep = ease(phase / .24) + smooth((phase - .8) / .2);
    const x = -460 + sweep * 1450;
    c.save();
    c.translate(x, 0);
    c.transform(1, 0, -.28, 1, 0, 0);
    const g = c.createLinearGradient(0, 0, 340, 0);
    g.addColorStop(0, '#ff3b5c00');
    g.addColorStop(.92, '#ff61262b');
    g.addColorStop(1, '#ffad435c');
    c.fillStyle = g;
    c.fillRect(0, 0, 340, H);
    c.fillStyle = '#ffad4388';
    c.fillRect(338, 0, 3, H);
    c.restore();
  }

  function outro() {
    yaw = .19 - .27 * smooth(phase);
    pitch = -.09;
    distance = 1120 + 420 * ease(phase);
    horizon = 304;
    background(GREEN, true);
    folder(true);
    const fall = clamp((time - .3) / 2.25);
    const drop = fall * fall * 610;
    const left = [-45 - fall * 115, 220 + drop, -125];
    const right = [45 + fall * 145, 220 + drop * 1.1, -125];
    c.save();
    c.globalAlpha = 1 - smooth((fall - .42) / .58);
    const a = cable([[-217,121,-65],[-325,202,-90],[-147,220+drop*.5,-110],left], RED, 0, false);
    const b = cable([[217,121,-65],[325,202,-90],[147,220+drop*.5,-110],right], RED, 0, false);
    sparks(a, '#ff915e', 16, 1 - fall);
    sparks(b, RED, 16, 1 - fall);
    c.restore();
    const lift = 20 * (1 - ease(time / 1.2));
    text('“There is no game window.', 960, 618 + lift, 67, WHITE, 750);
    text('There is no game engine.', 960, 699 + lift, 67, WHITE, 750);
    text('Those are files.”', 960, 786 + lift, 77, GREEN, 800);
    rect(666, 862, 588, 1, 0, '#244237');
    text('SIGTRAP — Cut the Wrong Wire   ·   OpenUI (@openuidev/lang-core) + Nebius',
      960, 921, 27, '#cbdbeb', 600);
    text('sigtrap.ndivij2004.workers.dev   ·   github.com/N-45div/Sigtrap',
      960, 978, 24, '#8fb8ae', 500, MONO);
  }

  window.renderFrame = (name, t, duration) => {
    time = t;
    phase = clamp(t / (duration - 1 / 30));
    faces = [];
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    ({ intro, bumper, outro })[name]();
    c.restore();
    return true;
  };
}

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>SIGTRAP — Cut the Wrong Wire</title>
<style>*{margin:0}body{overflow:hidden;background:#06090f}canvas{display:block}</style>
</head><body><canvas width="1920" height="1080"></canvas>
<script>(${scene.toString()})();</script></body></html>`;

function launch(profile) {
  return spawn(browser, [
    '--headless=new', '--disable-gpu', '--remote-debugging-port=0',
    '--window-size=1920,1080', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
}

function debuggerPort(child) {
  return new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => finish(new Error('Chrome startup timed out')), 20000);
    const fail = err => finish(err);
    const exited = code => fail(new Error(`Chrome exited during startup (${code})`));
    function finish(err, port) {
      clearTimeout(timer);
      child.off('error', fail);
      child.off('exit', exited);
      child.stderr.off('data', read);
      child.stderr.resume();
      err ? reject(err) : resolve(port);
    }
    function read(chunk) {
      log += chunk;
      const match = log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) finish(null, match[1]);
    }
    child.once('error', fail);
    child.once('exit', exited);
    child.stderr.on('data', read);
  });
}

async function connect(port) {
  const base = `http://127.0.0.1:${port}/json`;
  const request = async (path, method = 'GET') => {
    const res = await fetch(base + path, { method, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`DevTools HTTP ${res.status}`);
    return res.json();
  };
  const page = (await request('/list')).find(p => p.type === 'page')
    ?? await request('/new?about:blank', 'PUT');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await once(ws, 'open', { signal: AbortSignal.timeout(10000) });
  let id = 0;
  const pending = new Map();
  function wait(key, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(key);
        reject(new Error(`CDP timeout: ${label}`));
      }, 60000);
      pending.set(key, (err, result) => {
        clearTimeout(timer);
        pending.delete(key);
        err ? reject(err) : resolve(result);
      });
    });
  }
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    pending.get(m.id ?? m.method)?.(m.error && new Error(m.error.message), m.result ?? m.params);
  };
  ws.onclose = ws.onerror = () => {
    for (const done of pending.values()) done(new Error('DevTools disconnected'));
  };
  function call(method, params = {}) {
    if (ws.readyState !== WebSocket.OPEN) throw new Error('DevTools socket closed');
    const result = wait(++id, method);
    ws.send(JSON.stringify({ id, method, params }));
    return result;
  }
  return { ws, call, wait };
}

async function render(call, name, frames) {
  const output = join(demo, `3d-${name}.mp4`);
  const ff = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-vcodec', 'png', '-r', String(FPS), '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '17',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output,
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
  const finished = once(ff, 'close');
  finished.catch(() => {});
  let failure;
  ff.on('error', err => { failure = err; });
  ff.stdin.on('error', err => { failure = err; });
  try {
    for (let i = 0; i < frames; i++) {
      if (failure) throw failure;
      const { exceptionDetails } = await call('Runtime.evaluate', {
        expression: `window.renderFrame('${name}',${i / FPS},${frames / FPS})`,
        returnByValue: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      if (failure) throw failure;
      if (!ff.stdin.write(Buffer.from(data, 'base64'))) {
        await once(ff.stdin, 'drain', { signal: AbortSignal.timeout(60000) });
      }
      if (i % 15 === 0) process.stdout.write(`\r${name}  ${i + 1}/${frames}`);
    }
    ff.stdin.end();
    const [code] = await finished;
    if (failure) throw failure;
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
    console.log(`\r${name}  ${frames}/${frames}  ${output}`);
  } finally {
    if (ff.exitCode === null && ff.signalCode === null) ff.kill();
  }
}

await mkdir(demo, { recursive: true });
await writeFile(htmlPath, html, 'utf8');
const profile = await mkdtemp(join(tmpdir(), 'sigtrap-3d-'));
let chrome, connection;
try {
  chrome = launch(profile);
  connection = await connect(await debuggerPort(chrome));
  const { call, wait } = connection;
  await call('Emulation.setDeviceMetricsOverride', {
    width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
  });
  await call('Page.enable');
  const [nav] = await Promise.all([
    call('Page.navigate', { url: pathToFileURL(htmlPath).href }),
    wait('Page.loadEventFired', 'Page.loadEventFired'),
  ]);
  if (nav.errorText) throw new Error(nav.errorText);
  const ready = await call('Runtime.evaluate', {
    expression: 'document.fonts.ready.then(() => typeof window.renderFrame === "function")',
    awaitPromise: true, returnByValue: true,
  });
  if (!ready.result.value) throw new Error('Scene initialization failed');
  for (const [name, frames] of [['intro', 165], ['bumper', 54], ['outro', 165]]) {
    await render(call, name, frames);
  }
} finally {
  if (connection?.ws.readyState === WebSocket.OPEN) {
    connection.ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
    connection.ws.close();
  }
  if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
    const exited = once(chrome, 'exit').catch(() => {});
    const timer = setTimeout(() => chrome.kill(), 3000);
    await exited;
    clearTimeout(timer);
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
