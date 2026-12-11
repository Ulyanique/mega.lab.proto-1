/** Read request text with a hard byte limit so routes cannot buffer unbounded bodies. */
export async function readTextBody(
  req: Request,
  maxBytes = 1_000_000,
): Promise<{ ok: true; value: string } | { ok: false; status: 400 | 413 }> {
  const reader = req.body?.getReader();
  if (!reader) return { ok: false, status: 400 };

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, status: 400 };
  }
}

/** Parse JSON only after the body has passed the byte limit. */
export async function readJsonBody(
  req: Request,
  maxBytes = 1_000_000,
): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }> {
  const text = await readTextBody(req, maxBytes);
  if (!text.ok) return text;
  try {
    return { ok: true, value: JSON.parse(text.value) as unknown };
  } catch {
    return { ok: false, status: 400 };
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** CSRF guard for browser-triggered mutations; this is not user authentication. */
export function isSameOriginRequest(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const requestUrl = new URL(req.url);
    const candidates = new Set([requestUrl.origin]);
    const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))?.split(",")[0]?.trim();
    const protocol = (req.headers.get("x-forwarded-proto") ?? requestUrl.protocol.replace(":", "")).split(",")[0]?.trim();
    if (host && protocol) candidates.add(`${protocol}://${host}`);
    return candidates.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

/** Allow a configured bearer secret for external sync/cron clients. */
export function canTriggerSync(req: Request, secret = process.env.LAB_SYNC_SECRET): boolean {
  const authorization = req.headers.get("authorization");
  if (secret && authorization === `Bearer ${secret}`) return true;
  return isSameOriginRequest(req);
}
