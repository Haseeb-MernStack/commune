import crypto from "node:crypto";
import bcrypt from "bcryptjs";

/**
 * The only place passwords are hashed or checked.
 *
 * New hashes use scrypt from `node:crypto`. Node runs it on the libuv thread pool, so hashing a
 * password never stops the event loop from serving other requests (the pure JavaScript bcrypt
 * it replaces did all its work on the main thread). It needs no native package to install, so it
 * builds the same on Vercel, Render and a laptop.
 *
 * Stored form: `$scrypt$ln=16,r=8,p=2$<salt>$<hash>` (salt and hash in base64url). The cost is in
 * the string, so raising it later never breaks an older hash, and `needsRehash` says when a
 * hash was made with older settings.
 *
 * Hashes made before this module existed are bcrypt (`$2a$`, `$2b$` or `$2y$`). They still
 * verify, and the next successful sign-in replaces them with a scrypt hash, so nobody has to
 * reset a password.
 *
 * To raise the cost, change SCRYPT_COST below (never lower it to go faster). N doubles the work
 * and memory each time `logN` goes up by one. Memory use is about 128 * N * r bytes for each
 * hash running at once (64 MiB at the current settings), so check the instance memory first.
 */
export const SCRYPT_COST = { logN: 16, r: 8, p: 2 } as const;

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const PREFIX = "$scrypt$";

/** A stored hash is attacker-influenced only if the database is, but its cost is still bounded. */
const LIMITS = { maxLogN: 20, maxR: 16, maxP: 16 } as const;

/** Passwords are at most this long (the sign-up form and schemas already enforce it). */
const MAX_PASSWORD_BYTES = 1024;

interface Params {
  logN: number;
  r: number;
  p: number;
}

function derive(password: string, salt: Buffer, { logN, r, p }: Params): Promise<Buffer> {
  const N = 2 ** logN;
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password.normalize("NFKC"),
      salt,
      KEY_LENGTH,
      // maxmem must cover the 128 * N * r bytes the algorithm needs, with some room.
      { N, r, p, maxmem: 128 * N * r * 2 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

function parse(stored: string): { params: Params; salt: Buffer; hash: Buffer } | null {
  const [, scheme, paramText, saltText, hashText, extra] = stored.split("$");
  if (scheme !== "scrypt" || !paramText || !saltText || !hashText || extra !== undefined) {
    return null;
  }
  const m = /^ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})$/.exec(paramText);
  if (!m) return null;
  const params = { logN: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  if (
    params.logN < 1 ||
    params.logN > LIMITS.maxLogN ||
    params.r < 1 ||
    params.r > LIMITS.maxR ||
    params.p < 1 ||
    params.p > LIMITS.maxP
  ) {
    return null;
  }
  const salt = Buffer.from(saltText, "base64url");
  const hash = Buffer.from(hashText, "base64url");
  if (salt.length < 8 || hash.length !== KEY_LENGTH) return null;
  return { params, salt, hash };
}

/** Hashes a password with a fresh random salt and the current cost. */
export async function hashPassword(password: string): Promise<string> {
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) throw new Error("Password is too long");
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, SCRYPT_COST);
  const { logN, r, p } = SCRYPT_COST;
  return `${PREFIX}ln=${logN},r=${r},p=${p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

/** True when `password` matches `stored`. Anything that is not a known hash format is false. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return false;
  if (stored.startsWith(PREFIX)) {
    const parsed = parse(stored);
    if (!parsed) return false;
    const key = await derive(password, parsed.salt, parsed.params);
    return crypto.timingSafeEqual(key, parsed.hash);
  }
  if (/^\$2[aby]\$/.test(stored)) {
    try {
      return await bcrypt.compare(password, stored);
    } catch {
      return false;
    }
  }
  return false;
}

/** True when a stored hash is not scrypt with the current cost, so it should be replaced. */
export function needsRehash(stored: string): boolean {
  const parsed = stored.startsWith(PREFIX) ? parse(stored) : null;
  if (!parsed) return true;
  const { logN, r, p } = SCRYPT_COST;
  return parsed.params.logN !== logN || parsed.params.r !== r || parsed.params.p !== p;
}

let dummy: Promise<string> | undefined;

/**
 * A hash of a password nobody has, made once. Sign-in checks against it when the email is
 * unknown, so an unknown email takes as long as a wrong password.
 */
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(crypto.randomBytes(16).toString("hex"));
  return dummy;
}
