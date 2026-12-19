import { Agent, setGlobalDispatcher } from 'undici';

// Keep-alive HTTP connection pool for warm Nebius API connections in Node.
setGlobalDispatcher(
  new Agent({
    keepAliveTimeout: 30_000,
    keepAliveMaxTimeout: 120_000,
    connections: 16,
  }),
);
