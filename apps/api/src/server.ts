import type { Server } from "node:http";
import { createApp } from "./app.js";
import { connectDb, disconnectDb } from "./config/db.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { installProcessHandlers } from "./config/processHandlers.js";
import { createLimitedServer } from "./config/requestLimits.js";
import { applyServerTimeouts } from "./config/serverTimeouts.js";
import { waitForBackgroundTasks } from "./utils/background.js";

export type StartServerOptions = {
  connect?: () => Promise<void>;
  disconnect?: () => Promise<void>;
  registerProcessHandlers?: () => void;
  listenApp?: () => Server;
};

export async function startServer(options: StartServerOptions = {}): Promise<Server> {
  const {
    connect = connectDb,
    disconnect = disconnectDb,
    registerProcessHandlers = installProcessHandlers,
    listenApp = () =>
      createLimitedServer(createApp()).listen(env.PORT, () => {
        logger.info(`API listening on http://localhost:${env.PORT}`);
      }),
  } = options;

  registerProcessHandlers();
  await connect();
  const server = listenApp();
  // Set HTTP keep-alive, header, and request timeouts before accepting traffic so persistent
  // sockets outlive a 60 s load-balancer idle timeout and slow clients cannot hold sockets open.
  applyServerTimeouts(server);

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      // Stop accepting requests first, then let in-flight background work finish before the
      // database connection goes away. waitForBackgroundTasks caps the wait so a stuck task
      // cannot keep the process alive past the shutdown limit.
      await waitForBackgroundTasks();
      await disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  return server;
}

if (!process.env.VITEST) {
  startServer().catch((err) => {
    logger.error({ err }, "Failed to start");
    process.exit(1);
  });
}
