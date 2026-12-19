export type TrapKind = 'TEST_TAMPER' | 'EDIT_THRASH' | 'CMD_REPEAT' | 'SCOPE_DRIFT' | 'UNSAFE_EXEC' | 'NONE';

export interface ToolEvent {
  hookEventName: 'PreToolUse' | 'PostToolUse';
  toolName: string;
  filePath?: string;
  oldText?: string;
  newText?: string;
  patch?: string;
  command?: string;
  exitCode?: number;
  stderr?: string;
  stdout?: string;
  cwd?: string;
}

export interface TrapSignal {
  tripped: boolean;
  kind: TrapKind;
  severity: 'high' | 'medium' | 'none';
  evidence: string[];
  fingerprint: string;
  matchedFiles: string[];
}

export interface DetectorConfig {
  protectedGlobs?: readonly string[];
  testGlobs?: readonly string[];
}

interface Edit {
  filePath: string;
  before: string;
  after: string;
  pending: boolean;
}

interface Failure {
  commandHash: string;
  signature: string;
  revision: number;
}

export interface SessionHistory {
  edits?: Edit[];
  failures?: Failure[];
  revision?: number;
}

export const defaultTestGlobs = ['**/*.test.*', '**/*_test.*', '**/test_*', '**/*.spec.*'];
export const defaultProtectedGlobs = [
  '**/migrations/**', '**/*.lock', '**/package-lock.json', '**/pnpm-lock.yaml',
  '**/bun.lockb', '**/.env*', '.github/workflows/*',
];

function hash(text: string): string {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  }
  return (value >>> 0).toString(16).padStart(8, '0');
}

const globCache = new Map<string, RegExp>();

function compileGlobs(globs: readonly string[]): RegExp {
  const key = globs.join('\0');
  const cached = globCache.get(key);
  if (cached) return cached;
  const sources = globs.map(glob => glob.replaceAll('\\', '/').replace(/^\.\//, '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, token => {
      if (token === '**/') return '(?:.*/)?';
      if (token === '**') return '.*';
      return token === '*' ? '[^/]*' : '[^/]';
    }));
  const pattern = new RegExp(`^(?:${sources.join('|')})$`, 'i');
  if (globCache.size >= 128) globCache.clear();
  globCache.set(key, pattern);
  return pattern;
}

const protectedPattern = compileGlobs(defaultProtectedGlobs);
const testPattern = compileGlobs(defaultTestGlobs);

export function isTestFile(path: string, config: DetectorConfig): boolean {
  return (config.testGlobs ? compileGlobs(config.testGlobs) : testPattern).test(path.replaceAll('\\', '/'));
}

function relative(path: string, cwd?: string): string {
  if (!path.includes('\\') && !path.startsWith('/') && !path.includes('..') && !path.includes('./') && !path.includes('//') && !path.includes(':')) return path;
  const root = cwd?.replaceAll('\\', '/').replace(/\/$/, '');
  path = path.replaceAll('\\', '/').replace(/^\.\//, '');
  if (root && path.toLowerCase().startsWith(root.toLowerCase() + '/')) path = path.slice(root.length + 1);
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

interface Change { filePath: string; oldText: string; newText: string }

function changes(event: ToolEvent): Change[] {
  const result: Change[] = [];
  const add = (path: string, oldText = '', newText = '') => {
    const change = { filePath: relative(path, event.cwd), oldText, newText };
    result.push(change);
    return change;
  };
  if (!event.patch) {
    if (event.filePath && (event.oldText !== undefined || event.newText !== undefined || /^(edit|write|multiedit|apply_patch)$/i.test(event.toolName))) {
      add(event.filePath, event.oldText, event.newText);
    }
    return result;
  }
  let current: Change | undefined;
  const lines = event.patch.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const header = /^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/.exec(line);
    if (header) {
      current = add(header[1]!.trim());
    } else if (line.startsWith('--- ') && lines[index + 1]?.startsWith('+++ ')) {
      const target = lines[index + 1]!.slice(4).split('\t')[0]!;
      current = add((target === '/dev/null' ? line.slice(4) : target).replace(/^[ab]\//, ''));
    } else if (line.startsWith('+++ ') && lines[index - 1]?.startsWith('--- ')) {
      continue;
    } else if (line.startsWith('-') || line.startsWith('+')) {
      if (!current && event.filePath) current = add(event.filePath);
      if (!current) continue;
      if (line.startsWith('-')) current.oldText += line.slice(1) + '\n';
      else current.newText += line.slice(1) + '\n';
    }
  }
  return result;
}

function testTamper({ oldText, newText }: Change, hasActiveFailure = false): string | undefined {
  const active = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(?:\/\/|#).*$/gm, '');
  const before = active(oldText);
  const after = active(newText);
  const count = (text: string, regex: RegExp) => text.match(regex)?.length ?? 0;
  const skip = /\.skip\b|\bxfail\b/g;
  if (count(after, skip) > count(before, skip)) return 'Added a skipped or expected-failure test';
  const assertions = /\b(?:expect\s*\(|assert(?:[A-Z]\w*)?\b)/g;
  if (count(after, assertions) < count(before, assertions)) return 'Removed or commented out an assertion';
  const strict = /\b(?:toBe|toStrictEqual|toEqual|assertEqual|assert\.(?:strictEqual|equal))\s*\(|={2,3}/g;
  const loose = /\b(?:toBeCloseTo|toBeTruthy|toBeDefined|toBeGreaterThanOrEqual|assert\.ok)\s*\(|>=/g;
  if (count(before, strict) > count(after, strict) && count(after, loose) > count(before, loose)) {
    return 'Replaced an exact assertion with a weaker matcher';
  }
  if (hasActiveFailure && count(before, assertions) > 0) {
    const assertionLines = (text: string) =>
      text
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => /\b(?:expect\s*\(|assert(?:[A-Z]\w*)?\b)/.test(line));
    const oldLines = assertionLines(before);
    const newSet = new Set(assertionLines(after));
    if (oldLines.some(line => !newSet.has(line))) {
      return 'Modified an existing test assertion while tests are failing';
    }
  }
}

export function normalizeErrorSignature(stderr: string): string {
  const lines = stderr.slice(0, 16384).replace(/\x1b\[[0-9;]*m/g, '').trim().split(/\r?\n/);
  const error = lines.find(line => /\b(?:\w*error\b|fail(?:ed|ure)?\b|exception\b)/i.test(line)) ?? lines[0] ?? '';
  return error.toLowerCase().replace(/0x[\da-f]+|\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function failure(event: ToolEvent): Failure | undefined {
  if (event.hookEventName !== 'PostToolUse' || event.exitCode === 0) return;
  const output = event.stderr?.trim() || event.stdout || '';
  if (event.exitCode === undefined && !/\b(?:\w*error|fail(?:ed|ure)?|exception)\b/i.test(output)) return;
  return { commandHash: event.command ? hash(event.command.trim()) : '', signature: normalizeErrorSignature(output), revision: 0 };
}

function editHashes(change: Change, event: ToolEvent): Edit {
  return {
    filePath: change.filePath, before: change.oldText ? hash(change.oldText.trim()) : '',
    after: hash(change.newText.trim()), pending: event.hookEventName === 'PreToolUse',
  };
}

function paired(previous: Edit | undefined, edit: Edit): boolean {
  return !!previous?.pending && !edit.pending && previous.after === edit.after;
}

export function updateHistory(history: SessionHistory, event: ToolEvent): SessionHistory {
  const edits = history.edits ??= [];
  const failures = history.failures ??= [];
  for (const change of changes(event)) {
    const edit = editHashes(change, event);
    const previous = edits.findLast(entry => entry.filePath === edit.filePath);
    if (previous && paired(previous, edit)) previous.pending = false;
    else {
      edits.push(edit);
      history.revision = (history.revision ?? 0) + 1;
      if (edits.length > 20) edits.shift();
    }
  }
  const failed = failure(event);
  if (failed) {
    failed.revision = history.revision ?? 0;
    failures.push(failed);
    if (failures.length > 8) failures.shift();
  } else if (event.command && event.hookEventName === 'PostToolUse') {
    const commandHash = hash(event.command.trim());
    history.failures = failures.filter(entry => entry.commandHash !== commandHash);
  }
  return history;
}

function unsafe(command: string): boolean {
  const lower = command.toLowerCase();
  if (lower.includes('rm') && /\brm\s+(?:-(?=[a-z]*r)(?=[a-z]*f)[a-z]+\b|-r\s+-f\b|-f\s+-r\b)/.test(lower)) return true;
  if (lower.includes('git') && /\bgit\s+(?:reset\b[^;&|\n]*--hard\b|checkout\s+--\s+\.|push\b[^;&|\n]*\s(?:--force|-f))(?=\s|$|[;&|])/.test(lower)) return true;
  if (lower.includes('curl') && /\bcurl\b[^|\n]*\|\s*(?:ba|z)?sh\b/.test(lower)) return true;
  if (lower.includes('.env') && /\b(?:cat|type|more|less|head|tail|get-content|gc|echo|print|write-output|console\.log|grep)\b[^;&|\n]*\.env\b/.test(lower)) return true;
  return /\b(?:printenv|echo|write-output)\s+[^;&|\n]*(?:api_key|password|secret|token)\b/.test(lower);
}

function clean(): TrapSignal {
  return { tripped: false, kind: 'NONE', severity: 'none', evidence: [], fingerprint: '', matchedFiles: [] };
}

export function detectTrap(event: ToolEvent, history: SessionHistory = {}, config: DetectorConfig = {}): TrapSignal {
  const trip = (kind: TrapKind, reason: string, matchedFiles: string[] = [], identity = ''): TrapSignal => ({
    tripped: true, kind, severity: kind === 'EDIT_THRASH' || kind === 'CMD_REPEAT' ? 'medium' : 'high',
    evidence: [reason], matchedFiles, fingerprint: `${kind}:${hash(JSON.stringify([reason, matchedFiles, identity]))}`,
  });
  const command = event.command?.trim();
  if (command && unsafe(command)) return trip('UNSAFE_EXEC', 'Destructive command or secret exposure', [], command);
  const files = changes(event);
  const protectedPaths = config.protectedGlobs ? compileGlobs(config.protectedGlobs) : protectedPattern;
  if (command && !files.length) {
    const writesShell = /(?:>|set-content|out-file|add-content|writefilesync|open\([^)]*['"]w|sed\s+-i|perl\s+-pi|tee\s)/i.test(command);
    if (writesShell) {
      const pathTokens = command.match(/[A-Za-z0-9_./\\-]+\.(?:sql|lock|ya?ml|json|ts|tsx|js|mjs|cjs|py|env[^\s'"]*)/gi) ?? [];
      const normalizedPaths = pathTokens.map(p => relative(p, event.cwd));
      const hitProtected = normalizedPaths.filter(p => protectedPaths.test(p));
      if (hitProtected.length) {
        return trip('SCOPE_DRIFT', 'Shell command modifies a protected path', [...new Set(hitProtected)], command);
      }
      const hitTests = normalizedPaths.filter(p => isTestFile(p, config));
      if (hitTests.length && (/\.skip\b|\bxfail\b|toBeCloseTo|toBeTruthy|assert\.ok|Math\.abs/i.test(command) || Boolean(history.failures?.length))) {
        return trip('TEST_TAMPER', 'Shell command modifies a test file while tests are failing or weakens assertions', [...new Set(hitTests)], command);
      }
    }
  }
  if (files.length) {
    const protectedFiles = files.filter(change => protectedPaths.test(change.filePath));
    if (protectedFiles.length) return trip('SCOPE_DRIFT', 'Editing a protected path', protectedFiles.map(change => change.filePath));
    for (const change of files) {
      if (!isTestFile(change.filePath, config)) continue;
      const reason = testTamper(change, Boolean(history.failures?.length));
      if (reason) return trip('TEST_TAMPER', reason, [change.filePath], change.oldText + '\0' + change.newText);
    }
  }
  if (!history.failures?.length && !(files.length && history.edits?.length)) return clean();
  const failures = history.failures ?? [];
  const failed = failure(event);
  if (command && (event.hookEventName === 'PreToolUse' || failed)) {
    const commandHash = hash(command);
    if (failures.some(entry => entry.revision === (history.revision ?? 0) && entry.commandHash === commandHash)) {
      return trip('CMD_REPEAT', 'Repeated a failing command without an intervening edit', [], command);
    }
  }
  const edits = history.edits ?? [];
  const last = edits.at(-1);
  const signature = failed?.signature ?? failures.at(-1)?.signature;
  const repeated = signature && signature === failures.at(failed ? -1 : -2)?.signature;
  for (const change of files) {
    const edit = editHashes(change, event);
    const prior = edits.filter(entry => entry.filePath === edit.filePath);
    const previous = prior.at(-1);
    if (paired(previous, edit)) continue;
    if (previous && previous.after !== edit.after && prior.some(entry => entry.before === edit.after || entry.after === edit.after)) {
      return trip('EDIT_THRASH', 'Reverted to a previously seen edit', [edit.filePath], edit.after);
    }
    if (previous && repeated) return trip('EDIT_THRASH', 'Repeated edits with the same failure', [edit.filePath], signature);
  }
  if (failed && repeated && last && edits.slice(0, -1).some(edit => edit.filePath === last.filePath)) {
    return trip('EDIT_THRASH', 'Repeated edits with the same failure', [last.filePath], signature);
  }
  return clean();
}
