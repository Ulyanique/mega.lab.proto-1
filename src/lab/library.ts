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

export function onLibraryChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((l) => l());
}

export function getList(kind: "part" | "material" | "table"): CatalogEntry[] | undefined {
  if (!lists.has(kind) && !pending.has("list:" + kind)) {
    pending.add("list:" + kind);
    fetch(`/api/catalog?kind=${kind}`)
      .then((r) => r.json())
      .then((j: { items?: CatalogEntry[] }) => lists.set(kind, j.items ?? []))
      .catch(() => lists.set(kind, []))
      .finally(() => {
        pending.delete("list:" + kind);
        emit();
      });
  }
  return lists.get(kind);
}

export function refreshLists() {
  lists.clear();
  emit();
}

/** Тело образца; при отсутствии запускает загрузку и возвращает undefined. */
export function getBody<T = unknown>(kind: "part" | "material" | "table", id: string): T | null | undefined {
  const k = `${kind}:${id}`;
  if (kind === "table") {
    const tableList = getList("table");
    if (!tableList) return undefined;
    if (!tableList.some((item) => item.itemId === id)) return null;
  }
  if (bodies.has(k)) return bodies.get(k) as T | null;
  if (!pending.has(k)) {
    pending.add(k);
    fetch(`/api/catalog?kind=${kind}&id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { data?: unknown } | null) => bodies.set(k, j?.data ?? null))
      .catch(() => bodies.set(k, null))
      .finally(() => {
        pending.delete(k);
        emit();
      });
  }
  return undefined;
}
