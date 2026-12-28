import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const records = sqliteTable("records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  module: text("module").notNull(),
  title: text("title").notNull(),
  date: text("date").notNull().default(""),
  amount: real("amount").notNull().default(0),
  qty: real("qty").notNull().default(0),
  // Fixed-point source of truth (migration 0004): money in integer paise,
  // fuel quantity in integer millilitres (0.001 L). REAL columns remain for
  // backward-compatible display/migration only.
  amountPaise: integer("amount_paise").notNull().default(0),
  qtyMilli: integer("qty_milli").notNull().default(0),
  status: text("status").notNull().default(""),
  party: text("party").notNull().default(""),
  product: text("product").notNull().default(""),
  data: text("data").notNull().default("{}"),
  environment: text("environment", { enum: ["production", "simulator", "demo"] }).notNull().default("production"),
  branchId: text("branch_id").notNull().default("main"),
  externalKey: text("external_key"),
  idempotencyKey: text("idempotency_key"),
  version: integer("version").notNull().default(1),
  lastMutationId: text("last_mutation_id").notNull().default(""),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const recordVersions = sqliteTable("record_versions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recordId: integer("record_id").notNull(),
  version: integer("version").notNull(),
  action: text("action").notNull(),
  actor: text("actor").notNull().default(""),
  snapshot: text("snapshot").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
