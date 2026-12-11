export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Схема создаётся при старте (идемпотентно), чтобы первый запуск не требовал миграций.
  const { ensureSchema, dbMode } = await import("./db");
  const dir = process.env.LAB_PGLITE_DIR || ".data/pglite";
  try {
    await ensureSchema();
    if (dbMode === "embedded") {
      console.info(`[mega-lab] DATABASE_URL не задан — работает встроенная база PGlite (${dir})`);
    }
  } catch (e) {
    console.error("[mega-lab] не удалось подготовить схему БД:", e instanceof Error ? e.message : e);
  }
  const { startScheduler } = await import("./lib/registry/scheduler");
  startScheduler();
}
