import assert from "node:assert/strict";
import test from "node:test";
import { procmatToMat } from "./procmat";

test("material/1 evaluates a constant color and preserves physical scalar inputs", () => {
  const { mat, warnings } = procmatToMat(
    {
      id: "test-red",
      name: "Test red",
      nodes: [
        { id: "red", type: "color", params: { color: "#ff0000" } },
        {
          id: "out",
          type: "output",
          inputs: { color: { node: "red" }, roughness: 0.25, metalness: 0.75 },
        },
      ],
    },
    2,
  );

  assert.deepEqual(warnings, []);
  assert.equal(mat.name, "Test red");
  assert.deepEqual(mat.color, [1, 1, 1]);
  assert.equal(mat.rough, 0.25);
  assert.equal(mat.metal, 0.75);
  assert.ok(mat.albedo);
  assert.equal(mat.albedo.data.length, 12);
  for (let i = 0; i < mat.albedo.data.length; i += 3) {
    assert.ok(Math.abs(mat.albedo.data[i] - 1) < 1e-6);
    assert.ok(Math.abs(mat.albedo.data[i + 1]) < 1e-6);
    assert.ok(Math.abs(mat.albedo.data[i + 2]) < 1e-6);
  }
});

test("unsupported nodes and graph cycles are reported as warnings rather than thrown", () => {
  const unsupported = procmatToMat(
    {
      nodes: [
        { id: "unknown", type: "future-node" },
        { id: "out", type: "output", inputs: { color: { node: "unknown" } } },
      ],
    },
    2,
  );
  assert.deepEqual(unsupported.warnings, ["узел «future-node» не поддержан"]);

  const cyclic = procmatToMat(
    {
      nodes: [
        { id: "a", type: "mix", inputs: { a: { node: "b" } } },
        { id: "b", type: "mix", inputs: { a: { node: "a" } } },
        { id: "out", type: "output", inputs: { color: { node: "a" } } },
      ],
    },
    2,
  );
  assert.deepEqual(cyclic.warnings, ["цикл в графе материала"]);
  assert.ok(cyclic.mat.albedo);
});
