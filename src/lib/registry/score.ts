import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { catalogItems, repos } from "@/db/schema";
import { benchmarkCatalog, MAX_BENCHMARK_SAMPLES, type CatalogBenchmark } from "./benchmark";
import { calculateScore } from "./score-model";

export { calculateScore } from "./score-model";

export async function rescore() {
  const rows = await db.select().from(repos);
  const maxIter = new Map<string, number>();
  for (const row of rows) {
    if (row.iteration !== null) maxIter.set(row.family, Math.max(maxIter.get(row.family) ?? 0, row.iteration));
  }

  const now = Date.now();
  const pending: { name: string; score: number; parts: Record<string, number> }[] = [];
  for (const row of rows) {
    let benchmark: CatalogBenchmark | null = null;
    if (row.kind === "parts" || row.kind === "materials") {
      const kind = row.kind === "parts" ? "part" : "material";
      const sample = await db
        .select({ itemId: catalogItems.itemId, kind: catalogItems.kind, data: catalogItems.data })
        .from(catalogItems)
        .where(and(eq(catalogItems.repo, row.name), eq(catalogItems.kind, kind)))
        .orderBy(catalogItems.itemId)
        .limit(MAX_BENCHMARK_SAMPLES);
      benchmark = benchmarkCatalog(row.kind, sample);
    }
    const result = calculateScore(row, maxIter.get(row.family) ?? 0, now, benchmark);
    pending.push({ name: row.name, score: result.score, parts: result.parts });
  }

  // Записи обновляем пачками, а не по одной — при 200+ репозиториях это заметно быстрее.
  for (let i = 0; i < pending.length; i += 50) {
    await Promise.all(
      pending.slice(i, i + 50).map((item) =>
        db.update(repos).set({ score: item.score, scoreParts: item.parts }).where(eq(repos.name, item.name)),
      ),
    );
  }
}
