import { NODE_MAP } from "./nodes";
import type { Graph } from "./types";

/**
 * Режим показа в 3D:
 *  - `scene` — общий вид: итоговая сцена графа, выбор узлов панель не переключает;
 *  - `selection` — следовать за выбором: выбранный узел, иначе — итоговая сцена.
 * Явное закрепление (`pinned`) перебивает оба режима.
 */
export type ViewMode = "scene" | "selection";

const exists = (graph: Graph, id: string | null | undefined) =>
  id && graph.nodes.some((n) => n.id === id) ? id : null;

/** Итоговая сцена графа: последний сток с типом scene, иначе последний сток. */
export function outputNodeId(graph: Graph): string | null {
  const sinks = graph.nodes.filter((n) => !graph.edges.some((e) => e.from === n.id));
  const scene = [...sinks].reverse().find((n) => NODE_MAP[n.type]?.out === "scene");
  return (scene ?? sinks[sinks.length - 1] ?? graph.nodes[graph.nodes.length - 1])?.id ?? null;
}

/** Какой узел показывать: закреплённый → (выбранный в режиме selection) → итоговая сцена. */
export function previewId(
  graph: Graph,
  selected: string | null,
  opts: { mode?: ViewMode; pinned?: string | null } = {},
): string | null {
  const pinned = exists(graph, opts.pinned);
  if (pinned) return pinned;
  if ((opts.mode ?? "selection") === "selection") {
    const s = exists(graph, selected);
    if (s) return s;
  }
  return outputNodeId(graph);
}
