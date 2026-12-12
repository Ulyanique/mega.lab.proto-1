import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/** Каждый репозиторий Ulyanique/* — «источник» в лаборатории. */
export const repos = pgTable("repos", {
  name: text("name").primaryKey(),
  description: text("description"),
  language: text("language"),
  htmlUrl: text("html_url").notNull(),
  defaultBranch: text("default_branch").notNull().default("main"),
  size: integer("size").notNull().default(0),
  stars: integer("stars").notNull().default(0),
  pushedAt: timestamp("pushed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }),
  kind: text("kind").notNull().default("other"),
  family: text("family").notNull().default(""),
  iteration: integer("iteration"),
  capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
  stack: jsonb("stack").$type<string[]>().notNull().default([]),
  score: real("score").notNull().default(0),
  scoreParts: jsonb("score_parts").$type<Record<string, number>>().notNull().default({}),
  lastCommit: text("last_commit"),
  lastCommitAt: timestamp("last_commit_at", { withTimezone: true }),
  itemCount: integer("item_count").notNull().default(0),
  /** Отпечаток содержимого контрактных файлов (детали/материалы) — чтобы ловить изменения между синками. */
  contentHash: text("content_hash"),
  /** Что именно изменилось в контенте при последнем синке: { added, removed, changed, total }. */
  lastDiff: jsonb("last_diff").$type<{ added: number; removed: number; changed: number; total: number }>(),
  ignored: boolean("ignored").notNull().default(false),
  enrichedPushedAt: timestamp("enriched_pushed_at", { withTimezone: true }),
  classificationVersion: integer("classification_version").notNull().default(0),
  classificationEvidence: jsonb("classification_evidence")
    .$type<{ method: "name" | "description" | "manifest" | "source" | "none"; confidence: "high" | "medium" | "unknown"; signals: string[] }>()
    .notNull()
    .default({ method: "none", confidence: "unknown", signals: [] }),
  ingestedPushedAt: timestamp("ingested_pushed_at", { withTimezone: true }),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Лента изменений: что появилось и что обновилось. */
export const repoEvents = pgTable("repo_events", {
  id: serial("id").primaryKey(),
  repo: text("repo").notNull(),
  type: text("type").notNull(),
  detail: text("detail"),
  pushedAt: timestamp("pushed_at", { withTimezone: true }),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export const syncRuns = pgTable("sync_runs", {
  id: serial("id").primaryKey(),
  trigger: text("trigger").notNull().default("manual"),
  status: text("status").notNull().default("running"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  found: integer("found").notNull().default(0),
  added: integer("added").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  ingested: integer("ingested").notNull().default(0),
  rateRemaining: integer("rate_remaining"),
  log: text("log").notNull().default(""),
});

/** Образцы из репозиториев: детали каталога (part/1) и материалы (material/1). */
export const catalogItems = pgTable("catalog_items", {
  key: text("key").primaryKey(),
  repo: text("repo").notNull(),
  kind: text("kind").notNull(),
  itemId: text("item_id").notNull(),
  name: text("name").notNull(),
  category: text("category"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  data: jsonb("data").$type<unknown>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Ручное закрепление лучшего провайдера для возможности (capability). */
export const providerPins = pgTable("provider_pins", {
  capability: text("capability").primaryKey(),
  repo: text("repo").notNull(),
});

/** Именованные рабочие пространства: раскладка панелей + граф. */
export const workspaces = pgTable("workspaces", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  layout: jsonb("layout").$type<unknown>().notNull(),
  graph: jsonb("graph").$type<unknown>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
