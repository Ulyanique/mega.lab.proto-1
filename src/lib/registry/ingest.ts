/**
 * Ингест каталогов: чтение part/1 и material/1 из репозиториев и запись в базу.
 * Возвращает дифф содержимого — по нему реестр понимает, что именно изменилось.
 */
import { createHash } from "node:crypto";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { catalogItems } from "@/db/schema";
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

export async function ingestMaterials(repo: string, branch: string, say: (s: string) => void): Promise<IngestDiff | null> {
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
  }
  return { total: items.length, added, removed, changed, hash: fingerprint };
}
