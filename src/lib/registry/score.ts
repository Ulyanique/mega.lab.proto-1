/**
 * Оценка репозитория как поставщика (свежесть · поколение proto-N · объём · покрытие · стек).
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { repos } from "@/db/schema";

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
