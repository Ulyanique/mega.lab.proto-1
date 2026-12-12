import assert from "node:assert/strict";
import test from "node:test";
import { PRESETS, validLayout } from "./layout";

test("built-in layouts satisfy persistence constraints", () => {
  for (const createLayout of Object.values(PRESETS)) assert.equal(validLayout(createLayout()), true);
});

test("layout validation rejects unsafe panel kinds, invalid active tabs, and duplicate IDs", () => {
  assert.equal(validLayout({ t: "tabs", id: "group", tabs: [{ id: "panel", kind: "constructor" }], active: "panel" }), false);
  assert.equal(validLayout({ t: "tabs", id: "group", tabs: [{ id: "panel", kind: "game" }], active: "missing" }), false);
  assert.equal(validLayout({ t: "tabs", id: "same", tabs: [{ id: "same", kind: "game" }], active: "same" }), false);
});

test("layout validation bounds split ratios, nesting, and panel counts", () => {
  assert.equal(validLayout({ t: "split", id: "split", dir: "row", ratio: Number.NaN, a: PRESETS["Игра"](), b: PRESETS["Реестр"]() }), false);
  assert.equal(validLayout({ t: "tabs", id: "group", tabs: Array.from({ length: 65 }, (_, i) => ({ id: `p${i}`, kind: "game" })), active: "p0" }), false);
});
