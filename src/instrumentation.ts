export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Схема создаётся при старте (идемпотентно), чтобы первый запуск не требовал миграций.
  const { ensureSchema, dbMode } = await import("./db");
  try {
    await ensureSchema();
    if (dbMode === "embedded") {
      console.info("[mega-lab] DATABASE_URL не задан — работает встроенная база PGlite (.data/pglite)");
    }
  } catch (e) {
    console.error("[mega-lab] не удалось подготовить схему БД:", e instanceof Error ? e.message : e);
  }
  const { startScheduler } = await import("./lib/registry/scheduler");
  startScheduler();
}
