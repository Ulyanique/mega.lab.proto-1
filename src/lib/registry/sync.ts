import { createHash } from "node:crypto";
import { db, ensureSchema } from "@/db";
import { catalogItems, repoEvents, repos, syncRuns } from "@/db/schema";
import { eq, inArray, and, notInArray, sql } from "drizzle-orm";
import { classify, detectStack } from "./classify";
import snapshot from "./snapshot.json";

const OWNER = process.env.LAB_GITHUB_OWNER || "Ulyanique";
const GH = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";

interface GhRepo {
  name: string;
  description: string | null;
  language: string | null;
  html_url: string;
  default_branch: string;
  size: number;
  stargazers_count: number;
  pushed_at: string | null;
  created_at: string | null;
  archived: boolean;
  fork: boolean;
}

function ghHeaders(): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "mega-lab-sync" };
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

let rateRemaining: number | null = null;

async function ghJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: ghHeaders(), signal: AbortSignal.timeout(20000), cache: "no-store" });
    const rem = res.headers.get("x-ratelimit-remaining");
    if (rem !== null) rateRemaining = Number(rem);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** raw.githubusercontent.com может быть недоступен (корпоративный прокси, фильтр) — тогда читаем через API. */
let rawHostBlocked = false;

async function rawText(repo: string, branch: string, path: string): Promise<string | null> {
  if (!rawHostBlocked) {
    try {
      const res = await fetch(`${RAW}/${OWNER}/${repo}/${branch}/${encodeURI(path)}`, {
        signal: AbortSignal.timeout(20000),
        cache: "no-store",
      });
      if (res.ok) return await res.text();
      // 404 — файла нет, это не повод переключаться на другой источник
      if (res.status !== 404) rawHostBlocked = true;
    } catch {
      rawHostBlocked = true;
    }
  }
  return contentsApiText(repo, branch, path);
}

async function contentsApiText(repo: string, branch: string, path: string): Promise<string | null> {
  try {
    const res = await fetch(`${GH}/repos/${OWNER}/${repo}/contents/${encodeURI(path)}?ref=${encodeURIComponent(branch)}`, {
      headers: { ...ghHeaders(), Accept: "application/vnd.github.raw" },
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
    const rem = res.headers.get("x-ratelimit-remaining");
    if (rem !== null) rateRemaining = Number(rem);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

export interface SyncResult {
  ok: boolean;
  runId: number;
  found: number;
  added: number;
  updated: number;
  ingested: number;
  message: string;
}

const syncState = globalThis as typeof globalThis & { __labSync?: Promise<SyncResult> | null };

/**
 * Один синк за раз: повторные вызовы подхватывают идущий.
 * Состояние держим на globalThis — в dev бандлы instrumentation и роутов разные,
 * иначе планировщик и кнопка «sync» запускали бы две синхронизации одновременно.
 */
export function runSync(trigger: string, opts: { forceIngest?: boolean } = {}): Promise<SyncResult> {
  if (!syncState.__labSync) {
    syncState.__labSync = doSync(trigger, opts).finally(() => {
      syncState.__labSync = null;
    });
  }
  return syncState.__labSync;
}

export function isSyncing() {
  return !!syncState.__labSync;
}

async function doSync(trigger: string, opts: { forceIngest?: boolean } = {}): Promise<SyncResult> {
  await ensureSchema();
  const log: string[] = [];
  const say = (s: string) => log.push(`${new Date().toISOString().slice(11, 19)} ${s}`);
  const [run] = await db.insert(syncRuns).values({ trigger }).returning();
  const finish = async (status: string, patch: Partial<typeof syncRuns.$inferInsert>) => {
    await db
      .update(syncRuns)
      .set({ status, finishedAt: new Date(), log: log.join("\n"), rateRemaining, ...patch })
      .where(eq(syncRuns.id, run.id));
  };

  try {
    // 1. список репозиториев
    const all: GhRepo[] = [];
    for (let page = 1; page <= 4; page++) {
      const chunk = await ghJson<GhRepo[]>(`${GH}/users/${OWNER}/repos?per_page=100&sort=pushed&page=${page}`);
      if (!chunk) break;
      all.push(...chunk);
      if (chunk.length < 100) break;
    }
    if (!all.length) {
      // REST API без токена ограничен 60 запросами/час на IP — реестр не должен от этого ломаться
      const prevCount = (await db.select({ name: repos.name }).from(repos)).length;
      if (prevCount > 0) throw new Error("GitHub API недоступен или лимит исчерпан — данные остались прежними");
      all.push(...(snapshot.repos as GhRepo[]));
      say("GitHub API недоступен (лимит?) — реестр засеян встроенным снимком; свежие данные придут при следующей синхронизации");
    }
    say(`GitHub: ${all.length} репозиториев, лимит API: ${rateRemaining ?? "?"}`);
    if (rawHostBlocked) say("raw.githubusercontent.com недоступен — контент читается через Contents API");

    const existingRows = await db.select().from(repos);
    const existing = new Map(existingRows.map((r) => [r.name, r]));

    const events: { repo: string; type: string; detail: string | null; pushedAt: Date | null }[] = [];
    let added = 0;
    let updated = 0;
    const changed: string[] = [];

    // 2. upsert базовых полей
    let forks = 0;
    for (const g of all) {
      // Форки — зеркала тех же проектов: держим в реестре для полноты, но не считаем поставщиками.
      if (g.fork) forks++;
      const c = classify(g.name, g.description);
      const prev = existing.get(g.name);
      const pushed = g.pushed_at ? new Date(g.pushed_at) : null;
      const base = {
        description: g.description,
        language: g.language,
        htmlUrl: g.html_url,
        defaultBranch: g.default_branch,
        size: g.size,
        stars: g.stargazers_count,
        pushedAt: pushed,
        createdAt: g.created_at ? new Date(g.created_at) : null,
        kind: c.kind,
        family: c.family,
        iteration: c.iteration,
        capabilities: c.capabilities,
        ignored: c.kind === "offtopic" || g.archived || g.fork,
        syncedAt: new Date(),
      };
      if (!prev) {
        await db.insert(repos).values({ name: g.name, ...base });
        added++;
        if (!g.fork) {
          changed.push(g.name);
          events.push({ repo: g.name, type: "added", detail: g.description, pushedAt: pushed });
        }
      } else {
        await db.update(repos).set(base).where(eq(repos.name, g.name));
        if (pushed && (!prev.pushedAt || prev.pushedAt.getTime() !== pushed.getTime())) {
          updated++;
          if (!g.fork) {
            changed.push(g.name);
            events.push({ repo: g.name, type: "updated", detail: null, pushedAt: pushed });
          }
        }
      }
    }
    say(`новых: ${added}, обновлённых: ${updated}${forks ? `, зеркал (форков) ${forks}` : ""}`);

    const fresh = await db.select().from(repos);
    const byName = new Map(fresh.map((r) => [r.name, r]));

    // 3. обогащение: стек (package.json / Cargo.toml)
    const toEnrich = fresh.filter(
      (r) => !r.ignored && (!r.enrichedPushedAt || !r.pushedAt || r.enrichedPushedAt.getTime() !== r.pushedAt.getTime()),
    );
    await pool(toEnrich, 8, async (r) => {
      const [pkgTxt, cargoTxt] = await Promise.all([
        rawText(r.name, r.defaultBranch, "package.json"),
        rawText(r.name, r.defaultBranch, "Cargo.toml"),
      ]);
      let pkg: Record<string, unknown> | null = null;
      try {
        pkg = pkgTxt ? (JSON.parse(pkgTxt) as Record<string, unknown>) : null;
      } catch {
        pkg = null;
      }
      const stack = detectStack(r.language, r.description, pkg, cargoTxt !== null, cargoTxt);
      await db.update(repos).set({ stack, enrichedPushedAt: r.pushedAt }).where(eq(repos.name, r.name));
    });
    say(`стек определён: ${toEnrich.length}`);

    // 4. последние коммиты (по бюджету лимита API)
    const budget = Math.max(0, Math.min(process.env.GITHUB_TOKEN ? 60 : 8, (rateRemaining ?? 0) - 15));
    const priority = changed
      .map((n) => byName.get(n)!)
      .filter((r) => r && !r.ignored)
      .sort((a, b) => (b.pushedAt?.getTime() ?? 0) - (a.pushedAt?.getTime() ?? 0))
      .slice(0, budget);
    await pool(priority, 4, async (r) => {
      const commits = await ghJson<{ commit: { message: string; author: { date: string } } }[]>(
        `${GH}/repos/${OWNER}/${r.name}/commits?per_page=1`,
      );
      const c = commits?.[0];
      if (!c) return;
      const msg = c.commit.message.split("\n")[0].slice(0, 160);
      await db
        .update(repos)
        .set({ lastCommit: msg, lastCommitAt: new Date(c.commit.author.date) })
        .where(eq(repos.name, r.name));
      for (const e of events) if (e.repo === r.name && !e.detail) e.detail = msg;
    });
    say(`коммитов прочитано: ${priority.length}`);

    if (events.length) {
      await db.insert(repoEvents).values(events);
    }

    // 5. ингест каталогов: детали (part/1) и материалы (material/1)
    let ingested = 0;
    const ingestTargets = fresh.filter(
      (r) =>
        (r.kind === "parts" || r.kind === "materials") &&
        !r.ignored &&
        (opts.forceIngest ||
          !r.ingestedPushedAt ||
          !r.pushedAt ||
          r.ingestedPushedAt.getTime() !== r.pushedAt.getTime()),
    );
    const contentEvents: typeof events = [];
    for (const r of ingestTargets) {
      const d = r.kind === "parts" ? await ingestParts(r.name, r.defaultBranch, say) : await ingestMaterials(r.name, r.defaultBranch, say);
      if (d === null) continue;
      ingested += d.total;
      // Дифф по содержимому, а не только по pushed_at: что именно изменилось в каталоге.
      if (r.contentHash && r.contentHash !== d.hash && d.added + d.removed + d.changed > 0) {
        contentEvents.push({
          repo: r.name,
          type: "changed",
          detail: `контент: +${d.added} −${d.removed} ~${d.changed} · всего ${d.total}`,
          pushedAt: r.pushedAt,
        });
        say(`${r.name}: контент изменился (+${d.added} −${d.removed} ~${d.changed})`);
      }
      await db
        .update(repos)
        .set({
          itemCount: d.total,
          ingestedPushedAt: r.pushedAt,
          contentHash: d.hash,
          lastDiff: { added: d.added, removed: d.removed, changed: d.changed, total: d.total },
        })
        .where(eq(repos.name, r.name));
    }
    if (contentEvents.length) await db.insert(repoEvents).values(contentEvents);
    say(`ингест образцов: ${ingested}`);

    // 6. оценка «лучшего решения»
    await rescore();

    await finish("ok", { found: all.length, added, updated, ingested });
    return { ok: true, runId: run.id, found: all.length, added, updated, ingested, message: "ok" };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    say(`ошибка: ${message}`);
    await finish("error", {});
    return { ok: false, runId: run.id, found: 0, added: 0, updated: 0, ingested: 0, message };
  }
}

interface TreeResp {
  tree: { path: string; type: string }[];
}

const NON_PART = /(materials|categories|lists|tables|extend|index)\.json$/;

interface IngestDiff {
  total: number;
  added: number;
  removed: number;
  changed: number;
  /** sha1 отпечаток содержимого каталога этого репозитория. */
  hash: string;
}

async function ingestParts(repo: string, branch: string, say: (s: string) => void): Promise<IngestDiff | null> {
  const t = await ghJson<TreeResp>(`${GH}/repos/${OWNER}/${repo}/git/trees/${branch}?recursive=1`);
  let files: { path: string }[];
  if (t) {
    files = t.tree.filter((x) => x.type === "blob" && /(^|\/)catalog\/(parts\/)?[^/]+\.json$/.test(x.path) && !NON_PART.test(x.path));
  } else {
    const known = (snapshot.partFiles as Record<string, string[]>)[repo];
    if (!known) {
      say(`${repo}: дерево недоступно (лимит API), повтор в следующем цикле`);
      return null;
    }
    say(`${repo}: дерево недоступно — использую список файлов из снимка`);
    files = known.map((path) => ({ path }));
  }
  const items = await pool(files, 8, async (f) => {
    const txt = await rawText(repo, branch, f.path);
    if (!txt) return null;
    try {
      const j = JSON.parse(txt) as Record<string, unknown>;
      const id = String(j.id ?? f.path.split("/").pop()!.replace(".json", ""));
      const nm = j.name as unknown;
      const name =
        typeof nm === "string"
          ? nm
          : ((nm as { en?: string; ru?: string } | undefined)?.en ?? (nm as { ru?: string } | undefined)?.ru ?? id);
      return {
        key: `${repo}:part:${id}`,
        repo,
        kind: "part",
        itemId: id,
        name,
        category: typeof j.category === "string" ? j.category : null,
        meta: { designations: j.designations ?? [], partKind: j.kind ?? "part", description: j.description ?? null },
        data: j,
        updatedAt: new Date(),
      };
    } catch {
      return null;
    }
  });
  const parsed = items.filter((x): x is NonNullable<typeof x> => !!x);
  if (files.length && !parsed.length) {
    say(`${repo}: ни один файл деталей не прочитан — повтор в следующем цикле`);
    return null;
  }
  return await storeItems(repo, "part", parsed);
}

async function ingestMaterials(repo: string, branch: string, say: (s: string) => void): Promise<IngestDiff | null> {
  // индекс материалов читаем напрямую с raw.githubusercontent — без лимитов REST API
  const idxTxt = await rawText(repo, branch, "materials/index.json");
  let ids: string[] = [];
  if (idxTxt) {
    try {
      ids = (JSON.parse(idxTxt) as { id: string }[]).map((x) => x.id);
    } catch {
      ids = [];
    }
  }
  if (!ids.length) {
    const t = await ghJson<TreeResp>(`${GH}/repos/${OWNER}/${repo}/git/trees/${branch}?recursive=1`);
    if (!t) {
      say(`${repo}: нет каталога материалов`);
      // репозиторий с ролью materials, но без каталога: не считаем это ошибкой
      return isMaterialsRepo(repo) ? { total: 0, added: 0, removed: 0, changed: 0, hash: emptyHash() } : null;
    }
    ids = t.tree.filter((x) => x.type === "blob" && /^materials\/[^/]+\.json$/.test(x.path) && !/index\.json$/.test(x.path)).map((x) => x.path.replace(/^materials\//, "").replace(/\.json$/, ""));
  }
  const items = await pool(ids, 10, async (id0) => {
    const txt = await rawText(repo, branch, `materials/${id0}.json`);
    if (!txt) return null;
    try {
      const j = JSON.parse(txt) as Record<string, unknown>;
      if (!Array.isArray(j.nodes)) return null;
      const id = String(j.id ?? id0);
      return {
        key: `${repo}:material:${id}`,
        repo,
        kind: "material",
        itemId: id,
        name: String(j.name ?? id),
        category: typeof j.category === "string" ? j.category : null,
        meta: { schema: j.schema ?? null, nodes: (j.nodes as unknown[]).length },
        data: j,
        updatedAt: new Date(),
      };
    } catch {
      return null;
    }
  });
  const parsed = items.filter((x): x is NonNullable<typeof x> => !!x);
  if (ids.length && !parsed.length) {
    say(`${repo}: ни один материал не прочитан — повтор в следующем цикле`);
    return null;
  }
  return await storeItems(repo, "material", parsed);
}

function isMaterialsRepo(repo: string) {
  return repo !== "mat.lab.proto-1";
}

function emptyHash() {
  return createHash("sha1").update("").digest("hex");
}

/**
 * Детерминированная сериализация: jsonb в PostgreSQL меняет порядок ключей,
 * поэтому обычный JSON.stringify давал бы ложные диффы на каждом синке.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/**
 * Пишет образцы пакетами (а не по одному) и возвращает дифф относительно того,
 * что уже лежало в базе, плюс отпечаток содержимого для следующего сравнения.
 */
async function storeItems(repo: string, kind: string, items: (typeof catalogItems.$inferInsert)[]): Promise<IngestDiff> {
  const prevRows = await db
    .select({ key: catalogItems.key, data: catalogItems.data })
    .from(catalogItems)
    .where(and(eq(catalogItems.repo, repo), eq(catalogItems.kind, kind)));
  const prev = new Map(prevRows.map((r) => [r.key, stableStringify(r.data ?? null)]));
  const next = new Map(items.map((i) => [i.key, stableStringify(i.data ?? null)]));

  let added = 0;
  let changed = 0;
  for (const [key, value] of next) {
    if (!prev.has(key)) added++;
    else if (prev.get(key) !== value) changed++;
  }
  let removed = 0;
  for (const key of prev.keys()) if (!next.has(key)) removed++;

  const hash = createHash("sha1");
  for (const key of [...next.keys()].sort()) hash.update(`${key}:${next.get(key)}\n`);
  const fingerprint = hash.digest("hex");

  const CHUNK = 100;
  for (let i = 0; i < items.length; i += CHUNK) {
    await db
      .insert(catalogItems)
      .values(items.slice(i, i + CHUNK))
      .onConflictDoUpdate({
        target: catalogItems.key,
        set: {
          name: sql`excluded.name`,
          category: sql`excluded.category`,
          meta: sql`excluded.meta`,
          data: sql`excluded.data`,
          updatedAt: new Date(),
        },
      });
  }
  const keys = items.map((i) => i.key);
  if (keys.length) {
    await db.delete(catalogItems).where(and(eq(catalogItems.repo, repo), eq(catalogItems.kind, kind), notInArray(catalogItems.key, keys)));
  }
  return { total: items.length, added, removed, changed, hash: fingerprint };
}

/**
 * Оценка репозитория как поставщика. Складывается из:
 *  свежесть (до 30) + «поколение» внутри семейства proto-N (до 25) +
 *  объём (до 15) + покрытие каталога (до 20) + техническая совместимость (до 10).
 */
export async function rescore() {
  const rows = await db.select().from(repos);
  const maxIter = new Map<string, number>();
  for (const r of rows) {
    if (r.iteration !== null) maxIter.set(r.family, Math.max(maxIter.get(r.family) ?? 0, r.iteration));
  }
  const now = Date.now();
  const pending: { name: string; score: number; parts: Record<string, number> }[] = [];
  for (const r of rows) {
    const days = r.pushedAt ? (now - r.pushedAt.getTime()) / 86400000 : 400;
    const fresh = 30 * Math.exp(-Math.max(0, days) / 45);
    const mi = maxIter.get(r.family) ?? 0;
    const gen = r.iteration !== null && mi > 0 ? 25 * (r.iteration / mi) : r.iteration === null ? 8 : 0;
    const volume = Math.min(15, Math.log10(Math.max(10, r.size)) * 3.5);
    const coverage = Math.min(20, r.itemCount * 0.5);
    const tech = (r.stack.includes("ts") ? 4 : 0) + (r.stack.includes("three") ? 3 : 0) + (r.stack.includes("vite") ? 1 : 0) + (r.stack.includes("rust") ? 2 : 0);
    const parts = {
      fresh: round1(fresh),
      generation: round1(gen),
      volume: round1(volume),
      coverage: round1(coverage),
      tech: round1(Math.min(10, tech)),
    };
    const score = round1(Object.values(parts).reduce((a, b) => a + b, 0));
    pending.push({ name: r.name, score: r.ignored ? 0 : score, parts });
  }
  // записи обновляем пачками, а не по одной — при 200+ репозиториях это заметно быстрее
  for (let i = 0; i < pending.length; i += 50) {
    await Promise.all(
      pending.slice(i, i + 50).map((p) =>
        db.update(repos).set({ score: p.score, scoreParts: p.parts }).where(eq(repos.name, p.name)),
      ),
    );
  }
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

export async function repoNamesByIds(ids: string[]) {
  if (!ids.length) return [];
  return db.select().from(repos).where(inArray(repos.name, ids));
}
