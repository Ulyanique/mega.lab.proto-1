const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** Parse one fetched catalog file, failing loudly so callers cannot write a partial snapshot. */
export function parseFetchedJson(text, repo, path) {
  if (typeof text !== "string" || text.length === 0) {
    throw new Error(`${repo}/${path}: file could not be read`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${repo}/${path}: file is not valid JSON`);
  }
}

export async function readFetchedJson(response, repo, path) {
  if (!response?.ok) throw new Error(`${repo}/${path}: file could not be read`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error(`${repo}/${path}: file could not be read`);
  const chunks = [];
  let size = 0;
  while (true) {
    let result;
    try {
      result = await reader.read();
    } catch {
      throw new Error(`${repo}/${path}: file could not be read`);
    }
    if (result.done) break;
    size += result.value.byteLength;
    if (size > MAX_FILE_BYTES) {
      await reader.cancel();
      throw new Error(`${repo}/${path}: file exceeds the ${MAX_FILE_BYTES}-byte limit`);
    }
    chunks.push(result.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${repo}/${path}: file is not valid UTF-8`);
  }
  return parseFetchedJson(text, repo, path);
}
