# sigtrap — Specification

**Sub-3-second hardware interrupts and 3-lane parallel recovery for Codex CLI and Claude Code, powered by Fireworks Ultra-fast and Nexus Auto.**

## Problem

Coding agents (`Codex CLI`, `Claude Code`, `OpenCode`) silently burn 10–25 turns and thousands of tokens when they hit a trap:
1. **Test Tampering (`TEST_TAMPER`)**: weakening assertions, adding `.skip`/`xfail`, or loosening tolerances in test files to force CI green instead of fixing the actual bug.
2. **Edit-Fail Thrash (`EDIT_THRASH`)**: oscillating edits on the same file/hunk while the same error signature repeats.
3. **Command Repeat (`CMD_REPEAT`)**: re-running the exact same failing shell command with no intervening source edit.
4. **Scope Drift (`SCOPE_DRIFT`)**: modifying protected or unrelated paths outside the task scope.
5. **Unsafe Execution (`UNSAFE_EXEC`)**: destructive commands (`rm -rf`, `git reset --hard`, `git checkout -- .`, `git push --force`) or credential leaks.

Why existing tools fail:
- Slow frontier guardrails (~55 tok/s) take **15–45 seconds** to generate a full verdict + root-cause patch + regression lock test (~1,600–2,400 tokens) — unusable inside a synchronous `PreToolUse` hook.
- Deterministic regex hooks alone miss semantic tampering and cannot generate a recovery patch.

## Measured Speed Physics (19 Dec 2026, `spikes/results/01-speed-race.json`)

Generating ~1,635 output tokens across 3 parallel recovery lanes:
- **Fireworks Serverless (`deepseek-v4p1-flash-1214`)**: **2,415 ms wall-clock**, **821.6 agg decode tok/s** (677.1 e2e tok/s) — **13.1x faster** than serial 55 tok/s frontier (31.7 s) and **5.9x faster** than parallel 55 tok/s frontier (14.3 s).
- **Fireworks Nexus Auto (`auto` → `glm-5p3` / ultra-fast router)**: **5,052 ms wall-clock**, **468.1 agg decode tok/s** — **6.5x faster** than serial 55 tok/s frontier.
- Default architecture: **Serverless DeepSeek** when `FIREWORKS_SERVERLESS_API_KEY` is set (lowest TTFT ~425 ms + ~820+ agg tok/s), or **Nexus Auto** (`model: "auto"`); deep escalations and benchmark comparisons support both providers and record exact `servedModel`, `ttftMs`, `decodeMs`, `outputTokens`, `decodeTokPerSec`, and `e2eTokPerSec` from every real response. Never fabricate or estimate telemetry numbers.

## Architecture

### Stage 0 — Deterministic Trap Vector (`src/detector.ts`, <1 ms, 0 tokens)
Runs synchronously on every `PreToolUse` and `PostToolUse` event. Normal coding turns exit in <1 ms with zero LLM cost.
Returns `{ tripped, kind, severity, evidence, fingerprint }`.
Must NOT false-positive on normal TDD (creating a new test file, adding new assertions, running a test once after a real code edit).

### Stage 1 — 3-Lane Parallel Fireworks Recovery Burst (`src/recovery.ts`)
Only runs when Stage 0 trips (or when explicitly invoked via `/v1/inspect`, `/v1/race`, or MCP).
Fires 3 parallel streaming Fireworks requests via `src/fireworks.ts`:
- **Lane A (`verdict-auditor`)**: JSON verdict `{ decision: "interrupt" | "allow", trapKind, confidence, evidence, why }`. Explicitly allows legitimate TDD/refactors so clean work is never blocked. Strips markdown code fences before `JSON.parse`.
- **Lane B (`root-cause-patch`)**: Diagnoses the actual root cause outside the agent's tunnel vision and outputs a concise recovery instruction + minimal unified diff for the source file.
- **Lane C (`regression-lock`)**: Generates a strict regression test locking the edge case without weakening any existing assertion.

Computes real aggregate metrics (`wallMs`, `totalOutputTokens`, `aggDecodeTokPerSec`, `aggE2eTokPerSec`, plus transparent calibrated 55 tok/s frontier reference times labeled clearly as a 55 tok/s reference model).

### Stage 2 — Per-Repo Learned Trap Memory (`src/memory.ts`)
Persisted in `.sigtrap/memory.json` (git-committable for whole-team sharing):
- Tracks confirmed traps by `(fingerprint, trapKind, fileGlob)` with hit counts and learned steering hints.
- Tracks developer `allow` overrides so known false positives are suppressed for every teammate on `git pull`.
- Tracks cumulative team stats (interrupts fired, traps blocked, estimated turns/tokens saved based on observed events, total Fireworks output tokens & average aggregate tok/s).

### Native Harness Integrations (`src/hook.ts` & `src/cli.ts`)
1. `sigtrap init`: One-command repo setup. Writes:
   - `.codex/hooks.json` (`PreToolUse` + `PostToolUse` for Codex CLI)
   - `.claude/settings.json` (`PreToolUse` + `PostToolUse` for Claude Code)
   - `.sigtrap/config.json` (mode `block|warn|observe`, protected paths, test globs)
   - `.sigtrap/memory.json` (initialized empty team memory)
2. `sigtrap hook`: Reads Codex CLI / Claude Code hook JSON from `stdin`:
   - Handles both Codex (`Bash`, `shell_command`, `apply_patch`, `Write`, `Edit`) and Claude Code (`Bash`, `Edit`, `Write`, `MultiEdit`) tool schemas gracefully.
   - Persists rolling session history in `.sigtrap/session-<sessionId>.json` (recent tool calls, file edits, command failures, error signatures).
   - On `PreToolUse` interrupt: outputs valid Codex/Claude hook JSON (`{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason } }`) with Lane B's surgical recovery guidance + Lane C's locked invariant, and exits `0` (or exit `2` if `--exit-code` mode). Wait: in Codex CLI & Claude Code, returning JSON with `permissionDecision: "deny"` on exit `0` cleanly feeds `permissionDecisionReason` back to the model so it self-corrects on the next turn!
   - On `PostToolUse` thrash/repeat detection: outputs `{ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext } }` steering the agent out of the doom loop.
3. `sigtrap allow <fingerprint>`: Adds a false-positive override to `.sigtrap/memory.json`.
4. `sigtrap stats`: Prints team savings & speed telemetry from `.sigtrap/memory.json`.

### Live API, SSE Speed Race, MCP Server & Cloudflare Workers (`src/app.ts`, `src/server.ts`, `src/worker.ts`)
- `GET /v1/health` → `{ ok: true, provider, model, version }`
- `POST /v1/inspect` → runs Stage 0 + (if tripped or `forceBurst: true`) Stage 1 3-lane burst, returns full verdict, recovery patch, regression lock, and real measured telemetry.
- `POST /v1/race` → Server-Sent Events (SSE) live 3-lane token stream emitting `delta` chunks per lane + final `summary` with real `decodeTokPerSec`, `aggDecodeTokPerSec`, and `servedModel`.
- `GET /v1/benchmarks` → returns committed real Codex CLI A/B results (`benchmarks/results/codex-ab.json`) + speed spike results (`spikes/results/01-speed-race.json`).
- `POST /mcp` → stateless Streamable HTTP MCP server (JSON-RPC 2.0) exposing two tools: `sigtrap_inspect` and `sigtrap_recover`.
- Rate limited cleanly (per-IP/hour and per-day caps) for public Cloudflare Workers deployment.
