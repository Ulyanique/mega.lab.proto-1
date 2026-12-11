import { db, ensureSchema } from "@/db";
import { syncRuns } from "@/db/schema";
import { desc } from "drizzle-orm";
import { isSyncing, runSync } from "@/lib/registry/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET  /api/registry/sync — идёт ли синхронизация и чем закончилась последняя.
 * POST /api/registry/sync — запустить синхронизацию.
 *      По умолчанию запрос ждёт завершения и возвращает результат.
 *      С `?wait=0` — только ставит в очередь (UI опрашивает GET), не держит соединение.
 */
export async function GET() {
  await ensureSchema();
  const [last] = await db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(1);
  return Response.json({
    syncing: isSyncing(),
    last: last
      ? {
          id: last.id,
          status: last.status,
          trigger: last.trigger,
          startedAt: last.startedAt,
          finishedAt: last.finishedAt,
          found: last.found,
          added: last.added,
          updated: last.updated,
          ingested: last.ingested,
          rateRemaining: last.rateRemaining,
          log: last.log,
        }
      : null,
  });
}

export async function POST(req: Request) {
  await ensureSchema();
  const params = new URL(req.url).searchParams;
  const wait = params.get("wait") !== "0";
  // force=1 — перечитать каталоги, даже если pushed_at не менялся
  const opts = { forceIngest: params.get("force") === "1" };
  if (!wait) {
    runSync("manual", opts).catch(() => undefined);
    return Response.json({ ok: true, started: true, syncing: true }, { status: 202 });
  }
  const result = await runSync("manual", opts);
  return Response.json(result, { status: result.ok ? 200 : 502 });
}
