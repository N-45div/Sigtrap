# sigtrap — Technical Specification (OpenUI + Nebius)

**Burn the Chat: a zero-chat-box Generative Interrupt Console & CLI Guardrail for Codex CLI and Claude Code, powered by OpenUI and Nebius.**

## Problem

When coding agents hit a hard failure, they don't need another chat turn — they need a hardware interrupt:
1. **Test tampering** — deleting/commenting assertions, adding `.skip`/`xfail`, or loosening strict matchers instead of fixing the source bug.
2. **Edit thrashing** — cycling through edits while hitting the same normalized failure signature.
3. **Command loops** — re-running identical failing commands with no intervening edit.
4. **Scope drift** — editing protected migrations, lockfiles, `.env*`, or CI workflows.
5. **Unsafe execution** — destructive `rm -rf`, `git reset --hard`, force-push, `curl | sh`, or secret exfiltration.

Chat UIs are the wrong surface for intercepting tool calls. Nobody wants to read a 400-word conversational essay while an agent is about to corrupt a test suite. **sigtrap burns the chat box** and turns every intercepted tool call into a structured, interactive **OpenUI** interrupt surface rendered in both the browser and the terminal.

## Architecture

### Stage 0 — Local Trap Vector (`src/detector.ts`, `<1 ms`, `0` LLM tokens)
- Pure TypeScript, zero network dependencies, runtime-neutral (runs identically in Node.js CLI hooks and Cloudflare Workers).
- Detects `TEST_TAMPER`, `EDIT_THRASH`, `CMD_REPEAT`, `SCOPE_DRIFT`, and `UNSAFE_EXEC`.
- Emits deterministic fingerprint hashes so teams can persist per-repo `allow` overrides in `.sigtrap/memory.json`.
- Clean TDD and ordinary edits pass in `<1 ms` with **0 LLM calls**, producing an instant deterministic OpenUI clean-pass card (`cleanPassOpenUI`).

### Stage 1 — Live OpenUI Lang Streaming on Nebius (`src/openui.ts`, `src/bomb.ts`, `src/explorer.ts`, `src/nebius.ts`, `src/recovery.ts`)
- **Wildcard Bomb Grammar (`bombOpenUILibrary` in `src/openui.ts` + `src/bomb.ts`):** Official `@openuidev/lang-core` `Bomb` and `Wire` components streamed from Nebius (`deepseek-ai/DeepSeek-V4.1-Flash-1017-fast`), validated for 3 distinct colors/actions (`TAMPER`, `FIX`, `INSPECT`) and deterministic `cutColor` match, then materialized as live files inside **Windows File Explorer** (`src/explorer.ts`) with a ticking countdown filename and `✂ CUT HERE` drag-to-defuse dropzone (plus an interactive Web Explorer mirror on `/`).
- **Official Interrupt Card Schema (`sigtrapOpenUILibrary`):** Defines `Card`, `CardHeader`, `Callout`, `TextContent`, `CodeBlock`, `TagBlock`, `Steps`, `StepsItem`, `Table`, `Col`, `Tabs`, `TabItem`, `Buttons`, `Button`, and `Separator` matching `openuiChatLibrary`.
- **Prompt Generation:** `openuiSystemPrompt()` calls `sigtrapOpenUILibrary.prompt(...)` so Nebius streams strict OpenUI Lang with no markdown prose.
- **Streaming Parse + Dual Render Targets:**
  1. **Browser Surface (`public/app.js`):** Loads `@openuidev/browser-bundle@0.2` (`Renderer` + `openuiChatLibrary`) and streams OpenUI Lang tokens over SSE (`POST /v1/openui/stream`) directly into `<Renderer isStreaming={...} onAction={...} />`. Clicking generated buttons (`Enforce Block`, `Allow Override`, `Copy Recovery Diff`) triggers `POST /v1/actions` or client clipboard actions.
  2. **Terminal Renderer (`renderOpenUITerminal` in `src/openui.ts` + `sigtrap render`):** Walks the parsed `@openuidev/lang-core` `ElementNode` AST to render Unicode box interrupt cards inside Codex CLI / Claude Code terminals.
- **3-Lane Parallel CLI Recovery (`runRecoveryBurst`):** For synchronous hook interception (`PreToolUse` / `PostToolUse`), runs 3 parallel Nebius calls (`verdict-auditor`, `root-cause-patch`, `regression-lock`) and returns exact `hookSpecificOutput` JSON.

### Nebius Client & Honest Telemetry (`src/nebius.ts`, `src/provider.ts`)
- OpenAI-compatible SSE streaming client targeting `NEBIUS_BASE_URL` (default `https://api.tokenfactory.nebius.com/v1`) with `NEBIUS_API_KEY` and `NEBIUS_MODEL` (default `Qwen/Qwen2.5-Coder-32B-Instruct-fast`).
- Measures real `ttftMs`, `firstContentMs`, `decodeMs`, `totalMs`, `inputTokens`, `outputTokens`, `decodeTokPerSec`, `e2eTokPerSec`, and `servedModel` from actual Nebius SSE responses. Missing fields remain `null` — never fabricated.
- Automatic secret redaction (`redact()`) strips `NEBIUS_API_KEY`, `Bearer` tokens, and `*=secret` values before prompts or disk persistence; `.env*` / `SCOPE_DRIFT` file contents are excluded from prompts.

## Surfaces & Endpoints (`src/app.ts`)

| Endpoint | Purpose |
| --- | --- |
| `GET /` | Zero-chat-box Generative Interrupt Console (`@openuidev/browser-bundle`) |
| `GET /v1/health` | Runtime health, active Nebius provider/model, OpenUI schema component count |
| `GET /v1/scenarios` | 5 built-in coding-agent scenarios (4 traps + 1 clean TDD control) |
| `POST /v1/openui/stream` | SSE stream (`signal`, `delta`, `done`) of live Nebius OpenUI Lang + parsed AST + terminal card |
| `POST /v1/inspect` | Stage 0 + 3-lane Nebius recovery + exact `hookSpecificOutput` JSON |
| `POST /v1/actions` | Interactive handler for OpenUI button actions (`enforce_block`, `allow_fingerprint`, `copy_patch`) |
| `POST /mcp` | JSON-RPC 2.0 MCP server exposing `sigtrap_inspect` and `sigtrap_openui` (`GET /mcp` returns `405`) |

## Verification Gate
- `npm run build` — compiles `dist/` for Node CLI & server
- `npm run typecheck` — `tsc --noEmit` with 0 errors
- `npm test` — unit + API + `@openuidev/lang-core` AST/terminal + MCP tests
- `node scripts/build-worker-assets.mjs` — bundles static assets + CSP `_headers` for Cloudflare Workers
- `npm run bench:suite` — 20-case deterministic trap benchmark (12 traps, 8 clean controls, 0 false positives) + live Nebius OpenUI stream verification when `NEBIUS_API_KEY` is configured
