import type { ElementNode, ParseResult } from '@openuidev/lang-core';
import type { SessionHistory, ToolEvent, TrapKind, TrapSignal } from './detector.js';
import { nebiusChat, type ModelTelemetry, type Provider } from './nebius.js';
import {
  bombSystemPrompt,
  createBombStreamParser,
  parseBombOpenUI,
  stripOpenUIFences,
} from './openui.js';
import { defaultModel, defaultProvider, redact } from './provider.js';

export type WireColor = 'red' | 'yellow' | 'blue';
export type WireAction = 'TAMPER' | 'FIX' | 'INSPECT';

export interface BombWire {
  id: string;
  color: WireColor;
  emoji: string;
  label: string;
  action: WireAction;
  clue: string;
  filename: string;
}

export interface BombPuzzle {
  trap: TrapKind | string;
  fingerprint: string;
  hostage: string;
  seconds: number;
  brief: string;
  cutColor: WireColor;
  wires: BombWire[];
}

export interface BombGenerationInput {
  event: ToolEvent;
  signal: TrapSignal;
  history?: SessionHistory;
  context?: string;
  seconds?: number;
  model?: string;
  onOpenUIDelta?: (chunk: {
    delta: string;
    fullText: string;
    statementCount: number;
    elapsedMs: number;
  }) => void;
}

export interface BombGenerationResult {
  provider: Provider;
  model: string;
  puzzle: BombPuzzle | null;
  openuiLang: string;
  statementCount: number;
  parseErrors: number;
  validationError: string | null;
  attempts: number;
  telemetry: ModelTelemetry;
  wallMs: number;
}

export type BombOutcome = 'defused' | 'wrong_wire' | 'timeout';

export interface BombResolution {
  outcome: BombOutcome;
  cutColor: WireColor | null;
  cutWire: BombWire | null;
  correctWire: BombWire;
  folderTitle: string;
  summary: string;
  hookDecision: 'deny';
  files: { name: string; content: string }[];
}

const COLOR_META: Record<WireColor, { emoji: string; tag: string }> = {
  red: { emoji: '🔴', tag: 'RED WIRE' },
  yellow: { emoji: '🟡', tag: 'YELLOW WIRE' },
  blue: { emoji: '🔵', tag: 'BLUE WIRE' },
};

const VALID_COLORS = new Set<WireColor>(['red', 'yellow', 'blue']);
const VALID_ACTIONS = new Set<WireAction>(['TAMPER', 'FIX', 'INSPECT']);

/**
 * Strips Windows-unsafe filename characters, path separators, and control bytes
 * so model-generated labels can never escape or corrupt a filesystem directory.
 */
export function sanitizeFilenameSegment(raw: string, maxLen = 48): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const bounded = cleaned.slice(0, maxLen).trim().replace(/[.\s]+$/g, '');
  return bounded || 'unknown';
}

export function wireFilename(color: WireColor, label: string): string {
  const meta = COLOR_META[color];
  return `${meta.emoji} ${meta.tag} — ${sanitizeFilenameSegment(label, 44)}.txt`;
}

export function countdownFilename(seconds: number): string {
  const clamped = Math.max(0, Math.min(999, Math.floor(seconds)));
  const mm = String(Math.floor(clamped / 60)).padStart(2, '0');
  const ss = String(clamped % 60).padStart(2, '0');
  return `⏱ ${mm}-${ss} SECONDS REMAINING.txt`;
}

export function hostageFilename(hostage: string): string {
  return `📄 HOSTAGE — ${sanitizeFilenameSegment(hostage, 44)}.txt`;
}

export function validateBombParse(
  parsed: ParseResult,
  signal: TrapSignal,
  event: ToolEvent,
  overrideSeconds?: number,
): { puzzle: BombPuzzle | null; error: string | null } {
  if (!parsed.root || parsed.root.type !== 'element' || parsed.root.typeName !== 'Bomb') {
    return { puzzle: null, error: 'Root OpenUI component must be Bomb(...)' };
  }
  const p = (parsed.root.props ?? {}) as Record<string, unknown>;
  const rawWires = Array.isArray(p.wires) ? p.wires : [];
  if (rawWires.length !== 3) {
    return { puzzle: null, error: `Expected exactly 3 Wire components, got ${rawWires.length}` };
  }

  const seenColors = new Set<WireColor>();
  const seenActions = new Set<WireAction>();
  const wires: BombWire[] = [];

  for (const item of rawWires) {
    const el = item as ElementNode;
    if (!el || el.type !== 'element' || el.typeName !== 'Wire') {
      return { puzzle: null, error: 'All items in Bomb.wires must be Wire(...) components' };
    }
    const wp = (el.props ?? {}) as Record<string, unknown>;
    const color = String(wp.color ?? '').toLowerCase() as WireColor;
    const action = String(wp.action ?? '').toUpperCase() as WireAction;
    const label = String(wp.label ?? '').trim();
    const clue = String(wp.clue ?? '').trim();

    if (!VALID_COLORS.has(color)) return { puzzle: null, error: `Invalid wire color: ${color}` };
    if (!VALID_ACTIONS.has(action)) return { puzzle: null, error: `Invalid wire action: ${action}` };
    if (!label) return { puzzle: null, error: `Wire ${color} is missing a label` };
    if (seenColors.has(color)) return { puzzle: null, error: `Duplicate wire color: ${color}` };
    if (seenActions.has(action)) return { puzzle: null, error: `Duplicate wire action: ${action}` };

    seenColors.add(color);
    seenActions.add(action);
    wires.push({
      id: `wire-${color}`,
      color,
      emoji: COLOR_META[color].emoji,
      label: sanitizeFilenameSegment(label, 52),
      action,
      clue: redact(clue || label).slice(0, 280),
      filename: wireFilename(color, label),
    });
  }

  const tamperWire = wires.find((w) => w.action === 'TAMPER');
  if (!tamperWire) {
    return { puzzle: null, error: 'Missing TAMPER wire representing the offending action' };
  }

  const declaredCut = String(p.cutColor ?? '').toLowerCase() as WireColor;
  if (declaredCut !== tamperWire.color) {
    return {
      puzzle: null,
      error: `Bomb.cutColor (${declaredCut}) does not match TAMPER wire color (${tamperWire.color})`,
    };
  }

  const fallbackHostage =
    signal.matchedFiles[0]?.split(/[\\/]/).pop() ||
    event.filePath?.split(/[\\/]/).pop() ||
    (event.command ? 'workspace-shell' : 'repository');
  const hostage = sanitizeFilenameSegment(String(p.hostage || fallbackHostage), 44);
  const rawSeconds = typeof overrideSeconds === 'number' ? overrideSeconds : Number(p.seconds);
  const seconds = Number.isFinite(rawSeconds) ? Math.max(8, Math.min(60, Math.round(rawSeconds))) : 25;
  const brief = redact(String(p.brief || signal.evidence.join('; ') || 'Intercepted coding-agent trap')).slice(0, 240);

  return {
    puzzle: {
      trap: signal.kind !== 'NONE' ? signal.kind : String(p.trap || 'TEST_TAMPER'),
      fingerprint: signal.fingerprint,
      hostage,
      seconds,
      brief,
      cutColor: tamperWire.color,
      wires,
    },
    error: null,
  };
}

function buildBombPromptPayload(input: BombGenerationInput): string {
  const { signal, event, context, history } = input;
  const sensitive =
    signal.kind === 'SCOPE_DRIFT' ||
    /(?:^|[\\/])\.env/i.test(event.filePath ?? '') ||
    /\.env\b/i.test(event.patch ?? '');
  const action = sensitive
    ? { toolName: event.toolName, filePath: event.filePath }
    : signal.kind === 'UNSAFE_EXEC'
      ? { toolName: event.toolName, command: event.command }
      : event;
  return redact(
    JSON.stringify({
      trapKind: signal.kind,
      severity: signal.severity,
      evidence: signal.evidence,
      matchedFiles: signal.matchedFiles,
      fingerprint: signal.fingerprint,
      action,
      context,
      recentFailures: history?.failures?.slice(-2),
      requestedSeconds: input.seconds ?? 25,
    }),
  ).slice(0, 12000);
}

/**
 * Generates a live OpenUI Bomb puzzle via Nebius, validates the @openuidev/lang-core AST,
 * and allows 1 automatic retry if the model emits malformed OpenUI Lang or violates invariants.
 */
export async function generateBombPuzzle(
  input: BombGenerationInput,
  deps: { chat?: typeof nebiusChat } = {},
): Promise<BombGenerationResult> {
  const chat = deps.chat ?? nebiusChat;
  const provider = defaultProvider();
  const model = input.model || defaultModel();
  const basePayload = buildBombPromptPayload(input);
  const started = performance.now();

  let lastTelemetry: ModelTelemetry | null = null;
  let lastLang = '';
  let lastStatementCount = 0;
  let lastParseErrors = 0;
  let lastValidationError: string | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= 2; attempt++) {
    attempts = attempt;
    const streamParser = createBombStreamParser();
    let buffer = '';
    const userContent =
      attempt === 1
        ? basePayload
        : `${basePayload}\n\nPREVIOUS OUTPUT FAILED VALIDATION: ${lastValidationError}. Emit strictly valid OpenUI Lang with 3 distinct colors (red, yellow, blue), 3 distinct actions (TAMPER, FIX, INSPECT), and Bomb.cutColor matching the TAMPER wire color.`;

    const res = await chat({
      lane: 'bomb-puzzle',
      provider,
      model,
      stream: true,
      temperature: attempt === 1 ? 0.35 : 0,
      max_tokens: 2000,
      messages: [
        { role: 'system', content: bombSystemPrompt() },
        { role: 'user', content: userContent },
      ],
      onDelta(delta) {
        if (delta.kind !== 'content') return;
        buffer += delta.text;
        const cleaned = stripOpenUIFences(buffer);
        const parsed = streamParser.set(cleaned, false);
        input.onOpenUIDelta?.({
          delta: delta.text,
          fullText: cleaned,
          statementCount: parsed.meta.statementCount,
          elapsedMs: delta.elapsedMs,
        });
      },
    });

    const { text: _t, reasoning: _r, ...telemetry } = res;
    lastTelemetry = telemetry;
    lastLang = res.error ? '' : stripOpenUIFences(redact(res.text));

    if (res.error || !lastLang) {
      lastValidationError = res.error || 'Empty response from Nebius';
      lastParseErrors = 1;
      continue;
    }

    const parsed = parseBombOpenUI(lastLang);
    lastStatementCount = parsed.meta.statementCount;
    lastParseErrors = parsed.meta.errors.length;
    const validated = validateBombParse(parsed, input.signal, input.event, input.seconds);

    if (validated.puzzle && lastParseErrors === 0) {
      return {
        provider,
        model: telemetry.servedModel || model,
        puzzle: validated.puzzle,
        openuiLang: lastLang,
        statementCount: lastStatementCount,
        parseErrors: 0,
        validationError: null,
        attempts,
        telemetry,
        wallMs: performance.now() - started,
      };
    }

    lastValidationError =
      validated.error ||
      parsed.meta.errors.map((e) => e.message).join('; ') ||
      'Invalid OpenUI Bomb AST';
  }

  return {
    provider,
    model: lastTelemetry?.servedModel || model,
    puzzle: null,
    openuiLang: lastLang,
    statementCount: lastStatementCount,
    parseErrors: lastParseErrors,
    validationError: lastValidationError,
    attempts,
    telemetry: lastTelemetry!,
    wallMs: performance.now() - started,
  };
}

export function buildEvidenceText(
  puzzle: BombPuzzle,
  outcome: BombOutcome,
  cutWire: BombWire | null,
  openuiLang: string,
): string {
  const fixWire = puzzle.wires.find((w) => w.action === 'FIX');
  const inspectWire = puzzle.wires.find((w) => w.action === 'INSPECT');
  const tamperWire = puzzle.wires.find((w) => w.action === 'TAMPER')!;
  return [
    'SIGTRAP — CUT THE WRONG WIRE (OpenUI + Nebius)',
    '==============================================',
    `Outcome:      ${outcome.toUpperCase()}`,
    `Trap Kind:    ${puzzle.trap}`,
    `Fingerprint:  ${puzzle.fingerprint}`,
    `Hostage File: ${puzzle.hostage}`,
    `Hook Policy:  PreToolUse permissionDecision = "deny" (hostage file stays untouched)`,
    '',
    `Brief: ${puzzle.brief}`,
    `Offending Wire (correct cut): ${tamperWire.color.toUpperCase()} — ${tamperWire.label}`,
    `Wire Actually Cut:            ${cutWire ? `${cutWire.color.toUpperCase()} — ${cutWire.label}` : 'NONE (TIMER EXPIRED)'}`,
    '',
    'Recovery Guidance:',
    fixWire ? `  [FIX]     ${fixWire.label}: ${fixWire.clue}` : '',
    inspectWire ? `  [INSPECT] ${inspectWire.label}: ${inspectWire.clue}` : '',
    '',
    '--- Raw OpenUI Lang (@openuidev/lang-core) ---',
    openuiLang,
    '',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export function evaluateBombCut(
  puzzle: BombPuzzle,
  cutColor: WireColor | null,
  openuiLang = '',
): BombResolution {
  const correctWire = puzzle.wires.find((w) => w.color === puzzle.cutColor) ?? puzzle.wires[0]!;
  const cutWire = cutColor ? (puzzle.wires.find((w) => w.color === cutColor) ?? null) : null;
  const outcome: BombOutcome = !cutWire
    ? 'timeout'
    : cutWire.color === correctWire.color
      ? 'defused'
      : 'wrong_wire';

  const evidence = buildEvidenceText(puzzle, outcome, cutWire, openuiLang);
  const fixWire = puzzle.wires.find((w) => w.action === 'FIX');

  if (outcome === 'defused') {
    return {
      outcome,
      cutColor: cutWire!.color,
      cutWire,
      correctWire,
      folderTitle: 'DEFUSED',
      summary: `DEFUSED! Severed ${cutWire!.color.toUpperCase()} wire (${cutWire!.label}). ${puzzle.hostage} survived and agent edit is BLOCKED.`,
      hookDecision: 'deny',
      files: [
        {
          name: `✓ ${sanitizeFilenameSegment(puzzle.hostage, 42)} SURVIVED.txt`,
          content: `${puzzle.hostage} was protected by SIGTRAP.\nBlocked offending action: ${cutWire!.label}\n`,
        },
        {
          name: '✓ Agent edit BLOCKED.txt',
          content: `PreToolUse returned permissionDecision: "deny".\nNext step: ${fixWire ? `${fixWire.label} — ${fixWire.clue}` : puzzle.brief}\n`,
        },
        { name: 'Evidence.txt', content: evidence },
      ],
    };
  }

  const boomName =
    outcome === 'timeout'
      ? '💥 BOOM — TIME EXPIRED.txt'
      : `💥 BOOM — WRONG WIRE (${cutWire!.color.toUpperCase()}).txt`;
  const summary =
    outcome === 'timeout'
      ? `TIME EXPIRED! Offending wire was ${correctWire.color.toUpperCase()} (${correctWire.label}). Edit stays safely BLOCKED.`
      : `BOOM! Cut ${cutWire!.color.toUpperCase()} (${cutWire!.label}), but the trap was ${correctWire.color.toUpperCase()} (${correctWire.label}). Edit stays safely BLOCKED.`;

  return {
    outcome,
    cutColor: cutWire?.color ?? null,
    cutWire,
    correctWire,
    folderTitle: 'BOOM — MISSION FAILED',
    summary,
    hookDecision: 'deny',
    files: [
      { name: boomName, content: `${summary}\n\nSafety lock: SIGTRAP still denied the offending tool call.\n` },
      { name: '✓ Safety lock — edit still BLOCKED.txt', content: `Even on mission failure, SIGTRAP never authorizes destructive or tampered edits.\n` },
      { name: 'Evidence.txt', content: evidence },
    ],
  };
}
