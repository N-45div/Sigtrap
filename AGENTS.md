# Working on sigtrap

Read `SPEC.md` first.

## Rules
- TypeScript, Node 22+, ES modules (`.js` extensions in relative imports).
- Strict TypeScript (`tsc --noEmit` must pass with 0 errors).
- Zero fake or hardcoded telemetry numbers. Every `ttftMs`, `decodeMs`, `outputTokens`, `decodeTokPerSec`, and `servedModel` comes from real Fireworks responses via `src/fireworks.ts`.
- Never log, print, or commit API keys or `.env.local`.
- Core modules (`src/detector.ts`, `src/recovery.ts`, `src/fireworks.ts`, `src/app.ts`) must remain runtime-neutral (no `node:fs` in `src/app.ts` or `src/worker.ts`) so Cloudflare Workers deployment works cleanly.
- Keep unit tests fast and deterministic (mock `fireworksChat` in unit tests; real API calls happen only in `spikes/` and `scripts/`).
