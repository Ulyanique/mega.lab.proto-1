/** Общие типы лаборатории — это и есть «контракты» (см. contracts.ts). */

export type PortType = "tex" | "mat" | "mesh" | "scene" | "num";

/** tex/1 — растр float32, бесшовный в [0,1)². c=1 — скаляр/высота, c=3 — цвет. */
export interface Raster {
  w: number;
  h: number;
  c: 1 | 3;
  data: Float32Array;
}

/** mesh/1 — индексированные треугольники. */
export interface MeshData {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  idx: Uint32Array;
  name?: string;
}

/** material/1 — набор PBR-карт. */
export interface MatData {
  name?: string;
  albedo: Raster | null;
  color: [number, number, number];
  normal: Raster | null;
  roughMap: Raster | null;
  metalMap: Raster | null;
  height: Raster | null;
  rough: number;
  metal: number;
  emissive: [number, number, number];
  emissiveIntensity: number;
  tiling: number;
  normalStrength: number;
}

export type FxKind = "fire" | "smoke" | "snow" | "rain" | "sparks";

export interface FxSpec {
  kind: FxKind;
  intensity: number;
  size: number;
  height: number;
  color: string;
}

/** scene/1 — плоский список элементов с матрицей (column-major, как THREE.Matrix4). */
export type SceneItem =
  | { kind: "mesh"; mesh: MeshData; mat: MatData | null; m: number[] }
  | { kind: "fx"; fx: FxSpec; m: number[] }
  | { kind: "light"; color: string; intensity: number; m: number[] };

export type Value = Raster | MatData | MeshData | SceneItem[] | number;

/* ----------------------- граф (graph/1) ----------------------- */

export type ParamValue = number | string | boolean;

export interface GNode {
  id: string;
  type: string;
  x: number;
  y: number;
  params: Record<string, ParamValue>;
}

export interface GEdge {
  id: string;
  from: string;
  to: string;
  toPort: string;
}

export interface Graph {
  schema: "lab.graph/1";
  nodes: GNode[];
  edges: GEdge[];
}

/* ----------------------- mat4 ----------------------- */

export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mul4(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

/** Позиция, поворот (градусы, порядок XYZ), масштаб → матрица. */
export function trs(p: number[], rDeg: number[], s: number[]): number[] {
  const [rx, ry, rz] = rDeg.map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // R = Rz * Ry * Rx (как THREE Euler XYZ)
  const r00 = cy * cz, r01 = -cy * sz, r02 = sy;
  const r10 = sx * sy * cz + cx * sz, r11 = -sx * sy * sz + cx * cz, r12 = -sx * cy;
  const r20 = -cx * sy * cz + sx * sz, r21 = cx * sy * sz + sx * cz, r22 = cx * cy;
  return [
    r00 * s[0], r10 * s[0], r20 * s[0], 0,
    r01 * s[1], r11 * s[1], r21 * s[1], 0,
    r02 * s[2], r12 * s[2], r22 * s[2], 0,
    p[0], p[1], p[2], 1,
  ];
}
