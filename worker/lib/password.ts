/**
 * Passwords are hashed with scrypt (Better Auth's default: N=16384, r=16, p=1, 64-byte key,
 * stored as "<salt hex>:<key hex>"). On Workers this runs natively through node:crypto.
 *
 * Accounts created while the app was on the Workers free plan (10ms CPU) have PBKDF2-SHA256
 * hashes ("pbkdf2$<iterations>$<salt b64>$<hash b64>"). Those still verify, and are rehashed
 * to scrypt the next time the user signs in (see the sign-in hook in auth.ts).
 */
import { hashPassword as scryptHash, verifyPassword as scryptVerify } from "better-auth/crypto";

export const hashPassword = (password: string) => scryptHash(password);
export const isLegacyHash = (hash: string | null | undefined) => !!hash?.startsWith("pbkdf2$");

export async function verifyPassword({ hash, password }: { hash: string; password: string }): Promise<boolean> {
  return isLegacyHash(hash) ? verifyPbkdf2(hash, password) : scryptVerify({ hash, password });
}

const enc = new TextEncoder();
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function verifyPbkdf2(hash: string, password: string): Promise<boolean> {
  const [, iter, salt, expected] = hash.split("$");
  if (!iter || !salt || !expected) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const actual = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(salt), iterations: Number(iter) }, key, 256));
  const exp = unb64(expected);
  if (actual.length !== exp.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i]! ^ exp[i]!;
  return diff === 0;
}
