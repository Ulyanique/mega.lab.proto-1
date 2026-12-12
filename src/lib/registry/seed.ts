/**
 * Офлайн-снимок каталога (`seed.json`): образцы, вручную собранные из репозиториев Ulyanique.
 *
 * Зачем: свежий клон без сети (или с исчерпанным лимитом GitHub API) должен открывать
 * библиотеку, граф и игру с настоящими деталями, материалами и таблицами стандартов, а не с пустым каталогом.
 * Снимок обновляется командой `npm run seed:catalog` (см. scripts/fetch-catalog.mjs).
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { catalogItems } from "@/db/schema";
import { storeItems } from "./ingest";
import seed from "./seed.json";

export interface SeedItem {
  repo: string;
  kind: "part" | "material" | "table";
  itemId: string;
  name: string;
  category: string | null;
  meta: Record<string, unknown>;
  data: unknown;
}

export interface SeedFile {
  takenAt: string;
  sources: { repo: string; kind: string; items: number; revision?: string }[];
  items: SeedItem[];
}

const file = seed as unknown as SeedFile;

export function seedInfo() {
  return { takenAt: file.takenAt, sources: file.sources ?? [], items: (file.items ?? []).length };
}

/** Заполняет каталог из снимка, только если в базе нет ни одного образца. Возвращает число записей. */
export async function seedCatalogIfEmpty(say: (s: string) => void = () => {}): Promise<number> {
  if (!file.items?.length) return 0;
  const [row] = await db.select({ total: sql<number>`count(*)::int` }).from(catalogItems);
  if ((row?.total ?? 0) > 0) return 0;

  const groups = new Map<string, SeedItem[]>();
  for (const item of file.items) {
    const groupKey = `${item.repo}:${item.kind}`;
    const list = groups.get(groupKey) ?? [];
    list.push(item);
    groups.set(groupKey, list);
  }

  let total = 0;
  for (const list of groups.values()) {
    const { repo, kind } = list[0];
    const rows = list.map((item) => ({
      key: `${repo}:${kind}:${item.itemId}`,
      repo,
      kind,
      itemId: item.itemId,
      name: item.name,
      category: item.category,
      meta: { ...item.meta, seeded: true },
      data: item.data,
      updatedAt: new Date(file.takenAt),
    }));
    await storeItems(repo, kind, rows);
    total += rows.length;
  }
  say(`снимок каталога от ${file.takenAt}: ${total} образцов из ${groups.size} источников`);
  return total;
}
