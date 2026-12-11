/** Мост «значения лаборатории → three.js». Используется и 3D-панелью, и игрой. */
import * as THREE from "three";
import { createFx, type FxHandle } from "./fx";
import { buildPrimitive } from "./parts";
import { toRGBA8 } from "./raster";
import type { MatData, MeshData, PortType, Raster, SceneItem, Value } from "./types";

const geoCache = new WeakMap<MeshData, THREE.BufferGeometry>();
const texCache = new WeakMap<Raster, Map<string, THREE.DataTexture>>();
const matCache = new WeakMap<MatData, THREE.MeshStandardMaterial>();

export function meshToGeometry(m: MeshData): THREE.BufferGeometry {
  let g = geoCache.get(m);
  if (!g) {
    g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(m.nor, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(m.uv, 2));
    g.setIndex(new THREE.BufferAttribute(m.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    geoCache.set(m, g);
  }
  return g;
}

export function rasterToTexture(r: Raster, srgb: boolean, tiling = 1): THREE.DataTexture {
  let per = texCache.get(r);
  if (!per) texCache.set(r, (per = new Map()));
  const key = srgb ? "s" : "l";
  let t = per.get(key);
  if (!t) {
    const data = new Uint8Array(toRGBA8(r).buffer as ArrayBuffer);
    t = new THREE.DataTexture(data, r.w, r.h, THREE.RGBAFormat);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    per.set(key, t);
  }
  t.repeat.set(tiling, tiling);
  return t;
}

export const defaultMaterial = new THREE.MeshStandardMaterial({ color: 0xb9bec6, metalness: 0.65, roughness: 0.38 });

export function matToThree(m: MatData | null): THREE.MeshStandardMaterial {
  if (!m) return defaultMaterial;
  let mat = matCache.get(m);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(m.color[0], m.color[1], m.color[2]),
      roughness: m.rough,
      metalness: m.metal,
      map: m.albedo ? rasterToTexture(m.albedo, true, m.tiling) : null,
      normalMap: m.normal ? rasterToTexture(m.normal, false, m.tiling) : null,
      roughnessMap: m.roughMap ? rasterToTexture(m.roughMap, false, m.tiling) : null,
      metalnessMap: m.metalMap ? rasterToTexture(m.metalMap, false, m.tiling) : null,
      emissive: new THREE.Color(m.emissive[0], m.emissive[1], m.emissive[2]),
      emissiveIntensity: m.emissiveIntensity,
    });
    if (m.normal) mat.normalScale.set(m.normalStrength, m.normalStrength);
    matCache.set(m, mat);
  } else {
    for (const t of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap]) t?.repeat.set(m.tiling, m.tiling);
  }
  return mat;
}

export interface BuiltScene {
  root: THREE.Group;
  fx: FxHandle[];
  lights: THREE.Light[];
  geos: THREE.BufferGeometry[];
  mats: THREE.Material[];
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
  let triangles = 0;
  for (const it of itemsFor(value, type)) {
    const m4 = new THREE.Matrix4().fromArray(it.m);
    if (it.kind === "mesh") {
      const g = meshToGeometry(it.mesh);
      const mt = matToThree(it.mat);
      geos.push(g);
      mats.push(mt);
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
  return { root, fx, lights, geos, mats, triangles };
}

export function disposeBuilt(b: BuiltScene) {
  b.fx.forEach((f) => f.dispose());
  b.lights.forEach((l) => l.dispose?.());
}
