import { NODE_MAP } from "./nodes";
import type { Graph } from "./types";

/** Какой узел показывать: закреплённый → выбранный → итоговая сцена графа. */
export function previewId(graph: Graph, selected: string | null, pinned?: string | null): string | null {
  const exists = (id: string | null | undefined) => (id && graph.nodes.some((n) => n.id === id) ? id : null);
  const p = exists(pinned);
  if (p) return p;
  const s = exists(selected);
  if (s) return s;
  const sinks = graph.nodes.filter((n) => !graph.edges.some((e) => e.from === n.id));
  const scene = [...sinks].reverse().find((n) => NODE_MAP[n.type]?.out === "scene");
  return (scene ?? sinks[sinks.length - 1] ?? graph.nodes[graph.nodes.length - 1])?.id ?? null;
}
