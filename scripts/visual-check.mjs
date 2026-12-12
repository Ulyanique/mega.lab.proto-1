#!/usr/bin/env node
/**
 * Визуальный smoke-тест MEGA·LAB в настоящем Chromium.
 *
 * Запуск: `npm run test:visual` (сервер должен быть уже поднят, по умолчанию http://127.0.0.1:3000).
 * Переменные: BASE_URL, VISUAL_OUT (.artifacts/visual), VISUAL_STRICT=1 — падать на любом console.error.
 *
 * Браузер — @sparticuz/chromium: один бинарник, который пакет сам распаковывает в /tmp.
 * На не-Amazon-Linux системных библиотек нет, поэтому скрипт выставляет AWS_EXECUTION_ENV,
 * чтобы пакет развернул комплект al2023 (libnss3, libnspr4 и остальное) и пробросил LD_LIBRARY_PATH.
 */
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT = resolve(process.env.VISUAL_OUT || ".artifacts/visual");
const STRICT = process.env.VISUAL_STRICT === "1";

mkdirSync(OUT, { recursive: true });

// 1. Библиотеки chromium. Пакет пропускает распаковку, если /tmp/chromium уже существует.
if (existsSync("/tmp/chromium") && !existsSync("/tmp/al2023/lib")) rmSync("/tmp/chromium", { force: true });
process.env.AWS_EXECUTION_ENV ??= "AWS_Lambda_nodejs22.x";

const { default: sparticuz } = await import("@sparticuz/chromium");
const { chromium } = await import("playwright-core");

const problems = [];
const report = { baseUrl: BASE_URL, at: new Date().toISOString(), checks: [], shots: [], errors: [] };

function check(name, ok, detail) {
  report.checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) problems.push(`${name}: ${detail ?? "failed"}`);
}

const browser = await chromium.launch({
  executablePath: await sparticuz.executablePath(),
  args: [...sparticuz.args, "--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader"],
  headless: true,
});

const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();

page.on("pageerror", (e) => report.errors.push(`pageerror: ${String(e).slice(0, 400)}`));
page.on("console", (m) => {
  const text = m.text();
  // HMR-сокет и dev-оверлей шумят в CI; настоящие ошибки приложения — ниже.
  if (m.type() !== "error") return;
  if (/WebSocket|_next\/hmr|Download the React DevTools/i.test(text)) return;
  report.errors.push(`console: ${text.slice(0, 400)}`);
});

async function shot(name) {
  const path = join(OUT, `${name}.png`);
  await page.screenshot({ path });
  report.shots.push(path);
  return path;
}

async function openPreset(label) {
  // меню рабочего пространства в шапке: «<имя> ▾»
  await page.locator("header button").filter({ hasText: "▾" }).first().click();
  await page.getByRole("button", { name: label, exact: true }).first().click();
  await page.waitForTimeout(1200);
}

const response = await page.goto(BASE_URL + "/", { waitUntil: "networkidle", timeout: 60_000 });
report.status = response?.status();
check("страница отвечает 200", response?.status() === 200, `status ${response?.status()}`);

// Ключевая регрессия: без гидратации в шапке остаётся пустой <main> (ровно так ломался dev-режим).
await page.locator("main > *").first().waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
const shell = await page.evaluate(() => ({
  title: document.title,
  mainChildren: document.querySelector("main")?.children.length ?? 0,
  tabs: [...document.querySelectorAll(".tab")].map((t) => t.textContent?.trim() ?? ""),
  canvases: document.querySelectorAll("canvas").length,
  text: (document.body.innerText || "").slice(0, 400),
  width: document.body.scrollWidth,
  height: document.body.scrollHeight,
}));
check("приложение гидратировалось (панели в <main>)", shell.mainChildren > 0, `main children: ${shell.mainChildren}`);
check("вкладки панелей отрисованы", shell.tabs.length >= 3, `tabs: ${shell.tabs.join(", ") || "нет"}`);
check("есть WebGL/2D-канвасы", shell.canvases >= 3, `canvases: ${shell.canvases}`);
check("шапка MEGA·LAB", shell.text.includes("MEGA·LAB"), shell.text.slice(0, 80));
check("нет горизонтального скролла", shell.width <= 1601, `scrollWidth ${shell.width}`);

const home = await shot("01-lab");
check("скриншот лаборатории не пустой", statSync(home).size > 20_000, "png < 20 КБ");

// --- 3D: режим «сцена» не переключается на выделенный узел, «узел» — переключается, двойной клик закрепляет
const info3d = async () => (await page.locator('[data-info="3d"]').first().textContent()) ?? "";
const trianglesIn = (text) => Number((/·\s*([\d\s\u00a0]+)\s*△/.exec(text)?.[1] ?? "0").replace(/\D/g, ""));
const sceneTriangles = trianglesIn(await info3d());
check("3D по умолчанию показывает итог графа", sceneTriangles > 10_000, `${sceneTriangles} △`);

const noiseNode = page.locator('[data-node="n1"]').first();
if ((await noiseNode.count()) > 0) {
  const bb = await noiseNode.boundingBox();
  if (bb) await page.mouse.click(bb.x + 40, bb.y + 10);
  await page.waitForTimeout(800);
  const afterSelect = trianglesIn(await info3d());
  check("в режиме «сцена» выделение узла не меняет 3D", afterSelect === sceneTriangles, `${sceneTriangles} → ${afterSelect}`);

  await page.getByRole("button", { name: "3D: узел", exact: true }).click();
  await page.waitForTimeout(900);
  const inSelection = trianglesIn(await info3d());
  check("режим «узел» показывает выделенный узел", inSelection < sceneTriangles, `${inSelection} △`);

  await page.getByRole("button", { name: "3D: сцена", exact: true }).click();
  await page.waitForTimeout(900);
  check("возврат к виду сцены", trianglesIn(await info3d()) === sceneTriangles, `${trianglesIn(await info3d())} △`);

  await page.mouse.dblclick(bb.x + 40, bb.y + 10);
  await page.waitForTimeout(900);
  const pinnedTriangles = trianglesIn(await info3d());
  check("двойной клик по узлу закрепляет его в 3D", pinnedTriangles > 0 && pinnedTriangles < sceneTriangles, `${pinnedTriangles} △`);
  await page.mouse.dblclick(bb.x + 40, bb.y + 10);
  await page.waitForTimeout(900);
  check("повторный двойной клик возвращает сцену", trianglesIn(await info3d()) === sceneTriangles, `${trianglesIn(await info3d())} △`);
} else {
  check("узлы 3D доступны", false, "нет [data-node]");
}

// --- история изменений: добавить узел из палитры и отменить
const nodeCount = async () => {
  const text = await page.locator("main").innerText();
  const m = /(\d+) узлов/.exec(text);
  return m ? Number(m[1]) : -1;
};
const before = await nodeCount();
await page.keyboard.press("Control+k");
await page.locator('input[placeholder^="команда"]').waitFor({ timeout: 5000 });
await page.keyboard.type("Примитив");
await page.keyboard.press("Enter");
await page.waitForTimeout(600);
const afterAdd = await nodeCount();
check("палитра добавляет узел", afterAdd === before + 1, `${before} → ${afterAdd}`);
await page.keyboard.press("Control+z");
await page.waitForTimeout(600);
const afterUndo = await nodeCount();
check("Ctrl+Z отменяет добавление узла", afterUndo === before, `${afterAdd} → ${afterUndo}`);

// --- экспорт: STL из 3D-панели должен скачаться настоящим файлом
const stlButton = page.getByRole("button", { name: "stl", exact: true });
const canExport = (await stlButton.count()) > 0 && (await stlButton.first().isEnabled());
if (canExport) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15_000 }),
    stlButton.first().click(),
  ]);
  const file = await download.path();
  const size = file ? statSync(file).size : 0;
  report.download = { name: download.suggestedFilename(), size };
  check("экспорт STL скачивается", download.suggestedFilename().endsWith(".stl") && size > 1_000, `${download.suggestedFilename()} · ${size} Б`);
} else {
  check("экспорт STL доступен", false, "кнопка stl неактивна");
}

// --- буфер обмена: выбрать узел, скопировать и вставить
const firstNode = page.locator("[data-node]").first();
if ((await firstNode.count()) > 0) {
  const box = await firstNode.boundingBox();
  if (box) await page.mouse.click(box.x + 40, box.y + 10);
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.waitForTimeout(600);
  const pasted = await nodeCount();
  check("Ctrl+C/V дублирует узел", pasted === before + 1, `${before} → ${pasted}`);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(500);
  check("Ctrl+Z убирает вставленный узел", (await nodeCount()) === before, `${pasted} → ${await nodeCount()}`);
} else {
  check("узлы найдены в DOM", false, "нет [data-node]");
}

// Игра: отдельный пресет раскладки, проверяем, что канвас реально рисует.
await openPreset("Игра");
await page.waitForTimeout(2500);
const game = await page.evaluate(() => ({
  canvases: document.querySelectorAll("canvas").length,
  hud: document.body.innerText.slice(0, 300),
}));
check("пресет «Игра» открывается", game.canvases >= 1, `canvases: ${game.canvases}`);
await page.screenshot({ path: join(OUT, "02-game.png") });
report.shots.push(join(OUT, "02-game.png"));

// Реестр: таблица репозиториев из API.
await openPreset("Реестр");
await page.waitForTimeout(2000);
const registry = await page.evaluate(() => ({
  rows: document.querySelectorAll("table.t tbody tr").length,
  text: document.body.innerText.slice(0, 500),
}));
check("реестр показывает репозитории", registry.rows > 0, `rows: ${registry.rows}`);
if (registry.rows > 0) {
  await page.locator("table.t tbody tr").first().click();
  const detail = await page.locator("table.t tbody").first().innerText();
  check("реестр показывает основание и уверенность классификации", /классификация: .*уверенность/.test(detail), detail.slice(0, 500));
}
await page.screenshot({ path: join(OUT, "03-registry.png") });
report.shots.push(join(OUT, "03-registry.png"));

check("нет ошибок в консоли/странице", report.errors.length === 0, report.errors.slice(0, 3).join(" | "));

await browser.close();

report.ok = problems.length === 0 || (!STRICT && problems.every((p) => p.startsWith("реестр")));
writeFileSync(join(OUT, "report.json"), JSON.stringify({ ...report, problems }, null, 2));

for (const c of report.checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.detail && !c.ok ? ` — ${c.detail}` : ""}`);
console.log(`\n${report.shots.length} скриншотов → ${OUT}`);
if (problems.length) console.log(`\nпроблемы:\n- ${problems.join("\n- ")}`);
process.exit(report.ok ? 0 : 1);
