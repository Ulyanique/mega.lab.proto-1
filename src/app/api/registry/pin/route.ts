import { db, ensureSchema } from "@/db";
import { providerPins, repos } from "@/db/schema";
import { eq } from "drizzle-orm";
import { CONTRACTS } from "@/lab/contracts";
import { isRecord, isSameOriginRequest, readJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Закрепить провайдера для возможности; repo = null — вернуть автоматический выбор. */
export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return Response.json({ ok: false, error: "same-origin request required" }, { status: 403 });
  }
  const parsed = await readJsonBody(req, 16_384);
  if (!parsed.ok) {
    return Response.json({ ok: false, error: parsed.status === 413 ? "request too large" : "invalid JSON" }, { status: parsed.status });
  }
  const body = parsed.value;
  const capabilities = new Set(CONTRACTS.map((contract) => contract.id));
  if (
    !isRecord(body) ||
    typeof body.capability !== "string" ||
    !capabilities.has(body.capability) ||
    !(body.repo === null || body.repo === undefined || (typeof body.repo === "string" && body.repo.length > 0 && body.repo.length <= 100))
  ) {
    return Response.json({ ok: false, error: "invalid provider pin" }, { status: 400 });
  }

  try {
    await ensureSchema();
    if (!body.repo) {
      await db.delete(providerPins).where(eq(providerPins.capability, body.capability));
    } else {
      const [repo] = await db.select().from(repos).where(eq(repos.name, body.repo));
      if (!repo || repo.ignored || !repo.capabilities.includes(body.capability)) {
        return Response.json({ ok: false, error: "repository does not provide this capability" }, { status: 400 });
      }
      await db
        .insert(providerPins)
        .values({ capability: body.capability, repo: body.repo })
        .onConflictDoUpdate({ target: providerPins.capability, set: { repo: body.repo } });
    }
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false, error: "registry storage unavailable" }, { status: 503 });
  }
}
