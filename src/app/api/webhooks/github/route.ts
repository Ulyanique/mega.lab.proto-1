import { createHmac, timingSafeEqual } from "node:crypto";
import { runSync } from "@/lib/registry/sync";
import { readTextBody } from "@/lib/http";

export const dynamic = "force-dynamic";
const MAX_WEBHOOK_BYTES = 1_000_000;

/** GitHub push webhook: reject unsigned production requests and ignore unrelated events. */
export async function POST(req: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (process.env.NODE_ENV === "production" && !secret) {
    return Response.json({ ok: false, error: "webhook secret is not configured" }, { status: 503 });
  }

  const body = await readTextBody(req, MAX_WEBHOOK_BYTES);
  if (!body.ok) {
    return Response.json({ ok: false, error: body.status === 413 ? "payload too large" : "invalid payload" }, { status: body.status });
  }
  if (secret) {
    const signature = req.headers.get("x-hub-signature-256") ?? "";
    const expected = `sha256=${createHmac("sha256", secret).update(body.value).digest("hex")}`;
    const actualBytes = Buffer.from(signature);
    const expectedBytes = Buffer.from(expected);
    if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
      return Response.json({ ok: false }, { status: 401 });
    }
  }

  try {
    JSON.parse(body.value);
  } catch {
    return Response.json({ ok: false, error: "invalid JSON payload" }, { status: 400 });
  }
  if (req.headers.get("x-github-event") !== "push") {
    return Response.json({ ok: true, queued: false, ignored: true });
  }

  runSync("webhook").catch(() => undefined);
  return Response.json({ ok: true, queued: true }, { status: 202 });
}
