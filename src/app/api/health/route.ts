import { db, dbMode, ensureSchema } from "@/db";
import { catalogItems, providerPins, repos, syncRuns } from "@/db/schema";
import { desc, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Состояние лаборатории: режим хранилища, доступность базы и объём данных.
 * 200 — всё в порядке, 503 — база недоступна (подходит для healthcheck в docker/k8s).
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    await ensureSchema();
    await db.execute(sql`select 1`);
    const [[reposAgg], [catalogAgg], [lastRun], pins] = await Promise.all([
      db
        .select({
          total: sql<number>`count(*)::int`,
          active: sql<number>`count(*) filter (where ignored = false)::int`,
        })
        .from(repos),
      db.select({ total: sql<number>`count(*)::int` }).from(catalogItems),
      db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(1),
      db.select({ capability: providerPins.capability }).from(providerPins),
    ]);
    return Response.json({
      ok: true,
      mode: dbMode,
      latencyMs: Date.now() - startedAt,
      repos: reposAgg ?? { total: 0, active: 0 },
      catalog: catalogAgg ?? { total: 0 },
      pins: pins.length,
      lastSync: lastRun
        ? { status: lastRun.status, at: lastRun.finishedAt ?? lastRun.startedAt, trigger: lastRun.trigger, added: lastRun.added, updated: lastRun.updated }
        : null,
      schedulerMinutes: Number(process.env.LAB_SYNC_INTERVAL_MIN ?? 30),
    });
  } catch (e) {
    return Response.json(
      { ok: false, mode: dbMode, latencyMs: Date.now() - startedAt, error: e instanceof Error ? e.message : String(e) },
      { status: 503 },
    );
  }
}
