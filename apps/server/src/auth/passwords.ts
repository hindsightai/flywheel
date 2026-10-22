import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

/**
 * `promisify` picks the three-argument overload, so the options object would be read as the callback. Typed
 * here once rather than cast at each call.
 */
const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keyLength: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;

/**
 * Password hashing, with no dependency and no choices left to the caller.
 *
 * scrypt from `node:crypto` rather than a library, for the same reason the rest of this build avoids one where
 * the platform already has the primitive: a dependency here is a dependency in the path of every sign-in, and
 * the thing it would add is parameter bookkeeping that is five lines.
 *
 * The parameters are deliberately in the stored string rather than in a constant somewhere. A hash written
 * today has to stay verifiable after the cost is raised, and the only way to do that without a migration over
 * everybody's password is for each hash to carry the cost it was made with. `needsRehash` is how a sign-in
 * notices it is reading an old one.
 *
 * N = 2^15 with r = 8, p = 1 is the current recommendation and costs roughly 100 ms and 32 MB per attempt on
 * the hardware this runs on, which is the point: it is slow on purpose, and the memory is what makes it slow
 * for an attacker with a GPU too.
 */
const CURRENT = { N: 2 ** 15, r: 8, p: 1, keyLength: 64, saltBytes: 32 } as const;

/** Node's default `maxmem` is 32 MB and N = 2^15 needs slightly more than that, so it is stated rather than inherited. */
const MAX_MEM = 192 * 1024 * 1024;

/** `scrypt$N$r$p$salt$hash`, all base64url after the parameters. Self-describing, so a verify needs nothing else. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(CURRENT.saltBytes);
  const derived = await derive(password, salt, CURRENT);
  return `scrypt$${CURRENT.N}$${CURRENT.r}$${CURRENT.p}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

/**
 * Whether the password matches the stored hash.
 *
 * Returns false rather than throwing for every malformed input, because the caller is a sign-in route and the
 * difference between "wrong password" and "this row is corrupt" is not a difference an unauthenticated caller
 * is entitled to learn. Anything genuinely wrong with the row shows up as nobody being able to sign in, which
 * is the safe failure.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed) return false;
  const derived = await derive(password, parsed.salt, parsed);
  // Lengths must match before timingSafeEqual, which throws rather than returning false on a mismatch.
  if (derived.length !== parsed.hash.length) return false;
  return timingSafeEqual(derived, parsed.hash);
}

/** True when the stored hash was made with weaker parameters than the current ones, so a sign-in can upgrade it. */
export function needsRehash(stored: string): boolean {
  const parsed = parse(stored);
  if (!parsed) return true;
  return parsed.N < CURRENT.N || parsed.r < CURRENT.r || parsed.p < CURRENT.p || parsed.hash.length < CURRENT.keyLength;
}

interface Parsed {
  N: number;
  r: number;
  p: number;
  keyLength: number;
  salt: Buffer;
  hash: Buffer;
}

function parse(stored: string): Parsed | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [, n, r, p, salt, hash] = parts as [string, string, string, string, string, string];
  const parsed = { N: Number(n), r: Number(r), p: Number(p), salt: Buffer.from(salt, "base64url"), hash: Buffer.from(hash, "base64url") };
  if (!Number.isInteger(parsed.N) || !Number.isInteger(parsed.r) || !Number.isInteger(parsed.p)) return null;
  if (parsed.N < 2 || parsed.r < 1 || parsed.p < 1 || parsed.salt.length === 0 || parsed.hash.length === 0) return null;
  // An attacker who could write this column could otherwise ask the server for an arbitrarily expensive hash.
  if (parsed.N > 2 ** 20 || parsed.r > 32 || parsed.p > 16) return null;
  return { ...parsed, keyLength: parsed.hash.length };
}

async function derive(password: string, salt: Buffer, params: { N: number; r: number; p: number; keyLength: number }): Promise<Buffer> {
  // Normalised, so a password typed on a Mac and the same password typed on Linux are the same password.
  return scrypt(password.normalize("NFKC"), salt, params.keyLength, { N: params.N, r: params.r, p: params.p, maxmem: MAX_MEM });
}
