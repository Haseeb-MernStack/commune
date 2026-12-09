# @commune/realtime

A small always-on Socket.IO service that delivers live messages, typing, online status and notification events to browsers. The API stays the source of truth and pushes events here.

## Run it

Run these from the repository root. `npm run dev` at the root starts this service together with the API and web app.

| Command                                  | What it does                               |
| ---------------------------------------- | ------------------------------------------ |
| `npm run dev -w @commune/realtime`       | Start with reload on http://localhost:4100 |
| `npm run build -w @commune/realtime`     | Bundle `src/index.ts` into `dist/index.js` |
| `npm run start -w @commune/realtime`     | Run the built `dist/index.js`              |
| `npm run typecheck -w @commune/realtime` | TypeScript check                           |
| `npm test -w @commune/realtime`          | Vitest tests with real Socket.IO clients   |

It reads `.env` from the repository root and exits with a list of problems if a value is missing. It needs `JWT_ACCESS_SECRET` and `REALTIME_SECRET` (both 32 or more characters, the same values as the API), `CLIENT_ORIGIN` and `API_URL`. `PORT` defaults to 4100, and `GET /health` answers `{"status":"ok"}`. To connect the API to it, set `REALTIME_URL` and `REALTIME_SECRET` on the API. See [docs/REALTIME.md](../../docs/REALTIME.md).

## Where things live

- `src/index.ts` loads the config, starts the server and handles shutdown
- `src/server.ts` the HTTP and Socket.IO server, including `/health` and the secret-protected `/internal/*` routes
- `src/config.ts` environment checks, `src/auth.ts` token and secret checks
- `src/membership.ts` asks the API who is in a conversation, `src/limits.ts` rate limiting, `src/log.ts` logging
- `src/tests/` the tests

## Connection state recovery

Socket.IO `connectionStateRecovery` is enabled with a 2-minute window so brief network drops recover missed packets and room memberships automatically. When scaling to multiple realtime instances with the Redis adapter (#390), standard pub/sub adapters do not persist missed packets across instances, so packet replay requires a recovery-capable adapter (such as `@socket.io/redis-streams-adapter`); sticky sessions are still required for HTTP long-polling/handshake routing, not as a replacement for packet persistence. Longer outages always fall back to the web catch-up request (`GET /api/messages/:id?after=<lastId>`).

## More

[Real time](../../docs/REALTIME.md) (including how to deploy it with the `render.yaml` blueprint) · [Architecture](../../docs/ARCHITECTURE.md) · [Testing](../../docs/TESTING.md)
