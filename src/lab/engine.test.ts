import assert from "node:assert/strict";
import test from "node:test";
import { evaluateGraph } from "./engine";
import type { Graph, Raster } from "./types";

function colorGraph(color: string): Graph {
  return {
    schema: "lab.graph/1",
    nodes: [{ id: "color-node", type: "color", x: 0, y: 0, params: { color } }],
    edges: [],
  };
}

test("graph evaluation computes a tex/1 value and reuses unchanged node results", () => {
  const graph = colorGraph("#ff0000");
  const first = evaluateGraph(graph, 2).get("color-node");
  assert.ok(first?.value);
  assert.equal(first.type, "tex");
  assert.deepEqual(Array.from((first.value as Raster).data), [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]);

  const second = evaluateGraph(graph, 2).get("color-node");
  assert.equal(second, first, "unchanged signatures reuse the cached entry");

  const changed = evaluateGraph(colorGraph("#0000ff"), 2).get("color-node");
  assert.ok(changed?.value);
  assert.notEqual(changed.sig, first.sig);
  assert.deepEqual(Array.from((changed.value as Raster).data.slice(0, 3)), [0, 0, 1]);
});

test("graph evaluation reports missing inputs and cycles without throwing", () => {
  const missingInput: Graph = {
    schema: "lab.graph/1",
    nodes: [{ id: "invert-node", type: "invert", x: 0, y: 0, params: {} }],
    edges: [],
  };
  assert.match(evaluateGraph(missingInput, 2).get("invert-node")?.error ?? "", /нет входа/);

  const cycle: Graph = {
    schema: "lab.graph/1",
    nodes: [{ id: "cycle-node", type: "invert", x: 0, y: 0, params: {} }],
    edges: [{ id: "cycle-edge", from: "cycle-node", to: "cycle-node", toPort: "in" }],
  };
  assert.ok(evaluateGraph(cycle, 2).get("cycle-node")?.error);
});
