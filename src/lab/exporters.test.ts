import assert from "node:assert/strict";
import test from "node:test";
import { exportFileName, meshToOBJ, meshToSTL, sceneToOBJ, sceneToSTL, sceneTriangleCount } from "./exporters";
import type { MeshData, SceneItem } from "./types";

const triangle: MeshData = {
  name: "Треугольник",
  pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  nor: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  uv: new Float32Array([0, 0, 1, 0, 0, 1]),
  idx: new Uint32Array([0, 1, 2]),
};
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const translated: SceneItem = {
  kind: "mesh",
  mesh: triangle,
  mat: null,
  m: [...identity.slice(0, 12), 10, 20, 30, 1],
};

test("binary STL has the declared triangle count, computed face normals, and transformed positions", () => {
  const meshFile = meshToSTL(triangle, "triangle");
  assert.equal(meshFile.byteLength, 84 + 50);
  const meshView = new DataView(meshFile);
  assert.equal(meshView.getUint32(80, true), 1);
  assert.deepEqual(
    [meshView.getFloat32(84, true), meshView.getFloat32(88, true), meshView.getFloat32(92, true)],
    [0, 0, 1],
  );

  const sceneFile = sceneToSTL([translated]);
  const sceneView = new DataView(sceneFile);
  assert.equal(sceneView.getUint32(80, true), 1);
  assert.deepEqual(
    [sceneView.getFloat32(96, true), sceneView.getFloat32(100, true), sceneView.getFloat32(104, true)],
    [10, 20, 30],
  );
});

test("OBJ emits indexed faces, UVs, normals, and safe transliterated names", () => {
  const obj = meshToOBJ(triangle, "Гайка M8");
  assert.match(obj, /^# MEGA·LAB — экспорт сцены/m);
  assert.match(obj, /o gayka-m8/);
  assert.match(obj, /vt 1 0/);
  assert.match(obj, /vn 0 0 1/);
  assert.match(obj, /f 1\/1\/1 2\/2\/2 3\/3\/3/);
  assert.equal(exportFileName("Гайка M8", "obj"), "gayka-m8.obj");
});

test("scene exporters skip non-mesh elements and keep one triangle per mesh", () => {
  const items: SceneItem[] = [
    translated,
    { kind: "light", color: "#ffffff", intensity: 1, m: identity },
    { kind: "fx", fx: { kind: "snow", intensity: 1, size: 2, height: 3, color: "#ffffff" }, m: identity },
  ];
  assert.equal(sceneTriangleCount(items), 1);
  assert.match(sceneToOBJ(items), /v 10 20 30/);
  assert.equal(new DataView(sceneToSTL(items)).getUint32(80, true), 1);
});
