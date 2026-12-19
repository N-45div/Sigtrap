import speedSpike from '../spikes/results/01-speed-race.json' with { type: 'json' };
import codexAb from '../benchmarks/results/codex-ab.json' with { type: 'json' };
import { createSigtrapApp } from './app.js';

const { app } = createSigtrapApp({
  speedSpike,
  benchmarks: codexAb,
});

export default {
  fetch(request: Request): Promise<Response> | Response {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/v1/') && path !== '/mcp') {
      return new Response('Not found', { status: 404 });
    }
    return app.fetch(request);
  },
};
