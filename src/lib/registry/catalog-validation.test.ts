import assert from "node:assert/strict";
import test from "node:test";
import seed from "./seed.json";
import { completeSnapshot, parseMaterialIndex, parseMaterialRecord, parsePartRecord, parseTableRecord } from "./catalog-validation";

test("partial source reads are rejected without replacing the prior catalog snapshot", () => {
  assert.deepEqual(completeSnapshot([{ id: "one" }, { id: "two" }]), [{ id: "one" }, { id: "two" }]);
  assert.deepEqual(completeSnapshot([]), []);
  assert.equal(completeSnapshot([{ id: "one" }, null]), null);
});

test("part schema accepts translated names and preserves provider-specific fields", () => {
  const part = parsePartRecord({
    id: "bearing_dgbb",
    kind: "assembly",
    name: { ru: "Подшипник", en: "Bearing" },
    category: "bearing_assy",
    designations: ["ISO 15"],
    components: [{ id: "inner", ref: "bearing_inner" }],
  }, "fallback");
  assert.ok(part);
  assert.equal(part.itemId, "bearing_dgbb");
  assert.equal(part.name, "Bearing");
  assert.equal(part.meta.partKind, "assembly");
  assert.deepEqual(part.data.components, [{ id: "inner", ref: "bearing_inner" }]);
});

test("part schema supports legacy string names and rejects malformed core metadata", () => {
  const part = parsePartRecord({ name: "Legacy part" }, "legacy_part");
  assert.equal(part?.itemId, "legacy_part");
  assert.equal(part?.name, "Legacy part");

  assert.equal(parsePartRecord(null, "fallback"), null);
  assert.equal(parsePartRecord([], "fallback"), null);
  assert.equal(parsePartRecord({ id: "valid", name: 42 }, "fallback"), null);
  assert.equal(parsePartRecord({ id: "valid", designations: ["ISO", 7] }, "fallback"), null);
  assert.equal(parsePartRecord({ id: "" }, "fallback"), null);
  assert.equal(parsePartRecord({ id: "valid" }, "x".repeat(129)), null);
});

test("standard tables require safe IDs and matching row/column widths", () => {
  const table = parseTableRecord({
    id: "hex_bolt",
    title: "Hex bolt dimensions",
    source: "ISO example",
    cols: ["d", "P", "gost"],
    rows: { M8: [8, 1.25, "ГОСТ 7798"], M10: [10, 1.5, "ГОСТ 7798"] },
  }, "fallback");
  assert.ok(table);
  assert.equal(table.itemId, "hex_bolt");
  assert.equal(table.name, "Hex bolt dimensions");
  assert.deepEqual(table.meta, { source: "ISO example", cols: ["d", "P", "gost"], rows: 2 });

  assert.equal(parseTableRecord({ title: "invalid", cols: ["d"], rows: { M8: [8, 1.25] } }, "table"), null);
  assert.equal(parseTableRecord({ id: "../bad", title: "bad", cols: ["d"], rows: { M8: [8] } }, "table"), null);
  assert.equal(parseTableRecord({ id: "bad", title: "bad", cols: ["d", "d"], rows: { M8: [8, 8] } }, "table"), null);
  assert.equal(parseTableRecord({ id: "bad", title: "bad", cols: ["d"], rows: { M8: [Infinity] } }, "table"), null);
});

test("material index validates IDs before they become repository file paths", () => {
  assert.deepEqual(parseMaterialIndex([{ id: "brushed_steel" }, { id: "wood.oak-01" }]), ["brushed_steel", "wood.oak-01"]);
  assert.deepEqual(parseMaterialIndex([]), []);
  assert.equal(parseMaterialIndex({ id: "not-an-array" }), null);
  assert.equal(parseMaterialIndex([{ id: "../secrets" }]), null);
  assert.equal(parseMaterialIndex([{ id: "same" }, { id: "same" }]), null);
  assert.equal(parseMaterialIndex([{ id: 7 }]), null);
});

test("bundled catalog snapshot conforms to the same ingestion schemas", () => {
  const parts = seed.items.filter((item) => item.kind === "part");
  const materials = seed.items.filter((item) => item.kind === "material");
  const tables = seed.items.filter((item) => item.kind === "table");
  assert.equal(parts.filter((item) => parsePartRecord(item.data, item.itemId) !== null).length, parts.length);
  assert.equal(materials.filter((item) => parseMaterialRecord(item.data, item.itemId) !== null).length, materials.length);
  assert.equal(tables.filter((item) => parseTableRecord(item.data, item.itemId) !== null).length, tables.length);
  assert.equal(tables.length, 10);
});

test("material schema requires a bounded graph of typed nodes", () => {
  const material = parseMaterialRecord({
    schema: "procmat/1",
    id: "brushed_steel",
    name: "Brushed steel",
    nodes: [{ id: "noise", type: "noise", params: { seed: 3 } }, { id: "out", type: "output" }],
  }, "fallback");
  assert.ok(material);
  assert.equal(material.itemId, "brushed_steel");
  assert.equal(material.meta.nodes, 2);

  assert.equal(parseMaterialRecord({ nodes: [] }, "fallback"), null);
  assert.equal(parseMaterialRecord({ nodes: [{ id: "noise" }] }, "fallback"), null);
  assert.equal(parseMaterialRecord({ nodes: [{ id: "", type: "noise" }] }, "fallback"), null);
  assert.equal(parseMaterialRecord({}, "fallback"), null);
  assert.equal(parseMaterialRecord({ nodes: [{ id: "out", type: "output" }] }, "x".repeat(129)), null);
});
