import { and, eq, inArray } from "drizzle-orm";
import { db, ensureSchema } from "@/db";
import { catalogItems, repoEvents, repos, syncRuns } from "@/db/schema";
import { CLASSIFICATION_VERSION, classify, classifyWithEvidence, detectStack } from "./classify";
import { ingestMaterials, ingestParts } from "./ingest";
import { GH, ghJson, OWNER, pool, rateSnapshot, rawText, type GhRepo, type TreeResp } from "./github";
import {
  extractStaticImports,
  MAX_SOURCE_FILE_BYTES,
  MAX_SOURCE_FILES_TO_READ_PER_REPO,
  selectSourcePaths,
} from "./source-analysis";
import { rescore } from "./score";
import { seedCatalogIfEmpty } from "./seed";
import snapshot from "./snapshot.json";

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
const MAX_CLASSIFICATION_REPOS_PER_SYNC = 12;
const MAX_SOURCE_SCAN_REPOS_PER_SYNC = 4;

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
      .set({ status, finishedAt: new Date(), log: log.join("\n"), rateRemaining: rateSnapshot().remaining, ...patch })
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
      // REST API без токена ограничен 60 запросами/час на IP — реестр не должен от этого ломаться.
      const prevCount = (await db.select({ name: repos.name }).from(repos)).length;
      if (prevCount > 0) {
        say("GitHub API недоступен — работаем с уже сохранённым реестром, обновления придут при следующей синхронизации");
      } else {
        all.push(...(snapshot.repos as GhRepo[]));
        say("GitHub API недоступен (лимит?) — реестр засеян встроенным снимком; свежие данные придут при следующей синхронизации");
      }
    }
    say(`GitHub: ${all.length} репозиториев, лимит API: ${rateSnapshot().remaining ?? "?"}`);
    if (rateSnapshot().rawBlocked) say("raw.githubusercontent.com недоступен — контент читается через Contents API");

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
    const pendingClassification = fresh
      .filter((r) => !r.ignored && r.classificationVersion < CLASSIFICATION_VERSION)
      .sort((a, b) => a.name.localeCompare(b.name));
    const pendingByName = pendingClassification.filter((r) => classify(r.name, r.description).kind !== "other");
    const pendingUnknown = pendingClassification.filter((r) => classify(r.name, r.description).kind === "other");
    const classificationNames = new Set([
      ...pendingByName.slice(0, MAX_CLASSIFICATION_REPOS_PER_SYNC).map((r) => r.name),
      ...pendingUnknown.slice(0, MAX_SOURCE_SCAN_REPOS_PER_SYNC).map((r) => r.name),
    ]);
    const sourceScanNames = new Set(pendingUnknown.slice(0, MAX_SOURCE_SCAN_REPOS_PER_SYNC).map((r) => r.name));
    const toEnrich = fresh.filter(
      (r) =>
        !r.ignored &&
        (classificationNames.has(r.name) ||
          !r.enrichedPushedAt ||
          !r.pushedAt ||
          r.enrichedPushedAt.getTime() !== r.pushedAt.getTime()),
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
      let assessment = classifyWithEvidence(r.name, r.description, pkg);
      let classified = assessment.classification;
      let classificationEvidence = assessment.evidence;
      let classificationVersion = r.classificationVersion;
      if (classificationNames.has(r.name) && !sourceScanNames.has(r.name)) {
        classificationVersion = CLASSIFICATION_VERSION;
      }
      if (sourceScanNames.has(r.name)) {
        if (classified.kind !== "other") {
          classificationVersion = CLASSIFICATION_VERSION;
        } else {
          const tree = await ghJson<TreeResp>(
            `${GH}/repos/${OWNER}/${r.name}/git/trees/${encodeURIComponent(r.defaultBranch)}?recursive=1`,
          );
          if (tree && !tree.truncated && Array.isArray(tree.tree)) {
            const sourcePaths = selectSourcePaths(tree.tree);
            const pathAssessment = classifyWithEvidence(r.name, r.description, pkg, sourcePaths.join("\n"));
            if (pathAssessment.classification.kind !== "other" || sourcePaths.length === 0) {
              assessment = pathAssessment;
              classified = assessment.classification;
              classificationEvidence = assessment.evidence;
              classificationVersion = CLASSIFICATION_VERSION;
            } else {
              const readLimit = rateSnapshot().rawBlocked ? 2 : MAX_SOURCE_FILES_TO_READ_PER_REPO;
              const pathsToRead = sourcePaths.slice(0, readLimit);
              const sourceTexts = await pool(pathsToRead, 2, (path) => rawText(r.name, r.defaultBranch, path, MAX_SOURCE_FILE_BYTES));
              if (sourceTexts.every((text): text is string => text !== null)) {
                const evidence = [...sourcePaths, ...sourceTexts.flatMap(extractStaticImports)].join("\n");
                assessment = classifyWithEvidence(r.name, r.description, pkg, evidence);
                classified = assessment.classification;
                classificationEvidence = assessment.evidence;
                classificationVersion = CLASSIFICATION_VERSION;
              }
            }
          }
        }
      }
      // Keep a previous source-derived result when a normal commit refresh lacks new manifest evidence.
      if (classified.kind === "other" && r.kind !== "other") {
        classified = { kind: r.kind as typeof classified.kind, capabilities: r.capabilities, family: r.family, iteration: r.iteration };
        classificationEvidence = r.classificationEvidence;
      }
      await db
        .update(repos)
        .set({
          kind: classified.kind,
          capabilities: classified.capabilities,
          family: classified.family,
          iteration: classified.iteration,
          classificationEvidence,
          stack,
          enrichedPushedAt: r.pushedAt,
          classificationVersion,
        })
        .where(eq(repos.name, r.name));
    });
    say(`метаданные обработаны: ${toEnrich.length}, классификаций: ${classificationNames.size}, сканов содержимого: ${sourceScanNames.size}`);

    // 4. последние коммиты (по бюджету лимита API)
    const budget = Math.max(0, Math.min(process.env.GITHUB_TOKEN ? 60 : 8, (rateSnapshot().remaining ?? 0) - 15));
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
    // На чистой базе (первый запуск без сети) сначала поднимаем офлайн-снимок каталога.
    const seeded = await seedCatalogIfEmpty(say);
    if (seeded) say(`загружен офлайн-снимок каталога: ${seeded} образцов`);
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

export async function repoNamesByIds(ids: string[]) {
  if (!ids.length) return [];
  return db.select().from(repos).where(inArray(repos.name, ids));
}
