/**
 * Ингест каталогов: чтение part/1, material/1 и таблиц стандартов из репозиториев.
 * Возвращает дифф содержимого — по нему реестр понимает, что именно изменилось.
 */
import { createHash } from "node:crypto";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { catalogItems } from "@/db/schema";
import { completeSnapshot, parseMaterialIndex, parseMaterialRecord, parsePartRecord, parseTableRecord } from "./catalog-validation";
import { GH, ghJson, OWNER, pool, rawText, type TreeResp } from "./github";
import snapshot from "./snapshot.json";

const NON_PART = /(materials|categories|lists|tables|extend|index)\.json$/;

export interface IngestDiff {
  total: number;
  added: number;
  removed: number;
  changed: number;
  /** sha1 отпечаток содержимого каталога этого репозитория. */
  hash: string;
}

export async function ingestParts(repo: string, branch: string, say: (s: string) => void): Promise<IngestDiff | null> {
  const tree = await ghJson<TreeResp>(`${GH}/repos/${OWNER}/${repo}/git/trees/${branch}?recursive=1`);
  let partFiles: { path: string }[];
  let tableFiles: { path: string }[];
  if (tree) {
    partFiles = tree.tree.filter((x) => x.type === "blob" && /(^|\/)catalog\/(parts\/)?[^/]+\.json$/.test(x.path) && !NON_PART.test(x.path));
    tableFiles = tree.tree.filter((x) => x.type === "blob" && /(^|\/)catalog\/tables\/[^/]+\.json$/.test(x.path));
  } else {
    const knownParts = (snapshot.partFiles as Record<string, string[]>)[repo];
    const knownTables = (snapshot.tableFiles as Record<string, string[]> | undefined)?.[repo];
    if (!knownParts || !knownTables) {
      say(`${repo}: дерево недоступно, нет полного снимка списка деталей и таблиц — повтор в следующем цикле`);
      return null;
    }
    say(`${repo}: дерево недоступно — использую списки деталей и таблиц из снимка`);
    partFiles = knownParts.map((path) => ({ path }));
    tableFiles = knownTables.map((path) => ({ path }));
  }

  const [partCandidates, tableCandidates] = await Promise.all([
    pool(partFiles, 8, async (file) => {
      const text = await rawText(repo, branch, file.path);
      if (!text) return null;
      try {
        const fallbackId = file.path.split("/").pop()!.replace(/\.json$/i, "");
        const record = parsePartRecord(JSON.parse(text) as unknown, fallbackId);
        if (!record) return null;
        return { key: `${repo}:part:${record.itemId}`, repo, kind: "part", ...record, updatedAt: new Date() };
      } catch {
        return null;
      }
    }),
    pool(tableFiles, 6, async (file) => {
      const text = await rawText(repo, branch, file.path);
      if (!text) return null;
      try {
        const fallbackId = file.path.split("/").pop()!.replace(/\.json$/i, "");
        const record = parseTableRecord(JSON.parse(text) as unknown, fallbackId);
        if (!record) return null;
        return { key: `${repo}:table:${record.itemId}`, repo, kind: "table", ...record, updatedAt: new Date() };
      } catch {
        return null;
      }
    }),
  ]);
  const parts = completeSnapshot(partCandidates);
  const tables = completeSnapshot(tableCandidates);
  if (!parts || !tables) {
    const validParts = partCandidates.filter((item) => item !== null).length;
    const validTables = tableCandidates.filter((item) => item !== null).length;
    say(`${repo}: каталог деталей/таблиц прочитан частично (${validParts}/${partFiles.length} деталей, ${validTables}/${tableFiles.length} таблиц); данные не заменены, повтор в следующем цикле`);
    return null;
  }

  const partDiff = await storeItems(repo, "part", parts);
  const tableDiff = await storeItems(repo, "table", tables);
  return {
    total: partDiff.total + tableDiff.total,
    added: partDiff.added + tableDiff.added,
    removed: partDiff.removed + tableDiff.removed,
    changed: partDiff.changed + tableDiff.changed,
    hash: createHash("sha1").update(partDiff.hash).update(tableDiff.hash).digest("hex"),
  };
}

export async function ingestMaterials(repo: string, branch: string, say: (s: string) => void): Promise<IngestDiff | null> {
  // индекс материалов читаем напрямую с raw.githubusercontent — без лимитов REST API
  const idxTxt = await rawText(repo, branch, "materials/index.json");
  let ids: string[] = [];
  let invalidIndex = false;
  if (idxTxt) {
    try {
      const parsed = parseMaterialIndex(JSON.parse(idxTxt) as unknown);
      if (parsed) ids = parsed;
      else invalidIndex = true;
    } catch {
      invalidIndex = true;
    }
  }
  if (invalidIndex) say(`${repo}: materials/index.json не прошёл проверку; использую дерево репозитория`);
  if (!ids.length) {
    const t = await ghJson<TreeResp>(`${GH}/repos/${OWNER}/${repo}/git/trees/${branch}?recursive=1`);
    if (!t) {
      say(`${repo}: список материалов недоступен — повтор в следующем цикле`);
      if (invalidIndex) return null;
      // Репозиторий без каталога материалов не меняет имеющиеся данные.
      return isMaterialsRepo(repo) ? { total: 0, added: 0, removed: 0, changed: 0, hash: emptyHash() } : null;
    }
    ids = t.tree.filter((x) => x.type === "blob" && /^materials\/[^/]+\.json$/.test(x.path) && !/index\.json$/.test(x.path)).map((x) => x.path.replace(/^materials\//, "").replace(/\.json$/, ""));
  }
  const items = await pool(ids, 10, async (id0) => {
    const txt = await rawText(repo, branch, `materials/${id0}.json`);
    if (!txt) return null;
    try {
      const record = parseMaterialRecord(JSON.parse(txt) as unknown, id0);
      if (!record) return null;
      return {
        key: `${repo}:material:${record.itemId}`,
        repo,
        kind: "material",
        ...record,
        updatedAt: new Date(),
      };
    } catch {
      return null;
    }
  });
  const parsed = completeSnapshot(items);
  if (!parsed) {
    const validCount = items.filter((item) => item !== null).length;
    say(`${repo}: каталог материалов прочитан частично (${validCount}/${ids.length}); данные не заменены, повтор в следующем цикле`);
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
export async function storeItems(repo: string, kind: string, items: (typeof catalogItems.$inferInsert)[]): Promise<IngestDiff> {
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
  } else {
    await db.delete(catalogItems).where(and(eq(catalogItems.repo, repo), eq(catalogItems.kind, kind)));
  }
  return { total: items.length, added, removed, changed, hash: fingerprint };
}
