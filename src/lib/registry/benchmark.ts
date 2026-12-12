import { buildPart, nativeFamilyFor } from "@/lab/parts";
import { PROCMAT_SUPPORTED, procmatToMat, type ProcmatJson } from "@/lab/procmat";
import type { MeshData, Raster } from "@/lab/types";
import { parseMaterialRecord, parsePartRecord } from "./catalog-validation";

export const MAX_BENCHMARK_SAMPLES = 24;
const MAX_MATERIAL_NODES = 128;
const MAX_NODE_PARAMS = 64;
const MAX_NODE_INPUTS = 32;
const MAX_NUMBER_MAGNITUDE = 16;
const MAX_STRING_LENGTH = 256;
const MATERIAL_RESOLUTION = 8;

export interface BenchmarkItem {
  itemId: string;
  kind: string;
  data: unknown;
}

export interface CatalogBenchmark {
  score: number;
  tested: number;
  passed: number;
  durationMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedNumber(value: number): number {
  return Math.max(-MAX_NUMBER_MAGNITUDE, Math.min(MAX_NUMBER_MAGNITUDE, value));
}

function safeMaterialForBenchmark(data: ProcmatJson): ProcmatJson {
  const nodes = data.nodes.slice(0, MAX_MATERIAL_NODES).map((node) => {
    const params: Record<string, unknown> = {};
    if (isRecord(node.params)) {
      for (const [key, value] of Object.entries(node.params).slice(0, MAX_NODE_PARAMS)) {
        if (typeof value === "number" && Number.isFinite(value)) params[key] = boundedNumber(value);
        else if (typeof value === "boolean") params[key] = value;
        else if (typeof value === "string") params[key] = value.slice(0, MAX_STRING_LENGTH);
      }
    }

    const inputs: Record<string, number | string | { node: string }> = {};
    if (isRecord(node.inputs)) {
      for (const [key, value] of Object.entries(node.inputs).slice(0, MAX_NODE_INPUTS)) {
        if (typeof value === "number" && Number.isFinite(value)) inputs[key] = boundedNumber(value);
        else if (typeof value === "string") inputs[key] = value.slice(0, MAX_STRING_LENGTH);
        else if (isRecord(value) && typeof value.node === "string") inputs[key] = { node: value.node.slice(0, MAX_STRING_LENGTH) };
      }
    }
    return { id: node.id.slice(0, MAX_STRING_LENGTH), type: node.type.slice(0, MAX_STRING_LENGTH), params, inputs };
  });

  const phys = isRecord(data.phys) && typeof data.phys.relief === "number" && Number.isFinite(data.phys.relief)
    ? { relief: boundedNumber(data.phys.relief) }
    : undefined;
  return { id: data.id?.slice(0, MAX_STRING_LENGTH), name: data.name?.slice(0, MAX_STRING_LENGTH), nodes, phys };
}

function finiteArray(values: ArrayLike<number>): boolean {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return false;
  return true;
}

function validMesh(mesh: MeshData): boolean {
  const vertices = mesh.pos.length / 3;
  return (
    Number.isInteger(vertices) && vertices > 0 &&
    mesh.nor.length === mesh.pos.length &&
    mesh.uv.length === vertices * 2 &&
    mesh.idx.length > 0 && mesh.idx.length % 3 === 0 &&
    finiteArray(mesh.pos) && finiteArray(mesh.nor) && finiteArray(mesh.uv) &&
    finiteArray(mesh.idx) && Array.from(mesh.idx).every((index) => index < vertices)
  );
}

function validRaster(raster: Raster | null): boolean {
  return raster === null || (
    raster.w === MATERIAL_RESOLUTION && raster.h === MATERIAL_RESOLUTION &&
    raster.data.length === raster.w * raster.h * raster.c && finiteArray(raster.data)
  );
}

function benchmarkParts(items: BenchmarkItem[]): CatalogBenchmark | null {
  const sample = items.filter((item) => item.kind === "part").sort((a, b) => a.itemId.localeCompare(b.itemId)).slice(0, MAX_BENCHMARK_SAMPLES);
  if (!sample.length) return null;

  const startedAt = performance.now();
  let passed = 0;
  let mappingQuality = 0;
  for (const item of sample) {
    const record = parsePartRecord(item.data, item.itemId);
    const family = record && nativeFamilyFor(record.itemId);
    if (!family) continue;
    mappingQuality += family.exact ? 1 : 0.7;
    try {
      const mesh = buildPart({ family: family.family, size: 4, length: 20, bearing: 3, teeth: 24, module: 3, width: 8 });
      if (validMesh(mesh)) passed++;
    } catch {
      // A provider candidate that cannot be translated into a finite local mesh fails this smoke case.
    }
  }

  const mapRate = mappingQuality / sample.length;
  const passRate = passed / sample.length;
  return {
    score: round1(10 * (mapRate + passRate) / 2),
    tested: sample.length,
    passed,
    durationMs: round1(performance.now() - startedAt),
  };
}

function benchmarkMaterials(items: BenchmarkItem[]): CatalogBenchmark | null {
  const sample = items.filter((item) => item.kind === "material").sort((a, b) => a.itemId.localeCompare(b.itemId)).slice(0, MAX_BENCHMARK_SAMPLES);
  if (!sample.length) return null;

  const supported = new Set<string>(PROCMAT_SUPPORTED);
  const startedAt = performance.now();
  let passed = 0;
  let nodeCount = 0;
  let supportedNodeCount = 0;
  for (const item of sample) {
    const record = parseMaterialRecord(item.data, item.itemId);
    if (!record) continue;
    const data = record.data as unknown as ProcmatJson;
    if (data.nodes.length > MAX_MATERIAL_NODES) continue;
    nodeCount += data.nodes.length;
    supportedNodeCount += data.nodes.filter((node) => supported.has(node.type)).length;
    try {
      const { mat, warnings } = procmatToMat(safeMaterialForBenchmark(data), MATERIAL_RESOLUTION);
      const valid =
        warnings.length === 0 &&
        finiteArray(mat.color) && finiteArray(mat.emissive) &&
        Number.isFinite(mat.rough) && Number.isFinite(mat.metal) &&
        Number.isFinite(mat.emissiveIntensity) &&
        validRaster(mat.albedo) && validRaster(mat.normal) && validRaster(mat.roughMap) &&
        validRaster(mat.metalMap) && validRaster(mat.height);
      if (valid) passed++;
    } catch {
      // A malformed or unsupported graph is recorded as a failed local adapter smoke case.
    }
  }

  const outputRate = passed / sample.length;
  const supportedRate = nodeCount ? supportedNodeCount / nodeCount : 0;
  return {
    score: round1(10 * (outputRate + supportedRate) / 2),
    tested: sample.length,
    passed,
    durationMs: round1(performance.now() - startedAt),
  };
}

/** Run only the trusted local adapters on bounded, schema-validated catalog samples. */
export function benchmarkCatalog(kind: string, items: BenchmarkItem[]): CatalogBenchmark | null {
  if (kind === "parts") return benchmarkParts(items);
  if (kind === "materials") return benchmarkMaterials(items);
  return null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
