import assert from "node:assert/strict";
import test from "node:test";
import { canConnect, defaultParams, NODE_DEFS, NODE_MAP } from "./nodes";

test("node registry has unique types and every declared default is serializable", () => {
  const types = NODE_DEFS.map((node) => node.type);
  assert.equal(new Set(types).size, types.length);
  assert.deepEqual(Object.keys(NODE_MAP).sort(), [...types].sort());

  for (const node of NODE_DEFS) {
    const params = defaultParams(node.type);
    assert.deepEqual(Object.keys(params).sort(), node.params.map((param) => param.key).sort(), node.type);
    for (const value of Object.values(params)) {
      assert.ok(["number", "string", "boolean"].includes(typeof value), `${node.type} default must be JSON-safe`);
    }
  }
});

test("port compatibility follows the mesh-to-scene adapter contract", () => {
  assert.equal(canConnect("tex", "tex"), true);
  assert.equal(canConnect("mesh", "scene"), true);
  assert.equal(canConnect("scene", "mesh"), false);
  assert.equal(canConnect("mat", "tex"), false);
  assert.equal(canConnect("num", "num"), true);
});
