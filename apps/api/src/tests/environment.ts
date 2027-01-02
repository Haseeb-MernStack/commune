import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://localhost:27017/commune-test";
process.env.CLIENT_ORIGIN = "http://localhost:5173";
process.env.JWT_ACCESS_SECRET = "test-secret-test-secret-test-secret-123";
// A real .env (loaded by the config) must never change test behaviour: blank values win over
// the file, so tests always use local-disk uploads, no email provider and no verification gate.
process.env.CLOUDINARY_CLOUD_NAME = "";
process.env.CLOUDINARY_API_KEY = "";
process.env.CLOUDINARY_API_SECRET = "";
process.env.RESEND_API_KEY = "";
// Registered before any test imports a model, as app.ts does in production.
await import("../config/queryTimeLimit.js");
process.env.GOOGLE_CLIENT_ID = "";
process.env.LEMONSQUEEZY_API_KEY = "";
process.env.LEMONSQUEEZY_STORE_ID = "";
process.env.LEMONSQUEEZY_VARIANT_ID = "";
process.env.LEMONSQUEEZY_WEBHOOK_SECRET = "";
process.env.PLATFORM_FEE_PERCENT = "20";
process.env.PLUS_FEE_PERCENT = "10";
process.env.LEMONSQUEEZY_PLUS_VARIANT_ID = "";
process.env.REQUIRE_VERIFIED_EMAIL = "false";
process.env.ALLOWED_EMAIL_DOMAINS = "";
process.env.EMAIL_DAILY_LIMIT = "100";
process.env.REALTIME_URL = "";
process.env.REALTIME_SECRET = "";
process.env.VAPID_PUBLIC_KEY = "";
process.env.VAPID_PRIVATE_KEY = "";
process.env.VAPID_SUBJECT = "";
// Tests write uploaded files to a throwaway folder, never into the project.
process.env.UPLOAD_DIR = path.join(os.tmpdir(), "commune-test-uploads");
