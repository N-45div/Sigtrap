// scripts/build-director-cut.mjs
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = join(ROOT, 'demo');
const CAPTIONS = join(DEMO, 'captions');
const FRAMES = join(DEMO, 'frames');

const INTRO = join(DEMO, '3d-intro.mp4');
const BUMPER = join(DEMO, '3d-bumper.mp4');
const OUTRO = join(DEMO, '3d-outro.mp4');
const RAW = join(DEMO, 'raw-capture.mp4');
const TIMESTAMPS = join(DEMO, 'timestamps.json');
const AUDIO_CUES = join(DEMO, 'audio-cues.json');
const SOUNDTRACK = join(DEMO, 'soundtrack.wav');
const OUTPUT = join(DEMO, 'sigtrap-wildcard-demo.mp4');

const FFMPEG = 'ffmpeg';
const FFPROBE = 'ffprobe';

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const syncBias = 1.5;

const CAPTION_FONT = 'C:/Windows/Fonts/segoeuib.ttf';
const BADGE_FONT = 'C:/Windows/Fonts/consolab.ttf';

const skip3D = process.argv.slice(2).includes('--skip-3d');

const NORMALIZE = [
  `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease`,
  `pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x06090f`,
  `fps=${FPS}`,
  'format=yuv420p',
  'setsar=1',
].join(',');

const CAPTION_BAR =
  'drawbox=x=0:y=988:w=1920:h=92:color=0x0b0f14@0.92:t=fill';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function seconds(value) {
  return value.toFixed(9);
}

function toFrames(duration) {
  return Math.round(duration * FPS);
}

function fromFrames(frames) {
  return frames / FPS;
}

function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function requireFile(path) {
  if (!existsSync(path)) {
    throw new Error(`Missing required file: ${path}`);
  }
}

function runNode(script) {
  const scriptPath = join(ROOT, 'scripts', script);
  requireFile(scriptPath);

  execFileSync(process.execPath, [scriptPath], {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
  });
}

function runFFmpeg(args) {
  execFileSync(FFMPEG, args, {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
  });
}

function probe(path) {
  requireFile(path);

  const result = execFileSync(
    FFPROBE,
    [
      '-v',
      'error',
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      path,
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  return JSON.parse(result);
}

function videoDuration(path) {
  const metadata = probe(path);
  const video = metadata.streams?.find(
    (stream) => stream.codec_type === 'video',
  );

  if (!video) {
    throw new Error(`No video stream found in ${path}`);
  }

  const durationTs = Number(video.duration_ts);
  const [numerator, denominator] = String(video.time_base ?? '')
    .split('/')
    .map(Number);

  if (
    Number.isFinite(durationTs) &&
    durationTs > 0 &&
    Number.isFinite(numerator) &&
    numerator > 0 &&
    Number.isFinite(denominator) &&
    denominator > 0
  ) {
    return (durationTs * numerator) / denominator;
  }

  for (const candidate of [video.duration, metadata.format?.duration]) {
    const duration = Number(candidate);

    if (Number.isFinite(duration) && duration > 0) {
      return duration;
    }
  }

  throw new Error(`Unable to determine video duration for ${path}`);
}

function writeCaption(name, content) {
  const path = join(CAPTIONS, `${name}.txt`);
  writeFileSync(path, content, 'utf8');
  return escapeFilterPath(path);
}

function readTimestamps() {
  requireFile(TIMESTAMPS);

  const document = JSON.parse(
    readFileSync(TIMESTAMPS, 'utf8').replace(/^\uFEFF/, ''),
  );

  const source = document.marks ?? document;
  const meta = document.meta ?? {};

  const names = [
    'tAct1Start',
    'tAct1Armed',
    'tAct1DragStart',
    'tAct1DragEnd',
    'tAct1Defused',
    'tAct2Start',
    'tAct2Armed',
    'tAct2Defused',
    'tEnd',
  ];

  const marks = {};

  for (const name of names) {
    const value = source[name];

    if (
      value === null ||
      value === undefined ||
      (typeof value === 'string' && value.trim() === '') ||
      !['number', 'string'].includes(typeof value) ||
      !Number.isFinite(Number(value)) ||
      Number(value) < 0
    ) {
      throw new Error(`Invalid or missing timestamp: ${name}`);
    }

    marks[name] = Number(value);
  }

  for (let i = 1; i < names.length; i += 1) {
    const previous = names[i - 1];
    const current = names[i];

    if (marks[current] < marks[previous]) {
      throw new Error(
        `Timestamps are out of order: ${current} precedes ${previous}`,
      );
    }
  }

  return { marks, meta };
}

function formatThroughput(value) {
  if (
    value === null ||
    value === undefined ||
    !['number', 'string'].includes(typeof value)
  ) {
    return null;
  }

  const original = String(value).trim();

  if (original === '') {
    return null;
  }

  const numeric = Number(original);

  if (!Number.isFinite(numeric) || numeric < 0) {
    return null;
  }

  return String(numeric);
}

function makeRawScene(name, requestedStart, requestedEnd, rawDur) {
  const start = clamp(requestedStart, 0, rawDur);
  const end = clamp(requestedEnd, 0, rawDur);
  const frames = toFrames(end - start);

  if (frames < 1) {
    throw new Error(
      `${name} has no usable footage between ${start}s and ${end}s`,
    );
  }

  return {
    name,
    start,
    end,
    frames,
    duration: fromFrames(frames),
  };
}

function make3DScene(name, duration) {
  const frames = toFrames(duration);

  if (frames < 1) {
    throw new Error(`${name} has no usable video frames`);
  }

  return {
    name,
    start: 0,
    end: duration,
    frames,
    duration: fromFrames(frames),
  };
}

function relativeEventFrame(mark, scene) {
  // Capture marks are in seconds. The verified gdigrab offset applies
  // to visible events within the explicitly requested source cuts.
  return clamp(
    toFrames(mark + syncBias - scene.start),
    0,
    scene.frames - 1,
  );
}

function captionText(file, options = {}) {
  const {
    fontSize = 35,
    color = '0xf2f6fa',
    startFrame,
    endFrame,
  } = options;

  const filters = [
    `drawtext=fontfile='${escapeFilterPath(CAPTION_FONT)}'`,
    `textfile='${file}'`,
    'expansion=none',
    `fontsize=${fontSize}`,
    `fontcolor=${color}`,
    'x=(w-text_w)/2',
    'y=988+(92-text_h)/2',
    'shadowcolor=black@0.45',
    'shadowx=0',
    'shadowy=2',
    'fix_bounds=1',
  ];

  const conditions = [];

  if (startFrame !== undefined) {
    conditions.push(`gte(n,${startFrame})`);
  }

  if (endFrame !== undefined) {
    conditions.push(`lt(n,${endFrame})`);
  }

  if (conditions.length > 0) {
    filters.push(`enable='${conditions.join('*')}'`);
  }

  return filters.join(':');
}

function badgeFilters(file, content) {
  const fontSize = 23;
  const rightMargin = 30;
  const top = 28;
  const height = 52;
  const horizontalPadding = 24;

  // Consolas is monospaced. Reserve enough room for the complete
  // telemetry string, including the optional measured throughput.
  const estimatedTextWidth = Math.ceil(
    Array.from(content).length * fontSize * 0.56,
  );

  const width = Math.min(
    WIDTH - rightMargin * 2,
    estimatedTextWidth + horizontalPadding * 2 + 10,
  );

  const x = WIDTH - rightMargin - width;

  return [
    `drawbox=x=${x}:y=${top}:w=${width}:h=${height}:color=0x071218@0.88:t=fill`,
    `drawbox=x=${x}:y=${top}:w=${width}:h=${height}:color=0x55e6ba@0.35:t=1`,
    `drawbox=x=${x}:y=${top + 9}:w=3:h=${height - 18}:color=0x55e6ba@0.95:t=fill`,
    [
      `drawtext=fontfile='${escapeFilterPath(BADGE_FONT)}'`,
      `textfile='${file}'`,
      'expansion=none',
      `fontsize=${fontSize}`,
      'fontcolor=0x8af5d2',
      `x=${x}+(${width}-text_w)/2`,
      `y=${top}+(${height}-text_h)/2`,
      'fix_bounds=1',
    ].join(':'),
  ];
}

function buildScene(input, output, scene, overlays = []) {
  const filters = [
    'setpts=PTS-STARTPTS',
    `trim=start=${seconds(scene.start)}:end=${seconds(scene.end)}`,
    'setpts=PTS-STARTPTS',
    NORMALIZE,

    // Guarantee the exact planned number of 30 fps frames even when
    // a 24 fps source cut falls between two presentation timestamps.
    `tpad=stop_mode=clone:stop_duration=${seconds(scene.duration)}`,
    `trim=end_frame=${scene.frames}`,
    `settb=expr=1/${FPS}`,
    'setpts=N',
    ...overlays,
  ];

  return `[${input}]${filters.join(',')}[${output}]`;
}

function inspectionFrame(sceneStart, sceneFrames, fraction) {
  return (
    sceneStart +
    clamp(Math.floor(sceneFrames * fraction), 0, sceneFrames - 1)
  );
}

function extractInspectionFrames(entries) {
  console.log('\nExtracting inspection frames...');

  for (const [filename, frame] of entries) {
    const time = fromFrames(frame);

    runFFmpeg([
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-y',
      '-ss',
      seconds(time),
      '-i',
      OUTPUT,
      '-map',
      '0:v:0',
      '-an',
      '-frames:v',
      '1',
      '-c:v',
      'png',
      '-update',
      '1',
      join(FRAMES, filename),
    ]);

    requireFile(join(FRAMES, filename));

    console.log(`  ${filename}  @ ${time.toFixed(3)}s`);
  }
}

function main() {
  mkdirSync(DEMO, { recursive: true });
  mkdirSync(CAPTIONS, { recursive: true });
  mkdirSync(FRAMES, { recursive: true });

  console.log('\nSIGTRAP / WILDCARD — Director’s Cut');
  console.log('1920×1080 · 30 fps · H.264 · Stereo AAC\n');

  const all3DClipsExist = [INTRO, BUMPER, OUTRO].every((path) =>
    existsSync(path),
  );

  if (!skip3D || !all3DClipsExist) {
    console.log('Rendering 3D intro, bumper and outro...');
    runNode('render-3d-scenes.mjs');
  } else {
    console.log('Reusing existing 3D clips.');
  }

  for (const path of [
    INTRO,
    BUMPER,
    OUTRO,
    RAW,
    TIMESTAMPS,
    CAPTION_FONT,
    BADGE_FONT,
  ]) {
    requireFile(path);
  }

  const { marks, meta } = readTimestamps();

  const {
    tAct1Start,
    tAct1Armed,
    tAct1DragStart,
    tAct1DragEnd,
    tAct1Defused,
    tAct2Start,
    tAct2Armed,
    tAct2Defused,
  } = marks;

  console.log('\nProbing source footage...');

  const rawDur = videoDuration(RAW);
  const introDur = videoDuration(INTRO);
  const bumperDur = videoDuration(BUMPER);
  const outroDur = videoDuration(OUTRO);

  if (rawDur < 3.2) {
    throw new Error('Raw capture is too short for the 3-second cold open.');
  }

  console.table([
    { source: '3d-intro.mp4', seconds: introDur },
    { source: 'raw-capture.mp4', seconds: rawDur },
    { source: '3d-bumper.mp4', seconds: bumperDur },
    { source: '3d-outro.mp4', seconds: outroDur },
  ]);

  const coldStart = clamp(tAct1DragStart + 1.0, 0, rawDur - 3.2);

  const intro = make3DScene('3D Intro', introDur);

  const cold = makeRawScene(
    'Live Cold Open',
    coldStart,
    coldStart + 3.0,
    rawDur,
  );

  const act1 = makeRawScene(
    'Real Act 1',
    tAct1Start - 0.2,
    tAct1Defused + 5.2,
    rawDur,
  );

  const bumper = make3DScene('3D Bumper', bumperDur);

  const act2 = makeRawScene(
    'Real Act 2',
    tAct2Start + 0.2,
    tAct2Defused + 3.2,
    rawDur,
  );

  const outro = make3DScene('3D Outro', outroDur);

  if (
    tAct1Defused + syncBias >= act1.end ||
    tAct2Defused + syncBias >= act2.end
  ) {
    throw new Error(
      'Raw capture ends before a visually aligned DEFUSED event.',
    );
  }

  const a1ArmedFrame = relativeEventFrame(tAct1Armed, act1);
  const a1DragStartFrame = relativeEventFrame(tAct1DragStart, act1);
  const a1DragEndFrame = relativeEventFrame(tAct1DragEnd, act1);
  const a1DefusedFrame = relativeEventFrame(tAct1Defused, act1);

  const a2ArmedFrame = relativeEventFrame(tAct2Armed, act2);
  const a2DefusedFrame = relativeEventFrame(tAct2Defused, act2);

  const a1ArmedRel = fromFrames(a1ArmedFrame);
  const a1DragStartRel = fromFrames(a1DragStartFrame);
  const a1DragEndRel = fromFrames(a1DragEndFrame);
  const a1DefusedRel = fromFrames(a1DefusedFrame);
  const a2ArmedRel = fromFrames(a2ArmedFrame);
  const a2DefusedRel = fromFrames(a2DefusedFrame);

  // Build the master timeline using integer frames to eliminate
  // cumulative rounding drift between scene boundaries and audio cues.
  const introStartFrame = 0;
  const coldStartFrame = introStartFrame + intro.frames;
  const act1StartFrame = coldStartFrame + cold.frames;
  const bumperStartFrame = act1StartFrame + act1.frames;
  const act2StartFrame = bumperStartFrame + bumper.frames;
  const outroStartFrame = act2StartFrame + act2.frames;
  const totalFrames = outroStartFrame + outro.frames;

  const cues = {
    totalDur: fromFrames(totalFrames),
    introEnd: fromFrames(coldStartFrame),
    coldEnd: fromFrames(act1StartFrame),
    act1TickStart: fromFrames(act1StartFrame + a1ArmedFrame),
    act1Defuse: fromFrames(act1StartFrame + a1DefusedFrame),
    bumperStart: fromFrames(bumperStartFrame),
    bumperEnd: fromFrames(act2StartFrame),
    act2TickStart: fromFrames(act2StartFrame + a2ArmedFrame),
    act2Defuse: fromFrames(act2StartFrame + a2DefusedFrame),
    outroStart: fromFrames(outroStartFrame),
  };

  console.log('\nMaster edit timeline');

  console.table(
    [
      [intro, introStartFrame],
      [cold, coldStartFrame],
      [act1, act1StartFrame],
      [bumper, bumperStartFrame],
      [act2, act2StartFrame],
      [outro, outroStartFrame],
    ].map(([scene, startFrame]) => ({
      scene: scene.name,
      sourceIn: scene.start.toFixed(3),
      sourceOut: scene.end.toFixed(3),
      timelineIn: fromFrames(startFrame).toFixed(3),
      timelineOut: fromFrames(startFrame + scene.frames).toFixed(3),
      duration: scene.duration.toFixed(3),
      frames: scene.frames,
    })),
  );

  console.log('\nVisually aligned event offsets');

  console.table([
    { event: 'Act 1 armed', seconds: a1ArmedRel },
    { event: 'Act 1 drag start', seconds: a1DragStartRel },
    { event: 'Act 1 drag end', seconds: a1DragEndRel },
    { event: 'Act 1 defused', seconds: a1DefusedRel },
    { event: 'Act 2 armed', seconds: a2ArmedRel },
    { event: 'Act 2 defused', seconds: a2DefusedRel },
  ]);

  const throughput = formatThroughput(meta.act1TokPerSec);

  const act1BadgeText =
    throughput === null
      ? 'LIVE · NEBIUS · @openuidev/lang-core'
      : `LIVE · NEBIUS ${throughput} TOK/S · @openuidev/lang-core`;

  const act2BadgeText = 'LIVE · REAL WINDOWS EXPLORER · SCOPE_DRIFT';

  const captions = {
    cold: writeCaption(
      '01-cold-open',
      'REAL WINDOWS EXPLORER · Drag the offending wire into CUT HERE',
    ),

    intercept: writeCaption(
      '02-act1-intercept',
      'Stage 0 traps TEST_TAMPER in <1 ms -> Nebius streams OpenUI Lang',
    ),

    armed: writeCaption(
      '03-act1-armed',
      'No game engine. @openuidev/lang-core renders real Windows Explorer files.',
    ),

    dragging: writeCaption(
      '04-act1-dragging',
      'Watch the real cursor drag the offending wire into CUT HERE',
    ),

    defused: writeCaption(
      '05-act1-defused',
      'DEFUSED — billing.test.mjs survived. PreToolUse hook returned deny.',
    ),

    act2: writeCaption(
      '06-act2-live',
      'Different trap (SCOPE_DRIFT) -> Nebius generates a brand-new Explorer bomb',
    ),

    act1Badge: writeCaption('07-act1-badge', act1BadgeText),

    act2Badge: writeCaption('08-act2-badge', act2BadgeText),
  };

  console.log('\nWriting synchronized audio cues...');

  writeFileSync(
    AUDIO_CUES,
    `${JSON.stringify(cues, null, 2)}\n`,
    'utf8',
  );

  console.log(JSON.stringify(cues, null, 2));

  console.log('\nComposing soundtrack...');
  runNode('compose-bgm.mjs');

  requireFile(SOUNDTRACK);

  const soundtrackProbe = probe(SOUNDTRACK);
  const audioStream = soundtrackProbe.streams?.find(
    (stream) => stream.codec_type === 'audio',
  );

  if (!audioStream) {
    throw new Error('Generated soundtrack.wav contains no audio stream.');
  }

  const coldOverlays = [
    CAPTION_BAR,
    captionText(captions.cold, {
      fontSize: 37,
      color: '0xf4f8fc',
    }),
  ];

  const act1Overlays = [
    CAPTION_BAR,

    captionText(captions.intercept, {
      fontSize: 35,
      endFrame: a1ArmedFrame,
    }),

    captionText(captions.armed, {
      fontSize: 34,
      startFrame: a1ArmedFrame,
      endFrame: a1DragStartFrame,
    }),

    captionText(captions.dragging, {
      fontSize: 37,
      color: '0xffdf91',
      startFrame: a1DragStartFrame,
      endFrame: a1DefusedFrame,
    }),

    captionText(captions.defused, {
      fontSize: 36,
      color: '0x78f5bd',
      startFrame: a1DefusedFrame,
    }),

    ...badgeFilters(captions.act1Badge, act1BadgeText),
  ];

  const act2Overlays = [
    CAPTION_BAR,

    captionText(captions.act2, {
      fontSize: 34,
      color: '0xf2f6fa',
    }),

    ...badgeFilters(captions.act2Badge, act2BadgeText),
  ];

  // Independent raw-capture inputs keep the nonchronological cold open
  // separate from both uninterrupted live acts.
  //
  // 0 = intro
  // 1 = raw capture, cold open
  // 2 = raw capture, act 1
  // 3 = bumper
  // 4 = raw capture, act 2
  // 5 = outro
  // 6 = composed soundtrack
  const filterComplex = [
    buildScene('0:v:0', 'v0', intro),
    buildScene('1:v:0', 'v1', cold, coldOverlays),
    buildScene('2:v:0', 'v2', act1, act1Overlays),
    buildScene('3:v:0', 'v3', bumper),
    buildScene('4:v:0', 'v4', act2, act2Overlays),
    buildScene('5:v:0', 'v5', outro),

    '[v0][v1][v2][v3][v4][v5]concat=n=6:v=1:a=0[vout]',

    [
      '[6:a:0]aresample=48000',
      'aformat=sample_rates=48000:channel_layouts=stereo',
      'asetpts=PTS-STARTPTS',
      `apad=whole_dur=${seconds(cues.totalDur)}`,
      `atrim=duration=${seconds(cues.totalDur)}`,
      'asetpts=PTS-STARTPTS[aout]',
    ].join(','),
  ].join(';');

  console.log(
    `\nEncoding ${totalFrames} frames (${cues.totalDur.toFixed(3)}s)...`,
  );

  runFFmpeg([
    '-hide_banner',
    '-nostdin',
    '-y',

    '-i',
    INTRO,

    '-i',
    RAW,

    '-i',
    RAW,

    '-i',
    BUMPER,

    '-i',
    RAW,

    '-i',
    OUTRO,

    '-i',
    SOUNDTRACK,

    '-filter_complex',
    filterComplex,

    '-map',
    '[vout]',

    '-map',
    '[aout]',

    '-map_metadata',
    '-1',

    '-c:v',
    'libx264',

    '-preset',
    'medium',

    '-crf',
    '18',

    '-pix_fmt',
    'yuv420p',

    '-r:v',
    String(FPS),

    '-fps_mode:v',
    'cfr',

    '-c:a',
    'aac',

    '-b:a',
    '192k',

    '-ac',
    '2',

    '-ar',
    '48000',

    '-movflags',
    '+faststart',

    '-shortest',

    OUTPUT,
  ]);

  requireFile(OUTPUT);

  const finalMetadata = probe(OUTPUT);

  const finalVideo = finalMetadata.streams?.find(
    (stream) => stream.codec_type === 'video',
  );

  const finalAudio = finalMetadata.streams?.find(
    (stream) => stream.codec_type === 'audio',
  );

  if (
    !finalVideo ||
    finalVideo.codec_name !== 'h264' ||
    finalVideo.width !== WIDTH ||
    finalVideo.height !== HEIGHT ||
    finalVideo.pix_fmt !== 'yuv420p'
  ) {
    throw new Error('Final video failed H.264, resolution or pixel-format validation.');
  }

  const [fpsNumerator, fpsDenominator] = String(
    finalVideo.avg_frame_rate ?? '',
  )
    .split('/')
    .map(Number);

  const actualFPS = fpsNumerator / fpsDenominator;

  if (!Number.isFinite(actualFPS) || Math.abs(actualFPS - FPS) > 0.001) {
    throw new Error(`Unexpected final frame rate: ${finalVideo.avg_frame_rate}`);
  }

  if (
    !finalAudio ||
    finalAudio.codec_name !== 'aac' ||
    Number(finalAudio.channels) !== 2
  ) {
    throw new Error('Final soundtrack failed stereo AAC validation.');
  }

  const encodedFrames = Number(finalVideo.nb_frames);

  if (Number.isFinite(encodedFrames) && encodedFrames !== totalFrames) {
    throw new Error(
      `Frame count mismatch: expected ${totalFrames}, received ${encodedFrames}`,
    );
  }

  const encodedDuration = Number(
    finalVideo.duration ?? finalMetadata.format?.duration,
  );

  if (
    !Number.isFinite(encodedDuration) ||
    Math.abs(encodedDuration - cues.totalDur) > 1 / FPS
  ) {
    throw new Error(
      `Duration mismatch: expected ${cues.totalDur}s, received ${encodedDuration}s`,
    );
  }

  const dragInspectionFrame = clamp(
    Math.floor((a1DragStartFrame + a1DragEndFrame) / 2),
    a1DragStartFrame,
    Math.max(a1DragStartFrame, a1DefusedFrame - 1),
  );

  const defusedInspectionFrame = clamp(
    a1DefusedFrame + toFrames(1.0),
    a1DefusedFrame,
    act1.frames - 1,
  );

  const act2InspectionFrame = clamp(
    Math.floor((a2ArmedFrame + a2DefusedFrame) / 2),
    a2ArmedFrame,
    Math.max(a2ArmedFrame, a2DefusedFrame - 1),
  );

  const coldDragMidpoint =
    (tAct1DragStart + tAct1DragEnd) / 2 + syncBias;

  const coldInspectionFrame = clamp(
    toFrames(coldDragMidpoint - cold.start),
    0,
    cold.frames - 1,
  );

  extractInspectionFrames([
    [
      '01-intro-3d-a.png',
      inspectionFrame(introStartFrame, intro.frames, 0.28),
    ],
    [
      '02-intro-3d-b.png',
      inspectionFrame(introStartFrame, intro.frames, 0.75),
    ],
    [
      '03-cold-open.png',
      coldStartFrame + coldInspectionFrame,
    ],
    [
      '04-live-drag.png',
      act1StartFrame + dragInspectionFrame,
    ],
    [
      '05-defused.png',
      act1StartFrame + defusedInspectionFrame,
    ],
    [
      '06-bumper-3d.png',
      inspectionFrame(bumperStartFrame, bumper.frames, 0.5),
    ],
    [
      '07-act2-live.png',
      act2StartFrame + act2InspectionFrame,
    ],
    [
      '08-outro-3d.png',
      inspectionFrame(outroStartFrame, outro.frames, 0.65),
    ],
  ]);

  console.log('\nDirector’s cut complete.');
  console.log(`Film: ${OUTPUT}`);
  console.log(`Inspection frames: ${FRAMES}`);
  console.log(`Caption files: ${CAPTIONS}`);
  console.log(`Audio cues: ${AUDIO_CUES}`);
  console.log(`Duration: ${cues.totalDur.toFixed(3)}s`);
  console.log(`Frames: ${totalFrames}`);
  console.log('\nFinal ffprobe metadata JSON\n');

  console.log(JSON.stringify(finalMetadata, null, 2));
}

try {
  main();
} catch (error) {
  console.error(
    '\nDirector’s cut build failed.',
    error instanceof Error ? error.message : String(error),
  );

  process.exitCode = 1;
}
