import assert from "node:assert/strict";
import test from "node:test";
import { calculateScore, type ScoreInput } from "./score-model";

const candidate: ScoreInput = {
  name: "parts.lab.proto-4",
  kind: "parts",
  family: "parts.lab",
  iteration: 4,
  pushedAt: new Date("2026-12-11T00:00:00Z"),
  size: 1_000_000,
  itemCount: 100,
  stack: ["ts", "three", "vite", "rust"],
  ignored: false,
};

test("adapter benchmark contributes ten points while preserving the 100-point scale", () => {
  const result = calculateScore(candidate, 4, candidate.pushedAt!.getTime(), {
    score: 8,
    tested: 10,
    passed: 8,
    durationMs: 24.6,
  });
  assert.equal(result.parts.benchmark, 8);
  assert.equal(result.parts.benchmarkTested, 10);
  assert.equal(result.parts.benchmarkPassed, 8);
  assert.equal(result.parts.benchmarkMs, 24.6);
  assert.equal(result.score, 98);
});

test("providers without applicable catalog data keep the legacy score", () => {
  const result = calculateScore(candidate, 4, candidate.pushedAt!.getTime(), null);
  assert.equal(result.score, 100);
  assert.equal("benchmark" in result.parts, false);
});
