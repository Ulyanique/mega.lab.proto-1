"use client";
import { create } from "zustand";
import { refreshLists } from "./library";
import type { ClassificationEvidence } from "@/lib/registry/classify";

export interface RepoRow {
  name: string;
  description: string | null;
  language: string | null;
  htmlUrl: string;
  size: number;
  pushedAt: string | null;
  kind: string;
  family: string;
  iteration: number | null;
  classificationEvidence: ClassificationEvidence;
  capabilities: string[];
  stack: string[];
  score: number;
  scoreParts: Record<string, number>;
  lastCommit: string | null;
  itemCount: number;
  contentHash: string | null;
  lastDiff: { added: number; removed: number; changed: number; total: number } | null;
  ignored: boolean;
  firstSeenAt: string;
}
export interface EventRow {
  id: number;
  repo: string;
  type: string;
  detail: string | null;
  pushedAt: string | null;
  at: string;
}
export interface RunRow {
  id: number;
  trigger: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  found: number;
  added: number;
  updated: number;
  ingested: number;
  rateRemaining: number | null;
  log: string;
}
export interface ProviderRow {
  capability: string;
  pinned: string | null;
  selected: string | null;
  candidates: { name: string; score: number; kind: string }[];
}
export interface RegistryData {
  repos: RepoRow[];
  events: EventRow[];
  runs: RunRow[];
  providers: ProviderRow[];
  syncing: boolean;
  /** postgres — задан DATABASE_URL, embedded — встроенная PGlite. */
  mode?: "postgres" | "embedded";
}

interface RS {
  data: RegistryData | null;
  busy: boolean;
  seen: number;
  load: () => Promise<void>;
  sync: () => Promise<void>;
  pin: (capability: string, repo: string | null) => Promise<void>;
  markSeen: () => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let autoTried = false;

export const useRegistry = create<RS>((set, get) => ({
  data: null,
  busy: false,
  seen: typeof window !== "undefined" ? Number(localStorage.getItem("megalab.seen") ?? 0) : 0,
  load: async () => {
    try {
      const r = await fetch("/api/registry", { cache: "no-store" });
      const data = (await r.json()) as RegistryData;
      set({ data });
      if (!autoTried && data.repos.length === 0 && !data.syncing) {
        autoTried = true;
        void get().sync();
      }
    } catch {
      /* офлайн */
    }
  },
  sync: async () => {
    if (get().busy) return;
    set({ busy: true });
    try {
      // Не держим соединение на всю синхронизацию (до 120 с): ставим в очередь и опрашиваем статус.
      await fetch("/api/registry/sync?wait=0", { method: "POST" });
      for (let i = 0; i < 90; i++) {
        await sleep(2000);
        await get().load();
        if (!get().data?.syncing) break;
      }
    } catch {
      /* офлайн */
    }
    refreshLists();
    set({ busy: false });
  },
  pin: async (capability, repo) => {
    await fetch("/api/registry/pin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ capability, repo }) });
    await get().load();
  },
  markSeen: () => {
    const now = Date.now();
    localStorage.setItem("megalab.seen", String(now));
    set({ seen: now });
  },
}));
