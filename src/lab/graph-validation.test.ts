import assert from "node:assert/strict";
import test from "node:test";
import { demoGraph } from "./engine";
import { validGraph } from "./graph-validation";

test("graph validation accepts the built-in graph and bounded future node types", () => {
  assert.equal(validGraph(demoGraph()), true);
  assert.equal(validGraph({ schema: "lab.graph/1", nodes: [{ id: "future", type: "future-node", x: 0, y: 0, params: {} }], edges: [] }), true);
});

test("graph validation rejects malformed nodes, dangling edges, and duplicate IDs", () => {
  assert.equal(validGraph({ schema: "lab.graph/1", nodes: [{ id: "n", type: "noise", x: Infinity, y: 0, params: {} }], edges: [] }), false);
  assert.equal(validGraph({ schema: "lab.graph/1", nodes: [{ id: "n", type: "noise", x: 0, y: 0, params: {} }], edges: [{ id: "e", from: "missing", to: "n", toPort: "in" }] }), false);
  assert.equal(validGraph({ schema: "lab.graph/1", nodes: [
    { id: "n", type: "noise", x: 0, y: 0, params: {} },
    { id: "n", type: "noise", x: 1, y: 1, params: {} },
  ], edges: [] }), false);
});

test("graph validation bounds payload complexity and parameter values", () => {
  assert.equal(validGraph({ schema: "lab.graph/1", nodes: Array.from({ length: 513 }, (_, i) => ({ id: `n${i}`, type: "noise", x: 0, y: 0, params: {} })), edges: [] }), false);
  assert.equal(validGraph({ schema: "lab.graph/1", nodes: [{ id: "n", type: "noise", x: 0, y: 0, params: { seed: Number.NaN } }], edges: [] }), false);
});
