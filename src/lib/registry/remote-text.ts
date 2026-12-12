export const MAX_REMOTE_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_REMOTE_JSON_BYTES = 8 * 1024 * 1024;

/** Read untrusted remote text with a hard byte limit; failures remain incomplete reads. */
export async function readRemoteText(response: Response, maxBytes = MAX_REMOTE_TEXT_BYTES): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
