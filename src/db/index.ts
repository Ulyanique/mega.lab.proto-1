import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { sql } from "drizzle-orm";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * Два режима хранения:
 *  - `postgres` — задан DATABASE_URL (продакшен, общая база);
 *  - `embedded` — DATABASE_URL не задан: встроенный PostgreSQL (PGlite, WASM) с файлом в `.data/pglite`.
 *    Нужен, чтобы лаборатория запускалась одной командой `npm run dev` — без установки СУБД.
 * Схема запросов drizzle одинакова для обоих драйверов, поэтому тип приводится к одному.
 */
export type DbMode = "postgres" | "embedded";

export const dbMode: DbMode = process.env.DATABASE_URL ? "postgres" : "embedded";

type Database = NodePgDatabase<Record<string, never>>;

const globalForDb = globalThis as typeof globalThis & {
  __labDb?: Database;
  __labDbMode?: DbMode;
  __labPool?: Pool;
  __labSchema?: Promise<void>;
};

function createDb(): Database {
  if (dbMode === "postgres") {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    globalForDb.__labPool = pool;
    return drizzlePg(pool) as unknown as Database;
  }
  // Требуется синхронный доступ к db из роутов: конструктор PGlite не блокирует,
  // запросы ставятся в очередь до готовности WASM-инстанса.
  const dir = resolve(/* turbopackIgnore: true */ process.env.LAB_PGLITE_DIR || ".data/pglite");
  // PGlite не создаёт родительские каталоги сам
  mkdirSync(dirname(dir), { recursive: true });
  const client = new PGlite(dir);
  return drizzlePglite(client) as unknown as Database;
}

export const db: Database = globalForDb.__labDb ?? createDb();
// переиспользуем соединение при горячей перезагрузке в dev
globalForDb.__labDb = db;
globalForDb.__labDbMode = dbMode;

const SCHEMA_STATEMENTS = [
  `create table if not exists repos (
    name text primary key,
    description text,
    language text,
    html_url text not null,
    default_branch text not null default 'main',
    size integer not null default 0,
    stars integer not null default 0,
    pushed_at timestamptz,
    created_at timestamptz,
    kind text not null default 'other',
    family text not null default '',
    iteration integer,
    capabilities jsonb not null default '[]'::jsonb,
    stack jsonb not null default '[]'::jsonb,
    score real not null default 0,
    score_parts jsonb not null default '{}'::jsonb,
    last_commit text,
    last_commit_at timestamptz,
    item_count integer not null default 0,
    content_hash text,
    last_diff jsonb,
    ignored boolean not null default false,
    enriched_pushed_at timestamptz,
    classification_version integer not null default 0,
    classification_evidence jsonb not null default '{"method":"none","confidence":"unknown","signals":[]}'::jsonb,
    ingested_pushed_at timestamptz,
    first_seen_at timestamptz not null default now(),
    synced_at timestamptz not null default now()
  )`,
  `alter table repos add column if not exists content_hash text`,
  `alter table repos add column if not exists last_diff jsonb`,
  `alter table repos add column if not exists classification_version integer not null default 0`,
  `alter table repos add column if not exists classification_evidence jsonb not null default '{"method":"none","confidence":"unknown","signals":[]}'::jsonb`,
  `create table if not exists repo_events (
    id serial primary key,
    repo text not null,
    type text not null,
    detail text,
    pushed_at timestamptz,
    at timestamptz not null default now()
  )`,
  `create index if not exists repo_events_at_idx on repo_events (at desc)`,
  `create table if not exists sync_runs (
    id serial primary key,
    trigger text not null default 'manual',
    status text not null default 'running',
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    found integer not null default 0,
    added integer not null default 0,
    updated integer not null default 0,
    ingested integer not null default 0,
    rate_remaining integer,
    log text not null default ''
  )`,
  `create table if not exists catalog_items (
    key text primary key,
    repo text not null,
    kind text not null,
    item_id text not null,
    name text not null,
    category text,
    meta jsonb not null default '{}'::jsonb,
    data jsonb,
    updated_at timestamptz not null default now()
  )`,
  `create index if not exists catalog_items_kind_idx on catalog_items (kind, item_id)`,
  `create table if not exists provider_pins (
    capability text primary key,
    repo text not null
  )`,
  `create table if not exists workspaces (
    id serial primary key,
    name text not null unique,
    layout jsonb not null,
    graph jsonb,
    updated_at timestamptz not null default now()
  )`,
];

/**
 * Идемпотентное создание схемы. Вызывается при старте сервера и в начале каждого
 * API-запроса (после первого раза — мгновенно), поэтому `drizzle-kit push` не обязателен.
 */
export function ensureSchema(): Promise<void> {
  if (!globalForDb.__labSchema) {
    globalForDb.__labSchema = (async () => {
      for (const statement of SCHEMA_STATEMENTS) {
        await db.execute(sql.raw(statement));
      }
    })().catch((e) => {
      globalForDb.__labSchema = undefined;
      throw e;
    });
  }
  return globalForDb.__labSchema;
}
