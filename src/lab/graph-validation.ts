import type { Graph } from "./types";

const MAX_NODES = 512;
const MAX_EDGES = 2_048;
const MAX_PARAMS_PER_NODE = 128;
const MAX_IDENTIFIER_LENGTH = 128;
const MAX_PARAM_STRING_LENGTH = 4_096;
const MAX_COORDINATE = 10_000_000;
const MAX_PARAM_NUMBER = 1_000_000_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

/** Validate a persisted graph's structure and size without constraining future node types. */
export function validGraph(value: unknown): value is Graph {
  if (!isRecord(value) || value.schema !== "lab.graph/1" || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return false;
  if (value.nodes.length > MAX_NODES || value.edges.length > MAX_EDGES) return false;

  const nodeIds = new Set<string>();
  for (const node of value.nodes) {
    if (
      !isRecord(node) ||
      !validIdentifier(node.id) ||
      nodeIds.has(node.id) ||
      !validIdentifier(node.type) ||
      typeof node.x !== "number" || !Number.isFinite(node.x) || Math.abs(node.x) > MAX_COORDINATE ||
      typeof node.y !== "number" || !Number.isFinite(node.y) || Math.abs(node.y) > MAX_COORDINATE ||
      !isRecord(node.params)
    ) return false;
    nodeIds.add(node.id);

    const params = Object.entries(node.params);
    if (params.length > MAX_PARAMS_PER_NODE) return false;
    for (const [key, param] of params) {
      if (!validIdentifier(key)) return false;
      if (typeof param === "number") {
        if (!Number.isFinite(param) || Math.abs(param) > MAX_PARAM_NUMBER) return false;
      } else if (typeof param === "string") {
        if (param.length > MAX_PARAM_STRING_LENGTH) return false;
      } else if (typeof param !== "boolean") {
        return false;
      }
    }
  }

  const edgeIds = new Set<string>();
  for (const edge of value.edges) {
    if (
      !isRecord(edge) ||
      !validIdentifier(edge.id) || edgeIds.has(edge.id) ||
      !validIdentifier(edge.from) || !nodeIds.has(edge.from) ||
      !validIdentifier(edge.to) || !nodeIds.has(edge.to) ||
      !validIdentifier(edge.toPort)
    ) return false;
    edgeIds.add(edge.id);
  }
  return true;
}
