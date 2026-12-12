/** Shared three.js objects with explicit owner counts and deterministic GPU cleanup. */
import * as THREE from "three";
import { toRGBA8 } from "./raster";
import type { MatData, MeshData, Raster } from "./types";

interface CachedGeometry {
  value: THREE.BufferGeometry;
  owners: number;
}
interface TextureUse {
  raster: Raster;
  key: string;
}
interface CachedTexture {
  value: THREE.DataTexture;
  owners: number;
}
interface CachedMaterial {
  value: THREE.MeshStandardMaterial;
  owners: number;
  textures: TextureUse[];
}

const geoCache = new WeakMap<MeshData, CachedGeometry>();
const texCache = new WeakMap<Raster, Map<string, CachedTexture>>();
const matCache = new WeakMap<MatData, CachedMaterial>();

function createGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(m.uv, 2));
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export function meshToGeometry(m: MeshData): THREE.BufferGeometry {
  let cached = geoCache.get(m);
  if (!cached) {
    cached = { value: createGeometry(m), owners: 0 };
    geoCache.set(m, cached);
  }
  return cached.value;
}

export function retainMeshGeometry(m: MeshData): THREE.BufferGeometry {
  const geometry = meshToGeometry(m);
  geoCache.get(m)!.owners++;
  return geometry;
}

/** Release one built-scene lease. */
export function releaseMeshGeometry(m: MeshData) {
  const cached = geoCache.get(m);
  if (!cached || cached.owners === 0) return;
  cached.owners--;
  if (cached.owners === 0) {
    cached.value.dispose();
    geoCache.delete(m);
  }
}

/** Dispose a temporary geometry created only for CPU-side measurements/cloning. */
export function disposeTemporaryGeometry(m: MeshData) {
  const cached = geoCache.get(m);
  if (!cached || cached.owners > 0) return;
  cached.value.dispose();
  geoCache.delete(m);
}

function textureKey(srgb: boolean, tiling: number) {
  return `${srgb ? "s" : "l"}:${tiling}`;
}

function textureEntry(r: Raster, srgb: boolean, tiling: number): [Map<string, CachedTexture>, string, CachedTexture] {
  let per = texCache.get(r);
  if (!per) texCache.set(r, (per = new Map()));
  const key = textureKey(srgb, tiling);
  let cached = per.get(key);
  if (!cached) {
    const data = new Uint8Array(toRGBA8(r).buffer as ArrayBuffer);
    const texture = new THREE.DataTexture(data, r.w, r.h, THREE.RGBAFormat);
    texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.repeat.set(tiling, tiling);
    texture.needsUpdate = true;
    cached = { value: texture, owners: 0 };
    per.set(key, cached);
  }
  return [per, key, cached];
}

function retainTexture(r: Raster, srgb: boolean, tiling: number, textures: TextureUse[]) {
  const [per, key, cached] = textureEntry(r, srgb, tiling);
  cached.owners++;
  textures.push({ raster: r, key });
  return cached.value;
}

function releaseTexture(use: TextureUse) {
  const per = texCache.get(use.raster);
  const cached = per?.get(use.key);
  if (!per || !cached) return;
  cached.owners--;
  if (cached.owners <= 0) {
    cached.value.dispose();
    per.delete(use.key);
    if (per.size === 0) texCache.delete(use.raster);
  }
}

const defaultMaterial = new THREE.MeshStandardMaterial({ color: 0xb9bec6, metalness: 0.65, roughness: 0.38 });

function materialEntry(m: MatData): CachedMaterial {
  let cached = matCache.get(m);
  if (cached) return cached;
  const textures: TextureUse[] = [];
  const map = m.albedo ? retainTexture(m.albedo, true, m.tiling, textures) : null;
  const normalMap = m.normal ? retainTexture(m.normal, false, m.tiling, textures) : null;
  const roughnessMap = m.roughMap ? retainTexture(m.roughMap, false, m.tiling, textures) : null;
  const metalnessMap = m.metalMap ? retainTexture(m.metalMap, false, m.tiling, textures) : null;
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(m.color[0], m.color[1], m.color[2]),
    roughness: m.rough,
    metalness: m.metal,
    map,
    normalMap,
    roughnessMap,
    metalnessMap,
    emissive: new THREE.Color(m.emissive[0], m.emissive[1], m.emissive[2]),
    emissiveIntensity: m.emissiveIntensity,
  });
  if (m.normal) material.normalScale.set(m.normalStrength, m.normalStrength);
  cached = { value: material, owners: 0, textures };
  matCache.set(m, cached);
  return cached;
}

export function retainMaterial(m: MatData | null): THREE.MeshStandardMaterial {
  if (!m) return defaultMaterial;
  const cached = materialEntry(m);
  cached.owners++;
  return cached.value;
}

export function releaseMaterial(m: MatData | null) {
  if (!m) return;
  const cached = matCache.get(m);
  if (!cached) return;
  if (cached.owners > 0) cached.owners--;
  if (cached.owners === 0) {
    cached.value.dispose();
    cached.textures.forEach(releaseTexture);
    matCache.delete(m);
  }
}
