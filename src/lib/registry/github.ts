/**
 * Доступ к GitHub: REST API, raw-файлы и запасной путь через Contents API.
 * Модуль ничего не знает про БД и про то, как используется контент.
 */
import { MAX_REMOTE_JSON_BYTES, MAX_REMOTE_TEXT_BYTES, readRemoteText } from "./remote-text";

export const OWNER = process.env.LAB_GITHUB_OWNER || "Ulyanique";
export const GH = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";

export interface GhRepo {
  name: string;
  description: string | null;
  language: string | null;
  html_url: string;
  default_branch: string;
  size: number;
  stargazers_count: number;
  pushed_at: string | null;
  created_at: string | null;
  archived: boolean;
  fork: boolean;
}

function ghHeaders(): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "mega-lab-sync" };
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

let rateRemaining: number | null = null;


/** LAB_GITHUB_OFFLINE=1 — полностью отключить сеть (демо, CI, тесты на снимке). */
export const offline = process.env.LAB_GITHUB_OFFLINE === "1";

export async function ghJson<T>(url: string): Promise<T | null> {
  if (offline) return null;
  try {
    const res = await fetch(url, { headers: ghHeaders(), signal: AbortSignal.timeout(20000), cache: "no-store" });
    const rem = res.headers.get("x-ratelimit-remaining");
    if (rem !== null) rateRemaining = Number(rem);
    if (!res.ok) return null;
    const text = await readRemoteText(res, MAX_REMOTE_JSON_BYTES);
    if (text === null) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** raw.githubusercontent.com может быть недоступен (корпоративный прокси, фильтр) — тогда читаем через API. */
let rawHostBlocked = false;

export async function rawText(repo: string, branch: string, path: string, maxBytes = MAX_REMOTE_TEXT_BYTES): Promise<string | null> {
  if (offline) return null;
  if (!rawHostBlocked) {
    try {
      const res = await fetch(`${RAW}/${OWNER}/${repo}/${branch}/${encodeURI(path)}`, {
        signal: AbortSignal.timeout(20000),
        cache: "no-store",
      });
      if (res.ok) return await readRemoteText(res, maxBytes);
      // 404 — файла нет, это не повод переключаться на другой источник
      if (res.status !== 404) rawHostBlocked = true;
    } catch {
      rawHostBlocked = true;
    }
  }
  return contentsApiText(repo, branch, path, maxBytes);
}

async function contentsApiText(repo: string, branch: string, path: string, maxBytes: number): Promise<string | null> {
  try {
    const res = await fetch(`${GH}/repos/${OWNER}/${repo}/contents/${encodeURI(path)}?ref=${encodeURIComponent(branch)}`, {
      headers: { ...ghHeaders(), Accept: "application/vnd.github.raw" },
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
    const rem = res.headers.get("x-ratelimit-remaining");
    if (rem !== null) rateRemaining = Number(rem);
    if (!res.ok) return null;
    return await readRemoteText(res, maxBytes);
  } catch {
    return null;
  }
}

export async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Дерево репозитория из Git Trees API. */
export interface TreeResp {
  tree: { path: string; type: string; size?: number }[];
  truncated?: boolean;
}

/** Снимок лимитов API после последнего запроса (для логов и /api/registry). */
export function rateSnapshot(): { remaining: number | null; rawBlocked: boolean } {
  return { remaining: rateRemaining, rawBlocked: rawHostBlocked };
}
