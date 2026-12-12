import assert from "node:assert/strict";
import test from "node:test";
import { buildScene, disposeBuilt } from "./bridge";
import type { MatData, MeshData, Raster, SceneItem } from "./types";

const mesh: MeshData = {
  pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  nor: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  uv: new Float32Array([0, 0, 1, 0, 0, 1]),
  idx: new Uint32Array([0, 1, 2]),
};
const raster: Raster = { w: 1, h: 1, c: 3, data: new Float32Array([0.5, 0.25, 0.75]) };
const material: MatData = {
  albedo: raster,
  color: [1, 1, 1],
  normal: null,
  roughMap: null,
  metalMap: null,
  height: null,
  rough: 0.5,
  metal: 0,
  emissive: [0, 0, 0],
  emissiveIntensity: 0,
  tiling: 1,
  normalStrength: 1,
};
const item = (mat: MatData): SceneItem => ({
  kind: "mesh",
  mesh,
  mat,
  m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
});

test("shared geometry, material, and texture are disposed after the final scene lease", () => {
  const first = buildScene([item(material)], "scene");
  const second = buildScene([item(material)], "scene");
  assert.equal(first.geos[0], second.geos[0]);
  assert.equal(first.mats[0], second.mats[0]);

  const geometry = first.geos[0];
  const threeMaterial = first.mats[0];
  const texture = (threeMaterial as import("three").MeshStandardMaterial).map!;
  let geometryDisposed = 0;
  let materialDisposed = 0;
  let textureDisposed = 0;
  geometry.addEventListener("dispose", () => geometryDisposed++);
  threeMaterial.addEventListener("dispose", () => materialDisposed++);
  texture.addEventListener("dispose", () => textureDisposed++);

  disposeBuilt(first);
  assert.equal(geometryDisposed, 0);
  assert.equal(materialDisposed, 0);
  assert.equal(textureDisposed, 0);
  disposeBuilt(first);
  assert.equal(geometryDisposed, 0, "dispose is idempotent");

  disposeBuilt(second);
  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
  assert.equal(textureDisposed, 1);
});

test("raster texture cache separates tilings and releases each variant independently", () => {
  const first = buildScene([item({ ...material, tiling: 2 })], "scene");
  const second = buildScene([item({ ...material, tiling: 4 })], "scene");
  const firstMap = (first.mats[0] as import("three").MeshStandardMaterial).map!;
  const secondMap = (second.mats[0] as import("three").MeshStandardMaterial).map!;
  assert.notEqual(firstMap, secondMap);

  let firstDisposed = 0;
  let secondDisposed = 0;
  firstMap.addEventListener("dispose", () => firstDisposed++);
  secondMap.addEventListener("dispose", () => secondDisposed++);
  disposeBuilt(first);
  assert.equal(firstDisposed, 1);
  assert.equal(secondDisposed, 0);
  disposeBuilt(second);
  assert.equal(secondDisposed, 1);
});
