import { db, ensureSchema } from "@/db";
import { workspaces } from "@/db/schema";
import { desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  try {
    await ensureSchema();
    if (name) {
      const [row] = await db.select().from(workspaces).where(eq(workspaces.name, name));
      if (!row) return Response.json({ error: "not found" }, { status: 404 });
      return Response.json(row);
    }
    const rows = await db
      .select({ name: workspaces.name, updatedAt: workspaces.updatedAt })
      .from(workspaces)
      .orderBy(desc(workspaces.updatedAt));
    return Response.json({ items: rows });
  } catch (e) {
    return Response.json({ items: [], error: String(e) });
  }
}

export async function PUT(req: Request) {
  const body = (await req.json().catch(() => null)) as { name?: string; layout?: unknown; graph?: unknown } | null;
  if (!body?.name || !body.layout) return Response.json({ ok: false }, { status: 400 });
  await ensureSchema();
  const name = body.name.trim().slice(0, 48);
  await db
    .insert(workspaces)
    .values({ name, layout: body.layout, graph: body.graph ?? null })
    .onConflictDoUpdate({
      target: workspaces.name,
      set: { layout: body.layout, graph: body.graph ?? null, updatedAt: new Date() },
    });
  return Response.json({ ok: true, name });
}

export async function DELETE(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  if (!name) return Response.json({ ok: false }, { status: 400 });
  await ensureSchema();
  await db.delete(workspaces).where(eq(workspaces.name, name));
  return Response.json({ ok: true });
}
