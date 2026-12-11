import { createHmac, timingSafeEqual } from "node:crypto";
import { runSync } from "@/lib/registry/sync";

export const dynamic = "force-dynamic";

/**
 * Вебхук GitHub (push) — мгновенная синхронизация вместо ожидания таймера.
 * Если задан GITHUB_WEBHOOK_SECRET, подпись X-Hub-Signature-256 проверяется.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (secret) {
    const sig = req.headers.get("x-hub-signature-256") ?? "";
    const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return Response.json({ ok: false }, { status: 401 });
  }
  runSync("webhook").catch(() => undefined);
  return Response.json({ ok: true, queued: true });
}
