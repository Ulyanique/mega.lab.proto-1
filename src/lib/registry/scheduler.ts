import { runSync } from "./sync";

const g = globalThis as typeof globalThis & { __labScheduler?: boolean };

/** Регулярная автосинхронизация с GitHub (по умолчанию каждые 30 минут). */
export function startScheduler() {
  if (g.__labScheduler) return;
  g.__labScheduler = true;
  const minutes = Number(process.env.LAB_SYNC_INTERVAL_MIN ?? 30);
  const tick = (trigger: string) => {
    runSync(trigger).catch(() => undefined);
  };
  // LAB_SYNC_ON_BOOT=0 — не синхронизировать при старте (CI, демо без сети)
  if (process.env.LAB_SYNC_ON_BOOT !== "0") setTimeout(() => tick("boot"), 6000);
  if (minutes > 0) setInterval(() => tick("schedule"), minutes * 60_000).unref?.();
}
