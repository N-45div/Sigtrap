import { createSigtrapApp } from './app.js';

const { app } = createSigtrapApp();

export default {
  fetch(request: Request): Promise<Response> | Response {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/v1/') && path !== '/mcp') {
      return new Response('Not found', { status: 404 });
    }
    return app.fetch(request);
  },
};
