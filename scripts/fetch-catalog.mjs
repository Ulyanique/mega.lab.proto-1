#!/usr/bin/env node
/**
 * Собирает офлайн-снимок каталога из репозиториев Ulyanique и кладёт его в
 * `src/lib/registry/seed.json`. Нужен, чтобы лаборатория работала без сети
 * и без лимита GitHub API: снимок — это «лучшее, что уже отобрано вручную».
 *
 * Запуск: `npm run seed:catalog`
 * Переменные: GITHUB_TOKEN (сильно повышает лимит), LAB_GITHUB_OWNER.
 */
import { readFileSync, writeFileSync } from "node:fs";
import Ajv from "ajv";
import { parseFetchedJson } from "./catalog-seed-utils.mjs";

const ajv = new Ajv({ allErrors: true, strict: true });
const validatePart = ajv.compile(JSON.parse(readFileSync(new URL("../schemas/catalog-part.schema.json", import.meta.url), "utf8")));
const validateMaterial = ajv.compile(JSON.parse(readFileSync(new URL("../schemas/catalog-material.schema.json", import.meta.url), "utf8")));
const validateTable = ajv.compile(JSON.parse(readFileSync(new URL("../schemas/catalog-table.schema.json", import.meta.url), "utf8")));

const OWNER = process.env.LAB_GITHUB_OWNER || "Ulyanique";
const H = { Accept: "application/vnd.github+json", "User-Agent": "mega-lab-seed" };
if (process.env.GITHUB_TOKEN) H.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

/** Что тянем: роль + какие JSON-файлы считаем образцами. */
const SOURCES = [
  { repo: "parts.lab.proto-4", kind: "part" },
  { repo: "parts.lab.proto-4", kind: "table", revision: "240260ac1cbe803cae8fd6c16ab5e479f1b1a370" },
  { repo: "parts.lab.proto-3", kind: "part" },
  { repo: "parts.lab.proto-2", kind: "part" },
  { repo: "parts.lab.proto-1", kind: "part" },
  { repo: "mat.lab.proto-1", kind: "material" },
];

const NON_ITEM = /(materials|categories|lists|tables|extend|index)\.json$/;

async function api(path) {
  const res = await fetch(`https://api.github.com${path}`, { headers: H });
  if (res.status === 403 || res.status === 429) {
    throw new Error(`лимит GitHub API исчерпан (${res.status}). Задайте GITHUB_TOKEN и повторите.`);
  }
  if (!res.ok) return null;
  return res.json();
}

async function tree(repo, ref = "main") {
  const data = await api(`/repos/${OWNER}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  if (!data?.tree) throw new Error(`${repo}: repository tree could not be read`);
  return data.tree.filter((x) => x.type === "blob").map((x) => x.path);
}

async function file(repo, path, ref = "main") {
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, {
    headers: { ...H, Accept: "application/vnd.github.raw" },
  });
  if (!res.ok) return null;
  return res.text();
}

function normalizePart(repo, path, json) {
  if (!validatePart(json)) return null;
  const itemId = String(json.id ?? path.split("/").pop().replace(/\.json$/, ""));
  const nm = json.name;
  const name = typeof nm === "string" ? nm : (nm?.en ?? nm?.ru ?? itemId);
  return {
    repo,
    kind: "part",
    itemId,
    name,
    category: typeof json.category === "string" ? json.category : null,
    meta: { designations: json.designations ?? [], partKind: json.kind ?? "part", description: json.description ?? null },
    data: json,
  };
}

function normalizeMaterial(repo, json, fallbackId) {
  if (!validateMaterial(json)) return null;
  const itemId = String(json.id ?? fallbackId);
  return {
    repo,
    kind: "material",
    itemId,
    name: String(json.name ?? itemId),
    category: typeof json.category === "string" ? json.category : null,
    meta: { schema: json.schema ?? null, nodes: Array.isArray(json.nodes) ? json.nodes.length : 0 },
    data: json,
  };
}

function normalizeTable(repo, path, json, revision) {
  const fallbackId = path.split("/").pop().replace(/\.json$/, "");
  const itemId = json.id ?? fallbackId;
  if (!validateTable(json) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(itemId)) return null;
  const cols = json.cols;
  const rows = Object.values(json.rows);
  if (rows.some((row) => row.length !== cols.length || row.some((value) => typeof value === "number" && !Number.isFinite(value)))) return null;
  return {
    repo,
    kind: "table",
    itemId,
    name: json.title,
    category: null,
    meta: { source: json.source ?? null, cols, rows: rows.length, sourceCommit: revision, license: "MIT" },
    data: json,
  };
}

const items = [];
const sources = [];

for (const { repo, kind, revision } of SOURCES) {
  const ref = revision || "main";
  const paths = await tree(repo, ref);
  const targets =
    kind === "part"
      ? paths.filter((p) => /(^|\/)catalog\/(parts\/)?[^/]+\.json$/.test(p) && !NON_ITEM.test(p))
      : kind === "table"
        ? paths.filter((p) => /(^|\/)catalog\/tables\/[^/]+\.json$/.test(p))
        : paths.filter((p) => /^materials\/[^/]+\.json$/.test(p) && !/index\.json$/.test(p));
  if (targets.length === 0) throw new Error(`${repo} (${kind}): no catalog files found; refusing to replace the bundled snapshot`);

  let taken = 0;
  for (const path of targets) {
    const json = parseFetchedJson(await file(repo, path, ref), repo, path);
    const item =
      kind === "part"
        ? normalizePart(repo, path, json)
        : kind === "table"
          ? normalizeTable(repo, path, json, revision)
          : Array.isArray(json.nodes)
            ? normalizeMaterial(repo, json, path.replace(/^materials\//, "").replace(/\.json$/, ""))
            : null;
    if (!item) throw new Error(`${repo}/${path}: catalog record failed validation`);
    items.push(item);
    taken++;
  }
  sources.push({ repo, kind, items: taken, ...(revision ? { revision } : {}) });
  console.log(`${repo}: ${taken} образцов`);
}

const payload = { takenAt: new Date().toISOString().slice(0, 10), sources, items };
const out = "src/lib/registry/seed.json";
writeFileSync(out, JSON.stringify(payload));
console.log(`\n${items.length} образцов → ${out} (${Math.round(JSON.stringify(payload).length / 1024)} КБ)`);
