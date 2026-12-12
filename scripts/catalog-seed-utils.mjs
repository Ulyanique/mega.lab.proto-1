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
