import { db, ensureSchema } from "@/db";
import { providerPins } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

/** Закрепить провайдера для возможности; repo = null — вернуть автоматический выбор. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { capability?: string; repo?: string | null } | null;
  if (!body?.capability) return Response.json({ ok: false }, { status: 400 });
  await ensureSchema();
  if (!body.repo) {
    await db.delete(providerPins).where(eq(providerPins.capability, body.capability));
  } else {
    await db
      .insert(providerPins)
      .values({ capability: body.capability, repo: body.repo })
      .onConflictDoUpdate({ target: providerPins.capability, set: { repo: body.repo } });
  }
  return Response.json({ ok: true });
}
