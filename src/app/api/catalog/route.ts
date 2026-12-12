import { db, ensureSchema } from "@/db";
import { catalogItems, repos } from "@/db/schema";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * GET /api/catalog?kind=part|material|table[&repo=...] — список (без тел)
 * GET /api/catalog?kind=material|table&id=...[&repo=...] — тело образца (от лучшего поставщика/источника)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") ?? "part";
  const id = url.searchParams.get("id");
  const repo = url.searchParams.get("repo");
  if (kind !== "part" && kind !== "material" && kind !== "table") {
    return Response.json({ error: "kind must be part, material, or table" }, { status: 400 });
  }
  try {
    await ensureSchema();
    const repoRows = await db.select({ name: repos.name, score: repos.score }).from(repos);
    const score = new Map(repoRows.map((r) => [r.name, r.score]));
    if (id) {
      const rows = await db
        .select()
        .from(catalogItems)
        .where(repo
          ? and(eq(catalogItems.kind, kind), eq(catalogItems.itemId, id), eq(catalogItems.repo, repo))
          : and(eq(catalogItems.kind, kind), eq(catalogItems.itemId, id)));
      rows.sort((a, b) => (score.get(b.repo) ?? 0) - (score.get(a.repo) ?? 0));
      if (!rows[0]) return Response.json({ error: "not found" }, { status: 404 });
      return Response.json(rows[0]);
    }
    const rows = await db
      .select({
        key: catalogItems.key,
        repo: catalogItems.repo,
        itemId: catalogItems.itemId,
        name: catalogItems.name,
        category: catalogItems.category,
        meta: catalogItems.meta,
      })
      .from(catalogItems)
      .where(repo ? and(eq(catalogItems.kind, kind), eq(catalogItems.repo, repo)) : eq(catalogItems.kind, kind));
    // один itemId — один образец, от лучшего поставщика
    const best = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const cur = best.get(r.itemId);
      if (!cur || (score.get(r.repo) ?? 0) > (score.get(cur.repo) ?? 0)) best.set(r.itemId, r);
    }
    return Response.json({ items: [...best.values()].sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.name.localeCompare(b.name)) });
  } catch {
    return Response.json({ error: "catalog storage unavailable" }, { status: 503 });
  }
}
