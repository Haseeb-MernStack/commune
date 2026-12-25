import type { Server } from "node:http";

/**
 * Node HTTP defaults (`keepAliveTimeout`: 5 s, `headersTimeout`: 60 s, `requestTimeout`: 300 s)
 * assume direct connections rather than a load balancer. Reverse proxies and managed hosts
 * (Render, Docker proxies, Nginx, AWS ALB) typically keep upstream sockets open for 60 s; when
 * Node closes an idle socket after 5 s just as the proxy sends the next request on it, clients
 * receive intermittent 502 Bad Gateway errors.
 *
 * Used only by the long-lived server (`apps/api/src/server.ts`); Vercel serverless invocations
 * (`apps/api/src/vercelHandler.ts`) do not manage a persistent socket listener and are unchanged.
 */

/** Kept above the 60 s idle timeout used by most cloud load balancers. */
export const SERVER_KEEP_ALIVE_TIMEOUT_MS = 65_000;

/**
 * Must exceed `SERVER_KEEP_ALIVE_TIMEOUT_MS` (and Node's default 60 s `headersTimeout`) so Node
 * does not time out request headers on an idle keep-alive socket before reuse.
 */
export const SERVER_HEADERS_TIMEOUT_MS = 66_000;

/**
 * Bounds how long Node waits to receive a complete request (headers + body), mitigating slow
 * client attacks while aligning with Vercel's 30 s `maxDuration` (`LONG_REQUEST_BUDGET_MS`: 25 s).
 */
export const SERVER_REQUEST_TIMEOUT_MS = 30_000;

export const SERVER_TIMEOUTS = {
  keepAliveTimeout: SERVER_KEEP_ALIVE_TIMEOUT_MS,
  headersTimeout: SERVER_HEADERS_TIMEOUT_MS,
  requestTimeout: SERVER_REQUEST_TIMEOUT_MS,
} as const;

/** Applies the long-lived server HTTP keep-alive, header, and request timeouts. */
export function applyServerTimeouts(server: Server): Server {
  server.keepAliveTimeout = SERVER_TIMEOUTS.keepAliveTimeout;
  server.headersTimeout = SERVER_TIMEOUTS.headersTimeout;
  server.requestTimeout = SERVER_TIMEOUTS.requestTimeout;
  return server;
}
