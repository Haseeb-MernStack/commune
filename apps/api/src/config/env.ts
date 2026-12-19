import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// Load the repo-root .env during local development; real env vars win in production.
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  MONGODB_URI: z.string().min(1),
  // The web app's address. A trailing slash is removed: browsers send Origin without one, and
  // CORS compares it exactly.
  CLIENT_ORIGIN: z
    .string()
    .url()
    .transform((v) => v.trim().replace(/\/+$/, "")),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  // Where uploaded images are stored. Relative paths resolve from the API's working directory.
  UPLOAD_DIR: z.string().default("uploads"),
  // How many reverse proxies sit in front of the API (used for correct client IPs in rate
  // limits). 1 = a single host proxy; 2 = Vercel rewrite in front of Render.
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  // Set all three to store images in Cloudinary instead of on local disk (needed on hosts
  // with an ephemeral disk, such as Render's free plan).
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  // Transactional email through Resend (https://resend.com). Without a key, emails are only
  // printed to the API log in development and are not sent in production.
  RESEND_API_KEY: z.string().optional(),
  // Most emails the whole site may send in 24 hours. Resend's free plan allows 100 a day, so
  // raise this only when your plan does. When it is reached, new emails wait until tomorrow.
  EMAIL_DAILY_LIMIT: z.coerce.number().int().min(1).default(100),
  EMAIL_FROM: z
    .string()
    .default("")
    .transform((v) => v?.trim() || "Commune <onboarding@resend.dev>"),
  // "Sign in with Google": the OAuth Web client ID (looks like 123-abc.apps.googleusercontent.com).
  GOOGLE_CLIENT_ID: z.string().optional(),
  // Paid posts, through Lemon Squeezy (https://lemonsqueezy.com). All four are needed for real
  // checkouts. Outside production, with none set, purchases are simulated so you can test.
  LEMONSQUEEZY_API_KEY: z.string().optional(),
  LEMONSQUEEZY_STORE_ID: z.string().optional(),
  LEMONSQUEEZY_VARIANT_ID: z.string().optional(),
  LEMONSQUEEZY_WEBHOOK_SECRET: z.string().optional(),
  // Share of each sale the platform keeps; the rest is credited to the post's author.
  PLATFORM_FEE_PERCENT: z.coerce.number().min(0).max(100).default(20),
  // The lower share kept on sales by Commune Plus members.
  PLUS_FEE_PERCENT: z.coerce.number().min(0).max(100).default(10),
  // Commune Plus: id of the SUBSCRIPTION variant in Lemon Squeezy (a recurring product).
  LEMONSQUEEZY_PLUS_VARIANT_ID: z.string().optional(),
  // Shown on the Plus page. The real price lives in Lemon Squeezy; keep this text in sync.
  PLUS_PRICE_LABEL: z
    .string()
    .default("")
    .transform((v) => v?.trim() || "$5 / month"),
  // Where messages from the Contact page are emailed (needs RESEND_API_KEY). They are always
  // saved in the database too.
  CONTACT_EMAIL: z
    .string()
    .default("")
    .transform((v) => v?.trim() || undefined),
  // The realtime (Socket.IO) service. Both must be set to push live events; without them the app
  // simply falls back to polling. The secret must be the same on both services.
  REALTIME_URL: z
    .string()
    .default("")
    .transform((v) => v.trim().replace(/\/+$/, "") || undefined),
  REALTIME_SECRET: z
    .string()
    .default("")
    .transform((v) => v.trim() || undefined),
  // Web Push (notifications when the site is closed). Create the pair once with
  // `npx web-push generate-vapid-keys`. Without both keys the feature is off.
  VAPID_PUBLIC_KEY: z
    .string()
    .default("")
    .transform((v) => v.trim() || undefined),
  VAPID_PRIVATE_KEY: z
    .string()
    .default("")
    .transform((v) => v.trim() || undefined),
  // Contact for push services: a mailto: or https: address. Defaults to the site address.
  VAPID_SUBJECT: z
    .string()
    .default("")
    .transform((v) => v.trim() || undefined),
  // Optional shared cache (an Upstash-style Redis reached over HTTPS). Set both to share cached
  // data between serverless instances. Without them each instance keeps its own memory cache.
  REDIS_REST_URL: z
    .string()
    .default("")
    .transform((v) => v.trim().replace(/\/+$/, "") || undefined),
  REDIS_REST_TOKEN: z
    .string()
    .default("")
    .transform((v) => v.trim() || undefined),
  // Where "new error" alerts are emailed (needs RESEND_API_KEY). Falls back to CONTACT_EMAIL.
  ALERT_EMAIL: z
    .string()
    .default("")
    .transform((v) => v.trim() || undefined),
  // Lemon Squeezy has a separate "test mode" (fake card numbers, no money). "false" (the default
  // in production) ignores test-mode checkouts and webhooks, so nobody can get Plus without
  // really paying. Set "true" only on a staging site or while you are testing. Unset = true in
  // development and tests, false in production.
  LEMONSQUEEZY_ACCEPT_TEST_MODE: z
    .string()
    .default("")
    .transform((v) => {
      const t = v.trim().toLowerCase();
      return t === "true" ? true : t === "false" ? false : process.env.NODE_ENV !== "production";
    }),
  // "true" makes a confirmed email address a condition of having an account: new accounts cannot
  // sign in until they open the link emailed to them, sessions of unconfirmed accounts end at
  // the next refresh, and writes are refused. Needs working email (see the check below).
  REQUIRE_VERIFIED_EMAIL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  // Comma-separated domains allowed even if they appear on the disposable email list.
  ALLOWED_EMAIL_DOMAINS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean),
    ),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

// Requiring confirmed emails without a way to send them would lock everyone out. In production
// that is refused at startup, with the reason, instead of failing quietly for each new person.
if (parsed.data.NODE_ENV === "production" && parsed.data.REQUIRE_VERIFIED_EMAIL) {
  const problems: string[] = [];
  if (!parsed.data.RESEND_API_KEY) problems.push("RESEND_API_KEY is not set");
  if (parsed.data.EMAIL_FROM.includes("resend.dev")) {
    problems.push(
      "EMAIL_FROM is still Resend's test sender, which only delivers to your own address",
    );
  }
  if (problems.length > 0) {
    console.error("REQUIRE_VERIFIED_EMAIL=true needs working email:");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
