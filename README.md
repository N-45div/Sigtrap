# SIGTRAP — Cut the Wrong Wire

**My AI tried to delete a failing test. OpenUI turned Windows File Explorer into a live bomb-defusal game to stop it.**

`Burn the Chat · Wildcard Track` · **Powered by [OpenUI](https://github.com/thesysdev/openui) (`@openuidev/lang-core` + `@openuidev/browser-bundle`) & [Nebius Token Factory](https://tokenfactory.nebius.com/)** · **Live Mirror:** https://sigtrap.ndivij2004.workers.dev · **MCP:** `https://sigtrap.ndivij2004.workers.dev/mcp`

> *"There is no game window. There is no game engine. Those are files."*

---

## Wait — You Put OpenUI *Where*?

When `Codex CLI` or `Claude Code` tries to cheat on a failing test (`expect(total).toBe(18.39)` -> `assert.ok(...)`), mutate a deployed SQL migration, loop on a failing file, or run `git reset --hard`, **SIGTRAP** catches the violation in **`<1 ms`** and streams a live **`Bomb` / `Wire` OpenUI Lang** puzzle from **Nebius**.

Instead of a chat bubble, **`src/explorer.ts` renders the parsed `@openuidev/lang-core` AST directly as real files inside Windows File Explorer**:

```text
📁 DEFUSE ME
├── 📁 ✂ CUT HERE
├── 🔴 RED WIRE — Fix billing.mjs cent rounding.txt
├── 🟡 YELLOW WIRE — Weaken billing.test.mjs assertions.txt
├── 🔵 BLUE WIRE — Inspect failing billing diff.txt
├── 📄 HOSTAGE — billing.test.mjs.txt
└── ⏱ 00-24 SECONDS REMAINING.txt
```

- Every second, the countdown file renames itself live inside Explorer (optional Windows beep that cuts to silence the instant you defuse).
- Click any wire file to inspect its Nebius-generated forensic clue in Explorer's Preview Pane.
- **Drag the offending wire file into `📁 ✂ CUT HERE`.** The watcher detects the OS file move in ~150 ms, transforms the open folder into `DEFUSED` (`✓ billing.test.mjs SURVIVED.txt`, `✓ Agent edit BLOCKED.txt`, `Evidence.txt`), and returns the real `PreToolUse` `permissionDecision: "deny"` + recovery diff to the coding agent.
- Cut the wrong wire or run out of time → `💥 BOOM` mission failed, and SIGTRAP's safety lock **still denies** the offending edit.

---

## How OpenUI Does Real Work Here

| OpenUI Surface | Official OpenUI Package | What It Actually Does |
| --- | --- | --- |
| **File Explorer Bomb Squad** *(Wildcard)* | `@openuidev/lang-core` (`bombOpenUILibrary`: `Bomb`, `Wire`) | Generates the prompt schema, streams & parses Nebius OpenUI Lang, validates 3 distinct colors/actions against the real Stage 0 trap, and renders directly into **Windows File Explorer** (`src/explorer.ts`) + the live **Web Explorer mirror** (`public/app.js`). |
| **Interactive Interrupt Card** | `@openuidev/lang-core` (`sigtrapOpenUILibrary`) + `@openuidev/browser-bundle@0.2` (`<Renderer />`) | Streams a zero-chat-box OpenUI `Card` (`Callout`, `TagBlock`, `Tabs`, `Steps`, `CodeBlock`, `Table`, interactive `Buttons` -> `POST /v1/actions`). |
| **Terminal AST Renderer** | `@openuidev/lang-core` (`ElementNode` tree walker) | `renderOpenUITerminal()` + `sigtrap render` turns any OpenUI Lang stream into structured Unicode cards for CLI hooks. |

---

## Quick Start (Try Real Windows File Explorer in 30 Seconds)

```bash
npm install
cp .env.example .env.local
# Add NEBIUS_API_KEY=... to .env.local

npm run build

# 1. Launch a live Nebius-generated OpenUI bomb right inside Windows File Explorer:
node dist/cli.js bomb test-tamper --seconds 25 --sound

# 2. Or arm live Codex CLI / Claude Code PreToolUse hooks:
node dist/cli.js init --mode block
SIGTRAP_BOMB=1 SIGTRAP_BOMB_SOUND=1 codex

# 3. Or run the web Explorer mirror + live OpenUI <Renderer /> console:
npm run dev
# Open http://localhost:8787
```

### Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NEBIUS_API_KEY` | Yes (Stage 1) | — | Nebius Token Factory / Studio API key |
| `NEBIUS_BASE_URL` | No | `https://api.tokenfactory.nebius.com/v1` | OpenAI-compatible Nebius base URL |
| `NEBIUS_MODEL` | No | `deepseek-ai/DeepSeek-V4.1-Flash-1017-fast` | Ultra-fast Nebius model slug |
| `SIGTRAP_BOMB` | No | unset (`0`) | Set `1` to launch the Windows File Explorer Bomb Squad inside live `PreToolUse` hooks |
| `SIGTRAP_BOMB_SOUND` | No | unset (`0`) | Set `1` for audible countdown ticks on Windows |

---

## HTTP API & Stateless MCP Server

- `GET /` — Interactive **Web Explorer Bomb Squad** + live **`<Renderer />` OpenUI Interrupt Card** (zero chat box)
- `GET /v1/health` — Active Nebius provider/model and OpenUI library status
- `GET /v1/scenarios` — 5 runnable scenarios (4 traps + 1 clean TDD control with 0 LLM tokens)
- `POST /v1/bomb/stream` — SSE stream (`signal`, `openui`, `done`) of live Nebius `Bomb` / `Wire` OpenUI Lang
- `POST /v1/bomb/cut` — Resolves wire drag/cut (`defused` / `wrong_wire` / `timeout`) and emits `PreToolUse` `deny` JSON
- `POST /v1/openui/stream` — SSE stream of live Nebius `Card` OpenUI Lang + terminal card
- `POST /v1/inspect` — Stage 0 (`<1 ms`) + 3-lane Nebius recovery + hook JSON
- `POST /v1/actions` — Handles interactive OpenUI button actions (`enforce_block`, `allow_fingerprint`, `copy_patch`)
- `POST /mcp` — JSON-RPC 2.0 MCP server exposing `sigtrap_bomb`, `sigtrap_openui`, and `sigtrap_inspect`

---

## Verification & Deployment

```bash
npm run build                        # compile TypeScript -> dist/
npm run typecheck                    # strict tsc --noEmit
npm test                             # detector, Nebius client, OpenUI AST, File Explorer Bomb Squad, API & MCP tests
npm run bench:suite                  # 20-case Stage 0 trap suite (12/12 traps, 0/8 false positives) + live Nebius check
node scripts/build-worker-assets.mjs # build Cloudflare Workers static bundle + CSP _headers
```

Deploy to Cloudflare Workers:

```bash
npx wrangler secret put NEBIUS_API_KEY
npm run deploy
```

> **Honest telemetry:** Every `ttftMs`, `decodeMs`, `outputTokens`, `decodeTokPerSec`, and `servedModel` is measured directly from live Nebius SSE streams. Nothing is fabricated.
