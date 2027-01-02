// First: registers the query time limit before the routes load the models.
import "./config/queryTimeLimit.js";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp, startTime } from "pino-http";
import { uploadUrlSchema } from "@commune/shared";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { asyncHandler } from "./utils/errors.js";
import { resolveRequestId } from "./utils/requestId.js";
import { resolveRequestLogLevel } from "./utils/requestLogLevel.js";
import { requireJsonBody } from "./middleware/contentType.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { blockAiBots, noStore, originGuard } from "./middleware/security.js";
import { globalLimiter } from "./middleware/rateLimit.js";
import { requestBudget } from "./middleware/requestBudget.js";
import { bodyFieldLimit, requestLimits } from "./middleware/requestLimits.js";
import { lemonSqueezyWebhook, rawBody } from "./controllers/paymentController.js";
import { router } from "./routes/index.js";
import { cloudImageUrl, uploadDir, usesCloudStorage } from "./services/uploadService.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  // Weak ETags on every body, so an unchanged public list is answered with 304 and no body
  // when the client sends its ETag back. This is Express's default, set here so it is not lost.
  app.set("etag", "weak");
  // Needed for correct client IPs (rate limiting) behind reverse proxies. Set TRUST_PROXY to
  // the number of proxies in front of the API (2 for a Vercel rewrite in front of Render).
  app.set("trust proxy", env.TRUST_PROXY);
  // Queries are flat (`a=1&b=2`), so the parser that builds nested objects is not needed.
  app.set("query parser", "simple");

  // Only method, path (no query string) and status are logged. The default serializers would
  // write every request header (cookies, tokens, client IPs) to the log on every call.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => resolveRequestId(req.headers["x-request-id"]),
      serializers: {
        req: (req: { id?: unknown; method?: string; url?: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) => {
        const startedAt = res[startTime];
        const elapsedMs = typeof startedAt === "number" ? Math.max(0, Date.now() - startedAt) : 0;
        return resolveRequestLogLevel(res.statusCode, elapsedMs, err, {
          sampleRate: env.LOG_SAMPLE_RATE,
        });
      },
      autoLogging: { ignore: (req) => req.url === "/api/health" },
    }),
  );
  app.use((req, res, next) => {
    res.set("X-Request-Id", String(req.id));
    next();
  });
  app.use(
    helmet({
      // The web app runs on another origin and must be allowed to display uploaded images.
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  // X-Request-Id is exposed so the web app can show it as a reference code on error screens.
  // Browsers may reuse a preflight answer for 10 minutes, so repeated cross-origin calls to the
  // same URL do not each send an OPTIONS request first. Preflights are answered here, before the
  // rate limiters and the routes, so they never reach the database.
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true,
      exposedHeaders: ["X-Request-Id"],
      maxAge: 600,
    }),
  );
  // API responses are data, not pages: keep them out of search indexes.
  app.use("/api", (_req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });
  app.use(blockAiBots);
  app.use(requestLimits);
  app.use(globalLimiter);

  // Uploaded images. File names are random, so they can be cached for a long time.
  // Helmet already sets X-Content-Type-Options: nosniff on these responses.
  if (usesCloudStorage) {
    app.get("/uploads/:file", (req, res) => {
      const file = req.params.file ?? "";
      if (!uploadUrlSchema.safeParse(`/uploads/${file}`).success) {
        res.status(404).json({ error: "Not found", code: "NOT_FOUND" });
        return;
      }
      // `s-maxage` lets the CDN answer repeat requests without running the function.
      res.set("Cache-Control", "public, max-age=2592000, s-maxage=2592000, immutable");
      res.redirect(
        302,
        cloudImageUrl(file, Number(req.query.s) || undefined, Number(req.query.w) || undefined),
      );
    });
  } else {
    app.use(
      "/uploads",
      express.static(uploadDir, {
        index: false,
        dotfiles: "ignore",
        maxAge: "30d",
        immutable: true,
      }),
    );
  }

  // The payment webhook needs the raw bytes to check the provider's signature, so it is
  // registered before the JSON parser.
  app.post("/api/webhooks/lemonsqueezy", rawBody, asyncHandler(lemonSqueezyWebhook));

  // 32 KB covers max-length posts (2000 + 5000 chars) in 3-byte UTF-8 scripts plus metadata.
  app.use(requireJsonBody);
  app.use(express.json({ limit: "32kb" }));
  app.use(bodyFieldLimit);
  app.use(cookieParser());

  // API answers carry personal data and tokens: never let a browser or proxy cache them. Handlers
  // that are meant to be cached (the news feed) set their own Cache-Control afterwards.
  app.use("/api", requestBudget, noStore, originGuard, router);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
