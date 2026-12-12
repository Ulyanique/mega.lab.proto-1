import Ajv from "ajv";
import materialIndexSchema from "../../../schemas/catalog-material-index.schema.json";
import materialSchema from "../../../schemas/catalog-material.schema.json";
import partSchema from "../../../schemas/catalog-part.schema.json";
import tableSchema from "../../../schemas/catalog-table.schema.json";

export interface ParsedCatalogRecord {
  itemId: string;
  name: string;
  category: string | null;
  meta: Record<string, unknown>;
  data: Record<string, unknown>;
}

const ajv = new Ajv({ allErrors: true, strict: true });
const validatePart = ajv.compile(partSchema);
const validateMaterial = ajv.compile(materialSchema);
const validateMaterialIndex = ajv.compile(materialIndexSchema);
const validateTable = ajv.compile(tableSchema);
const safeId = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);

/** Keep the previous database snapshot intact if even one listed source file failed validation. */
export function completeSnapshot<T>(records: readonly (T | null)[]): T[] | null {
  return records.some((record) => record === null) ? null : (records as T[]);
}

/** Validate a standard table, including row/column cardinality, before storing it. */
export function parseTableRecord(raw: unknown, fallbackId: string): ParsedCatalogRecord | null {
  if (!validateTable(raw) || !safeId(fallbackId)) return null;
  const data = raw as Record<string, unknown>;
  const itemId = typeof data.id === "string" ? data.id : fallbackId;
  if (!safeId(itemId)) return null;
  const columns = data.cols as string[];
  const rows = data.rows as Record<string, unknown[]>;
  const entries = Object.entries(rows);
  if (entries.some(([, values]) => values.length !== columns.length || values.some((value) => typeof value === "number" && !Number.isFinite(value)))) return null;
  return {
    itemId,
    name: data.title as string,
    category: null,
    meta: { source: data.source ?? null, cols: columns, rows: entries.length },
    data,
  };
}

/** Validate the external ID index before constructing material file paths. */
export function parseMaterialIndex(raw: unknown): string[] | null {
  if (!validateMaterialIndex(raw)) return null;
  const ids = (raw as { id: string }[]).map(({ id }) => id);
  if (ids.some((id) => !safeId(id)) || new Set(ids).size !== ids.length) return null;
  return ids;
}

/** Validate and normalize the fields consumed from an untrusted part catalog record. */
export function parsePartRecord(raw: unknown, fallbackId: string): ParsedCatalogRecord | null {
  if (!validatePart(raw) || !safeId(fallbackId)) return null;
  const data = raw as Record<string, unknown>;
  const itemId = typeof data.id === "string" ? data.id : fallbackId;
  if (!safeId(itemId)) return null;
  const rawName = data.name;
  const name =
    typeof rawName === "string"
      ? rawName
      : rawName && typeof rawName === "object"
        ? ((rawName as Record<string, string>).en ?? (rawName as Record<string, string>).ru ?? itemId)
        : itemId;
  return {
    itemId,
    name,
    category: typeof data.category === "string" ? data.category : null,
    meta: {
      designations: data.designations ?? [],
      partKind: data.kind ?? "part",
      description: data.description ?? null,
    },
    data,
  };
}

/** Validate the public material graph envelope before it is saved in the catalog. */
export function parseMaterialRecord(raw: unknown, fallbackId: string): ParsedCatalogRecord | null {
  if (!validateMaterial(raw) || !safeId(fallbackId)) return null;
  const data = raw as Record<string, unknown>;
  const itemId = typeof data.id === "string" ? data.id : fallbackId;
  if (!safeId(itemId)) return null;
  const nodes = data.nodes as unknown[];
  return {
    itemId,
    name: typeof data.name === "string" ? data.name : itemId,
    category: typeof data.category === "string" ? data.category : null,
    meta: { schema: data.schema ?? null, nodes: nodes.length },
    data,
  };
}
