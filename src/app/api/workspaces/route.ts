import { db, ensureSchema } from "@/db";
import { workspaces } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { isRecord, isSameOriginRequest, readJsonBody } from "@/lib/http";
import { validLayout } from "@/lab/layout";

export const dynamic = "force-dynamic";
const MAX_NAME_LENGTH = 48;
const MAX_BODY_BYTES = 1_000_000;

function validGraph(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.schema === "lab.graph/1" &&
    Array.isArray(value.nodes) &&
    Array.isArray(value.edges)
  );
}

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
  } catch {
    return Response.json({ error: "workspace storage unavailable" }, { status: 503 });
  }
}

export async function PUT(req: Request) {
  if (!isSameOriginRequest(req)) {
    return Response.json({ ok: false, error: "same-origin request required" }, { status: 403 });
  }
  const parsed = await readJsonBody(req, MAX_BODY_BYTES);
  if (!parsed.ok) {
    return Response.json(
      { ok: false, error: parsed.status === 413 ? "request too large" : "invalid JSON" },
      { status: parsed.status },
    );
  }
  const body = parsed.value;
  if (
    !isRecord(body) ||
    typeof body.name !== "string" ||
    !body.name.trim() ||
    body.name.trim().length > MAX_NAME_LENGTH ||
    !validLayout(body.layout) ||
    (body.graph !== undefined && body.graph !== null && !validGraph(body.graph))
  ) {
    return Response.json({ ok: false, error: "invalid workspace" }, { status: 400 });
  }

  const name = body.name.trim();
  try {
    await ensureSchema();
    await db
      .insert(workspaces)
      .values({ name, layout: body.layout, graph: body.graph ?? null })
      .onConflictDoUpdate({
        target: workspaces.name,
        set: { layout: body.layout, graph: body.graph ?? null, updatedAt: new Date() },
      });
    return Response.json({ ok: true, name });
  } catch {
    return Response.json({ ok: false, error: "workspace storage unavailable" }, { status: 503 });
  }
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return Response.json({ ok: false, error: "same-origin request required" }, { status: 403 });
  }
  const name = new URL(req.url).searchParams.get("name");
  if (!name || name.length > MAX_NAME_LENGTH) return Response.json({ ok: false, error: "invalid name" }, { status: 400 });
  try {
    await ensureSchema();
    await db.delete(workspaces).where(eq(workspaces.name, name));
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false, error: "workspace storage unavailable" }, { status: 503 });
  }
}
