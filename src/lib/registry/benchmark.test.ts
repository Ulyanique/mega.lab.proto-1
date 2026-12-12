import assert from "node:assert/strict";
import test from "node:test";
import { benchmarkCatalog } from "./benchmark";

test("part catalog benchmark checks safe native mappings and finite mesh output", () => {
  const result = benchmarkCatalog("parts", [
    { kind: "part", itemId: "iso4014", data: { id: "iso4014", name: "Hex bolt" } },
  ]);
  assert.ok(result);
  assert.deepEqual({ score: result.score, tested: result.tested, passed: result.passed }, { score: 10, tested: 1, passed: 1 });
  assert.ok(result.durationMs >= 0);
});

test("approximate local family mappings receive partial adapter credit", () => {
  const result = benchmarkCatalog("parts", [
    { kind: "part", itemId: "iso10642", data: { id: "iso10642", name: "Countersunk screw" } },
  ]);
  assert.deepEqual(result && { score: result.score, passed: result.passed }, { score: 8.5, passed: 1 });
});

test("part catalog benchmark lowers compatibility for unmapped records", () => {
  const result = benchmarkCatalog("parts", [
    { kind: "part", itemId: "custom_component", data: { id: "custom_component", name: "Custom" } },
  ]);
  assert.deepEqual(result && { score: result.score, passed: result.passed }, { score: 0, passed: 0 });
});

test("material benchmark runs only the local bounded adapter and checks output buffers", () => {
  const result = benchmarkCatalog("materials", [{
    kind: "material",
    itemId: "basic_color",
    data: {
      id: "basic_color",
      name: "Basic color",
      nodes: [
        { id: "color", type: "color", params: { color: "#336699" } },
        { id: "out", type: "output", inputs: { color: { node: "color" } } },
      ],
    },
  }]);
  assert.ok(result);
  assert.deepEqual({ score: result.score, tested: result.tested, passed: result.passed }, { score: 10, tested: 1, passed: 1 });
});

test("material smoke clamps extreme numeric inputs before using the local adapter", () => {
  const result = benchmarkCatalog("materials", [{
    kind: "material",
    itemId: "large_numbers",
    data: {
      id: "large_numbers",
      nodes: [
        { id: "noise", type: "noise", params: { scaleX: Number.MAX_VALUE, octaves: Number.MAX_VALUE } },
        { id: "out", type: "output", inputs: { height: { node: "noise" } } },
      ],
    },
  }]);
  assert.ok(result);
  assert.equal(result.tested, 1);
  assert.equal(result.passed, 1);
});

test("malformed or over-complex external records fail closed without running provider code", () => {
  const invalid = benchmarkCatalog("materials", [{
    kind: "material",
    itemId: "complex",
    data: { id: "complex", nodes: Array.from({ length: 129 }, (_, i) => ({ id: `n${i}`, type: "noise" })) },
  }]);
  assert.deepEqual(invalid && { score: invalid.score, tested: invalid.tested, passed: invalid.passed }, { score: 0, tested: 1, passed: 0 });
  assert.equal(benchmarkCatalog("worlds", [{ kind: "part", itemId: "x", data: {} }]), null);
});
