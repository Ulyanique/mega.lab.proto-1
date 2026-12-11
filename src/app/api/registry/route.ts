import { db, dbMode, ensureSchema } from "@/db";
import { providerPins, repoEvents, repos, syncRuns } from "@/db/schema";
import { desc } from "drizzle-orm";
import { isSyncing } from "@/lib/registry/sync";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureSchema();
    const [rows, events, runs, pins] = await Promise.all([
      db.select().from(repos).orderBy(desc(repos.score)),
      db.select().from(repoEvents).orderBy(desc(repoEvents.at)).limit(80),
      db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(6),
      db.select().from(providerPins),
    ]);
    const pinMap = new Map(pins.map((p) => [p.capability, p.repo]));
    const caps = new Map<string, typeof rows>();
    for (const r of rows) {
      if (r.ignored) continue;
      for (const c of r.capabilities) {
        if (!caps.has(c)) caps.set(c, []);
        caps.get(c)!.push(r);
      }
    }
    const providers = [...caps.entries()]
      .map(([capability, list]) => {
        const pinned = pinMap.get(capability) ?? null;
        const sorted = [...list].sort((a, b) => b.score - a.score);
        const selected = pinned && sorted.some((s) => s.name === pinned) ? pinned : sorted[0]?.name ?? null;
        return {
          capability,
          pinned,
          selected,
          candidates: sorted.slice(0, 6).map((s) => ({ name: s.name, score: s.score, kind: s.kind })),
        };
      })
      .sort((a, b) => a.capability.localeCompare(b.capability));
    return Response.json({ repos: rows, events, runs, providers, syncing: isSyncing(), mode: dbMode, now: Date.now() });
  } catch {
    return Response.json(
      { repos: [], events: [], runs: [], providers: [], syncing: false, mode: dbMode, error: "registry storage unavailable" },
      { status: 503 },
    );
  }
}
