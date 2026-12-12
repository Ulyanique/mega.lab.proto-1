"use client";
/** Клиентский кэш библиотеки образцов и таблиц размеров из реестра. */

export interface CatalogEntry {
  key: string;
  repo: string;
  itemId: string;
  name: string;
  category: string | null;
  meta: Record<string, unknown>;
}

const lists = new Map<string, CatalogEntry[]>();
const bodies = new Map<string, unknown>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
let cacheEpoch = 0;

export function onLibraryChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((l) => l());
}

export function getList(kind: "part" | "material" | "table", repo?: string): CatalogEntry[] | undefined {
  const cacheKey = `${kind}:${repo ?? "*"}`;
  const requestKey = `${cacheEpoch}:list:${cacheKey}`;
  if (!lists.has(cacheKey) && !pending.has(requestKey)) {
    const epoch = cacheEpoch;
    pending.add(requestKey);
    const repoQuery = repo ? `&repo=${encodeURIComponent(repo)}` : "";
    fetch(`/api/catalog?kind=${kind}${repoQuery}`)
      .then((r) => r.json())
      .then((j: { items?: CatalogEntry[] }) => {
        if (epoch === cacheEpoch) lists.set(cacheKey, j.items ?? []);
      })
      .catch(() => {
        if (epoch === cacheEpoch) lists.set(cacheKey, []);
      })
      .finally(() => {
        pending.delete(requestKey);
        if (epoch === cacheEpoch) emit();
      });
  }
  return lists.get(cacheKey);
}

export function refreshLists() {
  cacheEpoch++;
  lists.clear();
  bodies.clear();
  emit();
}

/** Тело образца; при отсутствии запускает загрузку и возвращает undefined. */
export function getBody<T = unknown>(kind: "part" | "material" | "table", id: string, repo?: string): T | null | undefined {
  const k = `${kind}:${repo ?? "*"}:${id}`;
  if (kind === "table") {
    const tableList = getList("table", repo);
    if (!tableList) return undefined;
    if (!tableList.some((item) => item.itemId === id)) return null;
  }
  if (bodies.has(k)) return bodies.get(k) as T | null;
  const requestKey = `${cacheEpoch}:${k}`;
  if (!pending.has(requestKey)) {
    const epoch = cacheEpoch;
    pending.add(requestKey);
    const repoQuery = repo ? `&repo=${encodeURIComponent(repo)}` : "";
    fetch(`/api/catalog?kind=${kind}&id=${encodeURIComponent(id)}${repoQuery}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { data?: unknown } | null) => {
        if (epoch === cacheEpoch) bodies.set(k, j?.data ?? null);
      })
      .catch(() => {
        if (epoch === cacheEpoch) bodies.set(k, null);
      })
      .finally(() => {
        pending.delete(requestKey);
        if (epoch === cacheEpoch) emit();
      });
  }
  return undefined;
}
