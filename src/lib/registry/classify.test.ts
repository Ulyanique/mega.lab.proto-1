import assert from "node:assert/strict";
import test from "node:test";
import { classify, classifyFromManifest, classifyWithEvidence } from "./classify";

test("manifest classification uses specific package keywords without executing package scripts", () => {
  const result = classifyFromManifest("unknown-tool", null, {
    name: "sample-lib",
    keywords: ["procedural-materials"],
    scripts: { "postinstall": "throw new Error('must not run')" },
  });

  assert.equal(result.kind, "materials");
  assert.deepEqual(result.capabilities, ["material/1", "tex/1"]);
});

test("manifest classification recognizes exact domain script names", () => {
  const result = classifyFromManifest("generic-project", null, {
    name: "generic-project",
    scripts: { "fx:export": "node scripts/build-fx.mjs" },
  });

  assert.equal(result.kind, "fx");
  assert.deepEqual(result.capabilities, ["fx/1", "graph/1"]);
});

test("manifest classification preserves existing name classification and family metadata", () => {
  const expected = classify("parts.lab.proto-4", "unrelated description");
  const result = classifyFromManifest("parts.lab.proto-4", "unrelated description", {
    keywords: ["game-engine"],
  });

  assert.deepEqual(result, expected);
  assert.equal(result.family, "parts.lab");
  assert.equal(result.iteration, 4);
});

test("classification evidence explains name, manifest, and source decisions", () => {
  const byName = classifyWithEvidence("parts.lab.proto-4", null, null);
  assert.deepEqual(byName.evidence, { method: "name", confidence: "high", signals: ["name rule matched"] });

  const byManifest = classifyWithEvidence("unknown", null, { keywords: ["procmat"] });
  assert.equal(byManifest.evidence.method, "manifest");
  assert.equal(byManifest.evidence.confidence, "high");
  assert.deepEqual(byManifest.evidence.signals, ["keyword: procmat"]);

  const bySource = classifyWithEvidence("unknown", null, null, "src/lib/procmat/library/wood.ts");
  assert.equal(bySource.evidence.method, "source");
  assert.equal(bySource.evidence.confidence, "medium");
  assert.ok(bySource.evidence.signals[0].startsWith("source marker:"));
});

test("static source paths can classify repositories without package manifests", () => {
  const result = classifyFromManifest("unlabeled-project", null, null, "src/lib/procmat/library/wood.ts");
  assert.equal(result.kind, "materials");
  assert.deepEqual(result.capabilities, ["material/1", "tex/1"]);
  assert.equal(classifyFromManifest("unlabeled-project", null, null, "../lib/procmat/graph").kind, "materials");
  assert.equal(classifyFromManifest("unlabeled-project", null, null, "src/engine/presets.ts src/engine/particles.ts").kind, "fx");
});

test("generic or conflicting manifest clues remain unclassified", () => {
  assert.equal(classifyFromManifest("unknown", null, { dependencies: { three: "^0.1.0" } }).kind, "other");
  assert.equal(
    classifyFromManifest("unknown", null, { keywords: ["procedural-materials", "fx-graph"] }).kind,
    "other",
  );
});
