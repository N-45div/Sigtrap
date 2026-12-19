# Working on sigtrap (Burn the Chat — OpenUI + Nebius)

## Rules
- TypeScript, Node 22+, ES modules (`.js` extensions in relative imports).
- Strict TypeScript (`tsc --noEmit` must pass with 0 errors).
- Inference runs exclusively on **Nebius** (`src/nebius.ts`, `NEBIUS_API_KEY`).
- Generative UI uses official **OpenUI** (`@openuidev/lang-core` on server/CLI + `@openuidev/browser-bundle` `Renderer` & `openuiChatLibrary` in browser).
- Zero fake or hardcoded telemetry numbers. Every `ttftMs`, `decodeMs`, `outputTokens`, `decodeTokPerSec`, and `servedModel` comes from real Nebius responses.
- Never log, print, or commit API keys or `.env.local`.
- Core modules (`src/detector.ts`, `src/openui.ts`, `src/recovery.ts`, `src/nebius.ts`, `src/app.ts`) must remain runtime-neutral (no `node:fs`) so Cloudflare Workers works cleanly.
