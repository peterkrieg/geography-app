import { sqliteTable, text, integer, real, primaryKey, index } from "drizzle-orm/sqlite-core";

// ------------------------------------------------------------------ Better Auth core tables
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const rateLimit = sqliteTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: integer("last_request").notNull(),
});

// ------------------------------------------------------------------ App tables
export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  packs: text("packs", { mode: "json" }).$type<string[]>().notNull(),
  cardTypes: text("card_types", { mode: "json" }).$type<string[]>().notNull(),
  newPerDay: integer("new_per_day").notNull().default(15),
  retention: real("retention").notNull().default(0.9),
  updatedAt: integer("updated_at").notNull(),
});

/** One row per (user, entity, card type) that has been seen at least once. Missing row = new card. */
export const cardState = sqliteTable(
  "card_state",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    cardType: text("card_type").notNull(),
    due: integer("due").notNull(), // ms epoch; mirrors fsrs.dueAt for indexing
    state: integer("state").notNull(), // 0 new, 1 learning, 2 review, 3 relearning
    reps: integer("reps").notNull(),
    lapses: integer("lapses").notNull(),
    stability: real("stability").notNull(),
    fsrs: text("fsrs", { mode: "json" }).notNull(), // full ts-fsrs card
    suspended: integer("suspended", { mode: "boolean" }).notNull().default(false),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.entityId, t.cardType] }), index("card_due_idx").on(t.userId, t.due)],
);

export const reviewLog = sqliteTable(
  "review_log",
  {
    id: text("id").notNull(), // client-generated, so retries are idempotent; unique per user
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    cardType: text("card_type").notNull(),
    rating: integer("rating").notNull(),
    prevState: integer("prev_state").notNull(),
    reviewedAt: integer("reviewed_at").notNull(),
    durationMs: integer("duration_ms"),
    answer: text("answer"),
    correct: integer("correct", { mode: "boolean" }),
    source: text("source").notNull().default("app"), // app | anki
    prevFsrs: text("prev_fsrs"), // card before this review ("new" if it had none), so it can be undone
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index("review_user_time_idx").on(t.userId, t.reviewedAt),
    index("review_card_idx").on(t.userId, t.entityId, t.cardType, t.reviewedAt),
  ],
);

/** A user's own memory hook for one fact; overrides/augments the curated ones. */
export const userHook = sqliteTable(
  "user_hook",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    fact: text("fact").notNull(),
    text: text("text").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.entityId, t.fact] })],
);
