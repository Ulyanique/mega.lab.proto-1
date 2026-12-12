import assert from "node:assert/strict";
import test from "node:test";
import { extractStaticImports, MAX_SOURCE_FILE_BYTES, MAX_SOURCE_FILES_PER_REPO, selectSourcePaths } from "./source-analysis";

test("static import scanner extracts imports and re-exports but ignores inert text", () => {
  const source = [
    "// import 'comment-only';",
    'const sample = "import \'string-only\'";',
    "const template = `import 'template-only'`;",
    "import React from 'react';",
    "import {",
    "  buildGraph,",
    "  type Graph,",
    '} from "./engine/graph";',
    "export * from '../lib/procmat';",
    "const lazy = import('./dynamic-module');",
    "const meta = import.meta.url;",
  ].join("\n");
  assert.deepEqual(extractStaticImports(source), ["react", "./engine/graph", "../lib/procmat"]);
});

test("source selector applies deterministic file, path, size, and count bounds", () => {
  const entries = [
    { path: "README.md", type: "blob", size: 3 },
    { path: "src/main.ts", type: "blob", size: 10 },
    { path: "src/main.test.ts", type: "blob", size: 10 },
    { path: "node_modules/pkg/index.ts", type: "blob", size: 10 },
    { path: "src/huge.ts", type: "blob", size: MAX_SOURCE_FILE_BYTES + 1 },
    { path: "../outside.ts", type: "blob", size: 10 },
    ...Array.from({ length: MAX_SOURCE_FILES_PER_REPO + 2 }, (_, i) => ({
      path: `src/module-${i}.ts`,
      type: "blob",
      size: 10,
    })),
  ];
  const result = selectSourcePaths(entries);
  assert.equal(result.length, MAX_SOURCE_FILES_PER_REPO);
  assert.ok(result.includes("src/main.ts"));
  assert.ok(!result.includes("README.md"));
  assert.ok(!result.includes("src/main.test.ts"));
  assert.ok(!result.includes("../outside.ts"));
});
