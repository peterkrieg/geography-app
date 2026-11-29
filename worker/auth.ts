import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./db/schema";
import { createAuthMiddleware } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { hashPassword, isLegacyHash, verifyPassword } from "./lib/password";

export function createAuth(env: Env) {
  const db = drizzle(env.DB, { schema });
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, prompt: "select_account" as const } }
      : {};
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "sqlite", schema, transaction: false }), // D1 has no interactive transactions
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    socialProviders: google,
    account: { accountLinking: { enabled: true, trustedProviders: ["google"] } },
    session: { expiresIn: 60 * 60 * 24 * 60, updateAge: 60 * 60 * 24 * 7, cookieCache: { enabled: true, maxAge: 5 * 60 } },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: { "/sign-in/email": { window: 60, max: 8 }, "/sign-up/email": { window: 3600, max: 10 } },
    },
    hooks: {
      // Upgrade old PBKDF2 hashes to scrypt on a successful password sign-in (the only time we have the password).
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const userId = ctx.context.newSession?.user.id;
        const password = (ctx.body as { password?: string } | undefined)?.password;
        if (!userId || !password) return;
        const where = and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential"));
        const [acct] = await db.select({ password: schema.account.password }).from(schema.account).where(where).limit(1);
        if (isLegacyHash(acct?.password)) {
          await db.update(schema.account).set({ password: await hashPassword(password), updatedAt: new Date() }).where(where);
        }
      }),
    },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    trustedOrigins: [env.BETTER_AUTH_URL, "http://localhost:5173"],
  });
}

export type Auth = ReturnType<typeof createAuth>;
