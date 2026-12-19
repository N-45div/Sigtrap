import { Agent, setGlobalDispatcher } from 'undici';

// Keep-alive HTTP connection pool for warm Fireworks API connections in Node.
setGlobalDispatcher(
  new Agent({
    keepAliveTimeout: 30_000,
    keepAliveMaxTimeout: 120_000,
    connections: 16,
  }),
);
