/** Мост «значения лаборатории → three.js». Используется и 3D-панелью, и игрой. */
import * as THREE from "three";
import { createFx, type FxHandle } from "./fx";
import { buildPrimitive } from "./parts";
import { retainMaterial, releaseMaterial, retainMeshGeometry, releaseMeshGeometry } from "./three-cache";
import type { MatData, MeshData, PortType, Raster, SceneItem, Value } from "./types";

export { disposeTemporaryGeometry, meshToGeometry, releaseMaterial, releaseMeshGeometry, retainMaterial } from "./three-cache";

export interface BuiltScene {
  root: THREE.Group;
  fx: FxHandle[];
  lights: THREE.Light[];
  geos: THREE.BufferGeometry[];
  mats: THREE.Material[];
  /** Input objects whose cache leases this scene owns until disposeBuilt. */
  meshRefs: MeshData[];
  materialRefs: MatData[];
  disposed: boolean;
  triangles: number;
}

function itemsFor(value: Value | undefined, type: PortType | undefined): SceneItem[] {
  if (value === undefined) return [];
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  if (type === "scene" && Array.isArray(value)) return value;
  if (type === "mesh") return [{ kind: "mesh", mesh: value as MeshData, mat: null, m: I }];
  if (type === "mat") return [{ kind: "mesh", mesh: sphereCache(), mat: value as MatData, m: I }];
  if (type === "tex") {
    const r = value as Raster;
    const mat: MatData = {
      albedo: r.c === 3 ? r : { ...r, c: 3, data: expand(r) },
      color: [1, 1, 1], normal: null, roughMap: null, metalMap: null, height: null,
      rough: 0.9, metal: 0, emissive: [0, 0, 0], emissiveIntensity: 0, tiling: 1, normalStrength: 1,
    };
    return [{ kind: "mesh", mesh: buildPrimitive(5, 100, 1, 100), mat, m: I }];
  }
  return [];
}

function expand(r: Raster) {
  const d = new Float32Array(r.w * r.h * 3);
  for (let i = 0; i < r.w * r.h; i++) d[i * 3] = d[i * 3 + 1] = d[i * 3 + 2] = r.data[i];
  return d;
}

let sph: MeshData | null = null;
const sphereCache = () => (sph ??= buildPrimitive(1, 100, 100, 100));

export function buildScene(value: Value | undefined, type: PortType | undefined): BuiltScene {
  const root = new THREE.Group();
  const fx: FxHandle[] = [];
  const lights: THREE.Light[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const meshRefs: MeshData[] = [];
  const materialRefs: MatData[] = [];
  let triangles = 0;
  for (const it of itemsFor(value, type)) {
    const m4 = new THREE.Matrix4().fromArray(it.m);
    if (it.kind === "mesh") {
      const g = retainMeshGeometry(it.mesh);
      const mt = retainMaterial(it.mat);
      geos.push(g);
      mats.push(mt);
      meshRefs.push(it.mesh);
      if (it.mat) materialRefs.push(it.mat);
      const mesh = new THREE.Mesh(g, mt);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(m4);
      triangles += it.mesh.idx.length / 3;
      root.add(mesh);
    } else if (it.kind === "fx") {
      const h = createFx(it.fx);
      h.object.matrixAutoUpdate = false;
      h.object.matrix.copy(m4);
      fx.push(h);
      root.add(h.object);
    } else {
      const l = new THREE.PointLight(new THREE.Color(it.color), it.intensity * 2000, 0, 2);
      l.matrixAutoUpdate = false;
      l.matrix.copy(m4);
      lights.push(l);
      root.add(l);
    }
  }
  return { root, fx, lights, geos, mats, meshRefs, materialRefs, disposed: false, triangles };
}

/** Release a built scene's shared GPU resources exactly once after it leaves its renderer. */
export function disposeBuilt(b: BuiltScene) {
  if (b.disposed) return;
  b.disposed = true;
  b.root.removeFromParent();
  b.root.clear();
  b.fx.forEach((f) => f.dispose());
  b.lights.forEach((l) => l.dispose?.());
  b.meshRefs.forEach(releaseMeshGeometry);
  b.materialRefs.forEach(releaseMaterial);
}
