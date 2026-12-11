import { NODE_MAP, canConnect, defaultParams } from "./nodes";
import type { GNode, Graph, ParamValue, PortType, Value } from "./types";

export interface EvalEntry {
  value?: Value;
  type?: PortType;
  error?: string;
  ms: number;
  sig: string;
}

const cache = new Map<string, EvalEntry>();

function hash(s: string) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

/** Вычисляет граф; результаты узлов с неизменной сигнатурой берутся из кэша. */
export function evaluateGraph(graph: Graph, res: number): Map<string, EvalEntry> {
  const results = new Map<string, EvalEntry>();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const visiting = new Set<string>();

  const visit = (id: string): EvalEntry => {
    const done = results.get(id);
    if (done) return done;
    const node = byId.get(id);
    const def = node && NODE_MAP[node.type];
    if (!node || !def) return { error: "неизвестный узел", ms: 0, sig: "x" };
    if (visiting.has(id)) return { error: "цикл в графе", ms: 0, sig: "cycle" };
    visiting.add(id);

    const inputs: Record<string, unknown> = {};
    const sigs: string[] = [];
    let err: string | null = null;
    for (const port of def.inputs) {
      const edge = graph.edges.find((e) => e.to === id && e.toPort === port.id);
      if (!edge) {
        if (!port.optional) err = err ?? `нет входа «${port.label}»`;
        continue;
      }
      const up = visit(edge.from);
      sigs.push(port.id + ":" + up.sig);
      if (up.error || up.value === undefined) {
        err = err ?? "ошибка выше по графу";
        continue;
      }
      let v: Value = up.value;
      if (port.type === "scene" && up.type === "mesh") v = [{ kind: "mesh", mesh: v as never, mat: null, m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
      else if (up.type && !canConnect(up.type, port.type)) {
        err = err ?? "несовместимые типы";
        continue;
      }
      inputs[port.id] = v;
    }

    const sig = hash(`${node.type}|${JSON.stringify(node.params)}|${res}|${sigs.join(",")}|${err ?? ""}`);
    const prev = cache.get(id);
    let entry: EvalEntry;
    if (prev && prev.sig === sig && !(prev.error && /загрузка|не найден/.test(prev.error))) {
      entry = prev;
    } else if (err) {
      entry = { error: err, ms: 0, sig, type: def.out };
    } else {
      const t0 = performance.now();
      try {
        const value = def.run({ p: node.params, i: inputs, res });
        entry = { value, type: def.out, ms: performance.now() - t0, sig };
      } catch (e) {
        entry = { error: e instanceof Error ? e.message : String(e), ms: performance.now() - t0, sig, type: def.out };
      }
    }
    cache.set(id, entry);
    visiting.delete(id);
    results.set(id, entry);
    return entry;
  };

  for (const n of graph.nodes) visit(n.id);
  for (const k of [...cache.keys()]) if (!byId.has(k)) cache.delete(k);
  return results;
}

let counter = 0;
export function uid(prefix = "n") {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function newNode(type: string, x: number, y: number, params?: Record<string, ParamValue>): GNode {
  return { id: uid(), type, x, y, params: { ...defaultParams(type), ...params } };
}

/** Стартовый граф: каменная плита-фланец с кругом болтов ISO, огнём и снегом. */
export function demoGraph(): Graph {
  const mk = (id: string, type: string, x: number, y: number, params: Record<string, ParamValue> = {}): GNode => ({ id, type, x, y, params: { ...defaultParams(type), ...params } });
  const e = (from: string, to: string, toPort: string) => ({ id: `${from}-${to}-${toPort}`, from, to, toPort });
  return {
    schema: "lab.graph/1",
    nodes: [
      mk("n1", "noise", 40, 40, { scale: 5, mode: 1, octaves: 6, seed: 4 }),
      mk("n2", "voronoi", 40, 210, { scale: 7, mode: 2, seed: 9 }),
      mk("n3", "blend", 270, 110, { mode: 1, fac: 0.7 }),
      mk("n4", "ramp", 480, 40, { c0: "#17140f", c1: "#6b5f4f", c2: "#c9bfae" }),
      mk("n5", "pbr", 690, 60, { roughness: 0.85, relief: 0.05 }),
      mk("n6", "primitive", 690, 330, { shape: 2, sx: 110, sy: 10, sz: 110 }),
      mk("n7", "object", 930, 200),
      mk("n8", "part", 40, 400, { family: 0, size: 5, length: 40 }),
      mk("n9", "pbr", 270, 470, { tint: "#c4c8d0", roughness: 0.32, metalness: 1 }),
      mk("n10", "object", 500, 420, { py: 5 }),
      mk("n11", "array", 730, 470, { mode: 1, count: 8, radius: 38 }),
      mk("n12", "fx", 500, 640, { kind: 0, size: 9, height: 26, py: 5 }),
      mk("n13", "fx", 730, 650, { kind: 2, size: 70, height: 70, py: 0, intensity: 1.2 }),
      mk("n14", "light", 960, 480, { py: 22, intensity: 3 }),
      mk("n15", "group", 1190, 330),
      mk("n16", "group", 1190, 560),
    ],
    edges: [
      e("n1", "n3", "a"), e("n2", "n3", "b"), e("n3", "n4", "in"),
      e("n4", "n5", "color"), e("n3", "n5", "height"),
      e("n6", "n7", "mesh"), e("n5", "n7", "mat"),
      e("n8", "n10", "mesh"), e("n9", "n10", "mat"), e("n10", "n11", "in"),
      e("n7", "n15", "a"), e("n11", "n15", "b"), e("n16", "n15", "c"),
      e("n12", "n16", "a"), e("n13", "n16", "b"), e("n14", "n16", "c"),
    ],
  };
}
