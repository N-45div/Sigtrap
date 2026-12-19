# sigtrap — Generative Interrupt Console for Coding Agents

**Burn the Chat: zero chat box, live OpenUI interrupt surfaces, and `<1 ms` guardrails for Codex CLI & Claude Code — powered by [OpenUI](https://github.com/thesysdev/openui) and [Nebius](https://tokenfactory.nebius.com/).**

`Burn the Chat · Application Track` · **Live Console:** https://sigtrap.ndivij2004.workers.dev · **MCP Endpoint:** `https://sigtrap.ndivij2004.workers.dev/mcp`

---

## Why Burn the Chat?

When a coding agent tries to silently weaken a failing test (`expect(total).toBe(18.39)` -> `toBeCloseTo(18.39, 1)`), edit a database migration, or loop on `git reset --hard`, a chat box is the worst possible UI.

**sigtrap replaces conversational debugging with a live Generative Interrupt Surface:**
1. **Stage 0 — `<1 ms` Local Trap Vector (`0` LLM tokens):** Inspects every tool call (`Edit`, `Write`, `MultiEdit`, `apply_patch`, `Bash`, `shell_command`) for 5 deterministic traps: `TEST_TAMPER`, `EDIT_THRASH`, `CMD_REPEAT`, `SCOPE_DRIFT`, and `UNSAFE_EXEC`. Clean TDD passes in `<1 ms` with an instant deterministic OpenUI card and **0 Nebius tokens spent**.
2. **Stage 1 — Live OpenUI Lang Stream on Nebius (`@openuidev/lang-core` + `@openuidev/browser-bundle`):** When a trap trips, Nebius streams strict **OpenUI Lang** over SSE (`POST /v1/openui/stream`) directly into OpenUI's `<Renderer />` (`openuiChatLibrary`). Instead of a markdown wall of text, you get an interactive `Card` with:
   - `Callout` interrupt verdict & `TagBlock` metadata
   - `Tabs` separating **Root-Cause Patch** (`Steps` + `CodeBlock` diff), **Regression Lock** (strict test invariant), and **Hook Policy** (exact `PreToolUse` JSON)
   - `Table` comparing **Without sigtrap** vs **With sigtrap**
   - Interactive `Buttons` (**Enforce Block**, **Allow Override**, **Copy Recovery Diff**) wired to `POST /v1/actions`
3. **Dual Target — Same OpenUI AST in Your Terminal (`sigtrap render`):** `src/openui.ts` walks the parsed `@openuidev/lang-core` `ElementNode` tree to render Unicode box interrupt cards directly in terminal hooks — proving OpenUI works outside browser chat boxes too.

---

## How OpenUI Does Real Work Here

| Layer | Official OpenUI Package / Mechanism | Role in `sigtrap` |
| --- | --- | --- |
| Schema & System Prompt | `@openuidev/lang-core` (`createLibrary`, `defineComponent`, `library.prompt()`) | Generates the exact positional component grammar sent to Nebius in `src/openui.ts`. |
| Streaming Parser | `@openuidev/lang-core` (`createStreamingParser`) | Incrementally validates OpenUI Lang statements on every SSE token chunk in `src/recovery.ts`, reporting live `statementCount` and `parseErrors`. |
| Web Renderer | `@openuidev/browser-bundle@0.2` (`Renderer` + `openuiChatLibrary`) | Renders live streaming interactive Interrupt Surfaces in `public/app.js` with `isStreaming` and `onAction` handlers — zero chat input. |
| Terminal AST Renderer | `@openuidev/lang-core` (`ElementNode` tree walker) | `renderOpenUITerminal()` + `sigtrap render` turns any OpenUI Lang stream into ANSI/Unicode terminal cards for CLI hooks. |

---

## Quick Start (Local)

```bash
npm install
cp .env.example .env.local
# Add NEBIUS_API_KEY=... to .env.local (optional: NEBIUS_BASE_URL, NEBIUS_MODEL)

npm run build
npm run dev
# Open http://localhost:8787
```

Click any scenario card (**Test Tamper**, **Edit Thrash**, **Scope Drift**, **Unsafe Exec**, or **Clean TDD Control**) to stream a live OpenUI Interrupt Surface from Nebius, switch between **Live OpenUI Surface**, **OpenUI Lang Stream**, **Terminal Renderer (AST)**, and **CLI Hooks & MCP**, or click the generated OpenUI action buttons.

### Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NEBIUS_API_KEY` | Yes (for Stage 1) | — | Nebius API key for OpenUI Lang generation & 3-lane recovery |
| `NEBIUS_BASE_URL` | No | `https://api.tokenfactory.nebius.com/v1` | OpenAI-compatible Nebius base URL (supports Token Factory or AI Studio) |
| `NEBIUS_MODEL` | No | `Qwen/Qwen2.5-Coder-32B-Instruct-fast` | Fast coder/instruct model slug on Nebius |

---

## 1-Command CLI Hook Setup (Codex CLI & Claude Code)

Install `sigtrap` hooks into any repository without overwriting existing hooks:

```bash
npm run build
node /path/to/sigtrap/dist/cli.js init --mode block
```

What `sigtrap init` configures:
- `.codex/hooks.json` — `PreToolUse` & `PostToolUse` hook entries (idempotent merge)
- `.claude/settings.json` — `PreToolUse` & `PostToolUse` hook entries (idempotent merge)
- `.sigtrap/config.json` — mode (`block`, `warn`, or `observe`) and protected globs
- `.sigtrap/memory.json` — repo fingerprint overrides and measured Nebius telemetry

Other CLI commands:

```bash
# Render any OpenUI Lang stream to a Unicode terminal card via @openuidev/lang-core
cat interrupt.openui | node dist/cli.js render

# Allow a specific reviewed trap fingerprint
node dist/cli.js allow <fingerprint> "intentional migration update"

# Inspect cumulative blocked traps and Nebius token telemetry
node dist/cli.js stats
```

---

## HTTP API & MCP Server

- `GET /` — Zero-chat-box Generative Interrupt Console (`@openuidev/browser-bundle`)
- `GET /v1/health` — Active provider (`nebius`), configured model, and OpenUI library component count
- `GET /v1/scenarios` — 5 runnable coding-agent trap & clean-TDD scenarios
- `POST /v1/openui/stream` — SSE stream (`signal`, `delta`, `done`) of live Nebius OpenUI Lang + parsed AST metadata + terminal card
- `POST /v1/inspect` — Stage 0 detection + 3-lane Nebius recovery + exact `hookSpecificOutput` JSON
- `POST /v1/actions` — Handles interactive OpenUI button clicks (`enforce_block`, `allow_fingerprint`, `copy_patch`)
- `POST /mcp` — Streamable JSON-RPC 2.0 MCP endpoint (`sigtrap_inspect`, `sigtrap_openui`)

---

## Verification & Deployment

```bash
npm run build                        # compile TypeScript -> dist/
npm run typecheck                    # strict tsc --noEmit
npm test                             # core, detector, Nebius client, OpenUI AST, API & MCP tests
npm run bench:suite                  # 20-case Stage 0 trap suite (+ live Nebius OpenUI check if key set)
node scripts/build-worker-assets.mjs # build Cloudflare Workers static bundle + CSP _headers
```

Deploy to Cloudflare Workers:

```bash
npx wrangler secret put NEBIUS_API_KEY
npm run deploy
```

> **Telemetry honesty:** Every `ttftMs`, `decodeMs`, `outputTokens`, `decodeTokPerSec`, and `servedModel` displayed in the console or CLI stats is measured directly from live Nebius SSE streams. Missing fields remain `null` / `n/a` and are never fabricated.
