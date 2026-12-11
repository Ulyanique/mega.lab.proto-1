import * as THREE from "three";
import type { FxKind, FxSpec } from "./types";

const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uSize, uHeight, uKind, uPx, uSpeed;
varying vec3 vCol;
varying float vAlpha;
void main(){
  float k = uKind;
  float life = fract(uTime * uSpeed * (0.55 + aSeed.w * 0.6) + aSeed.x);
  vec3 p; float size; vec3 col; float alpha;
  float a = aSeed.y * 6.2831853;
  if (k < 0.5) { // fire
    float r = sqrt(aSeed.z) * uSize * (1.0 - life * 0.75);
    p = vec3(cos(a) * r, life * uHeight, sin(a) * r);
    p.x += sin(uTime * 3.1 + aSeed.y * 40.0 + life * 7.0) * uSize * 0.22 * life;
    p.z += cos(uTime * 2.6 + aSeed.z * 40.0 + life * 6.0) * uSize * 0.22 * life;
    size = (1.0 - life * 0.85) * uSize * (1.1 + aSeed.w);
    col = mix(vec3(1.0, 0.92, 0.45), vec3(1.0, 0.32, 0.04), smoothstep(0.0, 0.55, life));
    col = mix(col, vec3(0.25, 0.04, 0.02), smoothstep(0.55, 1.0, life));
    alpha = smoothstep(0.0, 0.08, life) * (1.0 - life) * 0.55;
  } else if (k < 1.5) { // smoke
    float r = sqrt(aSeed.z) * uSize * 0.5;
    p = vec3(cos(a) * r, life * uHeight, sin(a) * r);
    p.x += sin(uTime * 0.7 + aSeed.y * 30.0 + life * 3.0) * uSize * 0.8 * life;
    p.z += cos(uTime * 0.6 + aSeed.z * 30.0 + life * 3.0) * uSize * 0.8 * life;
    size = uSize * (0.8 + life * 3.2);
    col = vec3(0.32 + life * 0.18);
    alpha = smoothstep(0.0, 0.15, life) * (1.0 - life) * 0.22;
  } else if (k < 2.5) { // snow
    float fall = fract(uTime * uSpeed * 0.07 * (0.6 + aSeed.w * 0.7) + aSeed.x);
    p = vec3((aSeed.y * 2.0 - 1.0) * uSize + sin(uTime * 0.8 + aSeed.z * 50.0) * 0.9, (1.0 - fall) * uHeight, (aSeed.z * 2.0 - 1.0) * uSize + cos(uTime * 0.6 + aSeed.y * 50.0) * 0.9);
    size = 0.08 * (0.6 + aSeed.w) * (uSize * 0.05 + 1.0);
    col = vec3(0.95, 0.97, 1.0);
    alpha = 0.9 * smoothstep(0.0, 0.05, fall) * smoothstep(1.0, 0.92, fall);
  } else if (k < 3.5) { // rain
    float fall = fract(uTime * uSpeed * 0.9 * (0.8 + aSeed.w * 0.4) + aSeed.x);
    p = vec3((aSeed.y * 2.0 - 1.0) * uSize, (1.0 - fall) * uHeight, (aSeed.z * 2.0 - 1.0) * uSize);
    size = 0.05 * (uSize * 0.03 + 1.0);
    col = vec3(0.6, 0.72, 0.9);
    alpha = 0.55;
  } else { // sparks
    float t = life;
    float sp = 0.35 + aSeed.z * 0.65;
    p = vec3(cos(a) * sp * uSize * t * 1.4, uHeight * (t * 1.6 - t * t * 1.5) * (0.4 + aSeed.w * 0.8), sin(a) * sp * uSize * t * 1.4);
    size = (1.0 - t) * uSize * 0.18 + 0.05;
    col = mix(vec3(1.0, 0.85, 0.4), vec3(1.0, 0.25, 0.05), t);
    alpha = (1.0 - t);
  }
  vCol = col; vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, size * uPx / max(0.1, -mv.z));
}`;

const FRAG = /* glsl */ `
varying vec3 vCol;
varying float vAlpha;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.05, d) * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vCol, a);
}`;

const KIND_INDEX: Record<FxKind, number> = { fire: 0, smoke: 1, snow: 2, rain: 3, sparks: 4 };
const BASE_COUNT: Record<FxKind, number> = { fire: 500, smoke: 260, snow: 3500, rain: 4500, sparks: 220 };

export interface FxHandle {
  object: THREE.Points;
  update: (t: number) => void;
  dispose: () => void;
}

export function createFx(spec: FxSpec): FxHandle {
  const count = Math.round(BASE_COUNT[spec.kind] * spec.intensity);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, spec.height / 2, 0), Math.max(spec.size, spec.height) * 2 + 10);
  const additive = spec.kind === "fire" || spec.kind === "sparks";
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: spec.size },
      uHeight: { value: spec.height },
      uKind: { value: KIND_INDEX[spec.kind] },
      uPx: { value: 600 },
      uSpeed: { value: spec.kind === "smoke" ? 0.3 : spec.kind === "snow" ? 1 : 0.9 },
    },
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.onBeforeRender = (renderer, _s, camera) => {
    const cam = camera as THREE.PerspectiveCamera;
    const h = renderer.domElement.height;
    mat.uniforms.uPx.value = h / (2 * Math.tan(((cam.fov ?? 60) * Math.PI) / 360));
  };
  return {
    object: pts,
    update: (t) => {
      mat.uniforms.uTime.value = t;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
