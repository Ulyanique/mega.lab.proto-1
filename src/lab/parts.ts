/**
 * Нативный генератор ISO-деталей (контракт part/1 → mesh/1).
 * Единицы — миллиметры, ось детали — Y (голова сверху, стержень вниз).
 * Размеры берутся из таблиц каталога parts.lab.proto-4 (крепёж, dgbb, dowel_pin, key_parallel, thrust_ball) с локальной проверкой.
 */
import type { MeshData } from "./types";

const TAU = Math.PI * 2;
type P2 = [number, number];

class MB {
  pos: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  vert(x: number, y: number, z: number, u = 0, v = 0) {
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }
  finish(name: string): MeshData {
    const n = this.pos.length / 3;
    const nor = new Float32Array(n * 3);
    const p = this.pos;
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = this.idx[i] * 3, b = this.idx[i + 1] * 3, c = this.idx[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        nor[k] += nx;
        nor[k + 1] += ny;
        nor[k + 2] += nz;
      }
    }
    for (let i = 0; i < n; i++) {
      const x = nor[i * 3], y = nor[i * 3 + 1], z = nor[i * 3 + 2];
      const l = Math.hypot(x, y, z) || 1;
      nor[i * 3] = x / l;
      nor[i * 3 + 1] = y / l;
      nor[i * 3 + 2] = z / l;
    }
    return { pos: new Float32Array(this.pos), nor, uv: new Float32Array(this.uv), idx: new Uint32Array(this.idx), name };
  }
}

/** Тело вращения. Профиль (r, y[, острый угол]) — материал слева по ходу обхода. */
function lathe(mb: MB, prof: [number, number, boolean?][], seg: number, off: [number, number, number] = [0, 0, 0]) {
  const pts: P2[] = [];
  for (const p of prof) {
    pts.push([p[0], p[1]]);
    if (p[2]) pts.push([p[0], p[1]]);
  }
  const rows: number[][] = [];
  for (let k = 0; k < pts.length; k++) {
    const row: number[] = [];
    for (let i = 0; i < seg; i++) {
      const t = (i / seg) * TAU;
      row.push(mb.vert(off[0] + pts[k][0] * Math.cos(t), off[1] + pts[k][1], off[2] + pts[k][0] * Math.sin(t), i / seg, k / Math.max(1, pts.length - 1)));
    }
    rows.push(row);
  }
  for (let k = 0; k < pts.length - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const i1 = (i + 1) % seg;
      const a = rows[k][i], b = rows[k][i1], c = rows[k + 1][i1], d = rows[k + 1][i];
      mb.tri(a, d, c);
      mb.tri(a, c, b);
    }
  }
}

function hexR(t: number, a: number) {
  const s = Math.PI / 3;
  const phi = (((t % s) + s) % s) - s / 2;
  return a / Math.cos(phi);
}

const N = 96;

function ringPts(rf: (t: number) => number): P2[] {
  const o: P2[] = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * TAU;
    const r = rf(t);
    o.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  return o;
}

/** Кольцевая крышка между двумя контурами одинаковой длины. */
function annulus(mb: MB, outer: P2[], inner: P2[], y: number, up: boolean) {
  const n = outer.length;
  const o = outer.map((p) => mb.vert(p[0], y, p[1]));
  const ii = inner.map((p) => mb.vert(p[0], y, p[1]));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (up) {
      mb.tri(o[i], ii[i], ii[j]);
      mb.tri(o[i], ii[j], o[j]);
    } else {
      mb.tri(o[i], ii[j], ii[i]);
      mb.tri(o[i], o[j], ii[j]);
    }
  }
}

/** Лента между двумя контурами на разных высотах (A ниже B). */
function band(mb: MB, A: P2[], yA: number, B: P2[], yB: number) {
  const n = A.length;
  const a = A.map((p) => mb.vert(p[0], yA, p[1]));
  const b = B.map((p) => mb.vert(p[0], yB, p[1]));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    mb.tri(a[i], b[i], b[j]);
    mb.tri(a[i], b[j], a[j]);
  }
}

function hexWalls(mb: MB, a: number, y0: number, y1: number, inward: boolean) {
  const R = a / Math.cos(Math.PI / 6);
  for (let k = 0; k < 6; k++) {
    const t0 = (k * Math.PI) / 3, t1 = ((k + 1) * Math.PI) / 3;
    const A = mb.vert(R * Math.cos(t0), y0, R * Math.sin(t0));
    const B = mb.vert(R * Math.cos(t1), y0, R * Math.sin(t1));
    const C = mb.vert(R * Math.cos(t1), y1, R * Math.sin(t1));
    const D = mb.vert(R * Math.cos(t0), y1, R * Math.sin(t0));
    if (!inward) {
      mb.tri(A, D, C);
      mb.tri(A, C, B);
    } else {
      mb.tri(A, C, D);
      mb.tri(A, B, C);
    }
  }
}

type RadFn = (t: number, y: number) => number;

function hexPrism(
  mb: MB,
  o: { a: number; y0: number; y1: number; chamfer?: number; both?: boolean; bore?: RadFn },
) {
  const { a, y0, y1 } = o;
  const c = o.chamfer ?? 0;
  const rc = a * 1.03;
  const clipped = ringPts((t) => Math.min(hexR(t, a), rc));
  const hexRing = ringPts((t) => hexR(t, a));
  const cb = o.both ? c : 0;
  hexWalls(mb, a, y0 + cb, y1 - c, false);
  const zero: P2[] = hexRing.map(() => [0, 0]);
  const boreAt = (y: number): P2[] =>
    o.bore ? ringPts((t) => o.bore!(t, y)) : zero;
  if (c > 0) {
    band(mb, hexRing, y1 - c, clipped, y1);
  }
  annulus(mb, c > 0 ? clipped : hexRing, boreAt(y1), y1, true);
  if (cb > 0) {
    band(mb, clipped, y0, hexRing, y0 + cb);
  }
  annulus(mb, cb > 0 ? clipped : hexRing, boreAt(y0), y0, false);
}

function threadSurface(mb: MB, y0: number, y1: number, rad: RadFn, rows: number, inward: boolean) {
  const nt = 56;
  const grid: number[][] = [];
  for (let j = 0; j <= rows; j++) {
    const y = y0 + ((y1 - y0) * j) / rows;
    const row: number[] = [];
    for (let i = 0; i < nt; i++) {
      const t = (i / nt) * TAU;
      const r = rad(t, y);
      row.push(mb.vert(r * Math.cos(t), y, r * Math.sin(t), i / nt, j / rows));
    }
    grid.push(row);
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < nt; i++) {
      const i1 = (i + 1) % nt;
      const a = grid[j][i], b = grid[j][i1], c = grid[j + 1][i1], d = grid[j + 1][i];
      if (!inward) {
        mb.tri(a, d, c);
        mb.tri(a, c, b);
      } else {
        mb.tri(a, c, d);
        mb.tri(a, b, c);
      }
    }
  }
}

function threadFn(rMaj: number, P: number, yTip: number | null, internal: boolean): RadFn {
  const rMin = rMaj - 0.65 * P;
  return (t, y) => {
    const ph = (((y / P - t / TAU) % 1) + 1) % 1;
    const tri = ph < 0.5 ? ph * 2 : 2 - ph * 2;
    const k = Math.min(1, Math.max(0, tri * 1.6 - 0.3));
    let r = internal ? rMin + (rMaj + 0.02 - rMin) * (1 - k) : rMin + (rMaj - rMin) * k;
    if (yTip !== null) r = Math.min(r, rMin * 0.88 + Math.max(0, y - yTip) * 1.0);
    return r;
  };
}

function rowsFor(len: number, P: number) {
  return Math.max(2, Math.ceil((len / P) * 9));
}

/* ----------------------------- таблицы ----------------------------- */

interface Sz {
  n: string; d: number; P: number; s: number; k: number; m: number; dk: number; ks: number; sk: number;
  w: [number, number, number];
}

export interface PartStandardOverrides {
  size?: Partial<Sz>;
  bearing?: { n: string; d: number; D: number; B: number };
  dowelPin?: { d: number; chamfer: number; minLength: number; maxLength: number };
  keyParallel?: { b: number; h: number; chamfer: number; dmin: number; dmax: number; t1: number; t2: number; minLength: number; maxLength: number };
  thrustBearing?: { n: string; d: number; D: number; T: number; rs: number };
}
export const SIZES: Sz[] = [
  { n: "M3", d: 3, P: 0.5, s: 5.5, k: 2, m: 2.4, dk: 5.5, ks: 3, sk: 2.5, w: [3.2, 7, 0.5] },
  { n: "M4", d: 4, P: 0.7, s: 7, k: 2.8, m: 3.2, dk: 7, ks: 4, sk: 3, w: [4.3, 9, 0.8] },
  { n: "M5", d: 5, P: 0.8, s: 8, k: 3.5, m: 4.7, dk: 8.5, ks: 5, sk: 4, w: [5.3, 10, 1] },
  { n: "M6", d: 6, P: 1, s: 10, k: 4, m: 5.2, dk: 10, ks: 6, sk: 5, w: [6.4, 12, 1.6] },
  { n: "M8", d: 8, P: 1.25, s: 13, k: 5.3, m: 6.8, dk: 13, ks: 8, sk: 6, w: [8.4, 16, 1.6] },
  { n: "M10", d: 10, P: 1.5, s: 16, k: 6.4, m: 8.4, dk: 16, ks: 10, sk: 8, w: [10.5, 20, 2] },
  { n: "M12", d: 12, P: 1.75, s: 18, k: 7.5, m: 10.8, dk: 18, ks: 12, sk: 10, w: [13, 24, 2.5] },
  { n: "M16", d: 16, P: 2, s: 24, k: 10, m: 14.8, dk: 24, ks: 16, sk: 14, w: [17, 30, 3] },
  { n: "M20", d: 20, P: 2.5, s: 30, k: 12.5, m: 18, dk: 30, ks: 20, sk: 17, w: [21, 37, 3] },
  { n: "M24", d: 24, P: 3, s: 36, k: 15, m: 21.5, dk: 36, ks: 24, sk: 19, w: [25, 44, 4] },
];

export const BEARINGS: { n: string; d: number; D: number; B: number }[] = [
  { n: "6000", d: 10, D: 26, B: 8 },
  { n: "6002", d: 15, D: 32, B: 9 },
  { n: "6004", d: 20, D: 42, B: 12 },
  { n: "6006", d: 30, D: 55, B: 13 },
  { n: "6200", d: 10, D: 30, B: 9 },
  { n: "6202", d: 15, D: 35, B: 11 },
  { n: "6204", d: 20, D: 47, B: 14 },
  { n: "6206", d: 30, D: 62, B: 16 },
  { n: "6208", d: 40, D: 80, B: 18 },
  { n: "6301", d: 12, D: 37, B: 12 },
  { n: "6304", d: 20, D: 52, B: 15 },
  { n: "6306", d: 30, D: 72, B: 19 },
];

export const THRUST_BEARING_SIZES = ["51100", "51101", "51102", "51103", "51104", "51105", "51106", "51107", "51108", "51109", "51110", "51200", "51201", "51202", "51203", "51204", "51205", "51206", "51207", "51208", "51209", "51210"];

export const GEAR_MODULES = [0.5, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5];

export const KEY_SIZES = ["2×2", "3×3", "4×4", "5×5", "6×6", "8×7", "10×8", "12×8", "14×9", "16×10", "18×11", "20×12", "22×14", "25×14", "28×16"];

export const PART_FAMILIES = [
  "ISO 4014 · болт, шестигранная головка",
  "ISO 4017 · болт, резьба до головки",
  "ISO 4032 · гайка шестигранная",
  "ISO 7089 · шайба",
  "ISO 4762 · винт с цилиндрической головкой",
  "ISO 15 · подшипник 6xxx",
  "ISO 53 · цилиндрическое зубчатое колесо",
  "Пружина сжатия",
  "O-ring",
  "Штифт цилиндрический ISO 2338",
  "Шпонка призматическая ISO 773",
  "Подшипник упорный ISO 104",
];

/** Соответствие id из каталога репозиториев нативному генератору. */
export function nativeFamilyFor(id: string): { family: number; exact: boolean } | null {
  const s = id.toLowerCase();
  if (/iso4014|din931/.test(s)) return { family: 0, exact: true };
  if (/iso4017|din933/.test(s)) return { family: 1, exact: true };
  if (/iso4032|iso4033|iso4035/.test(s)) return { family: 2, exact: /4032/.test(s) };
  if (/iso7089|iso7090|iso7093|din125/.test(s)) return { family: 3, exact: /7089/.test(s) };
  if (/iso4762|din912/.test(s)) return { family: 4, exact: true };
  if (/iso7380|iso10642|din7991|iso7040/.test(s)) return { family: /7040/.test(s) ? 2 : 4, exact: false };
  const bearingSubpart = /(?:^|[_./-])(?:cage|ring|seal|shield|inner|outer|nu)(?:$|[_./-])/.test(s);
  if (/iso15|dgbb|brg_6000|bearing_dgbb/.test(s) && !bearingSubpart) return { family: 5, exact: true };
  if (/gear|iso53|iso54/.test(s)) return { family: 6, exact: true };
  if (/spring/.test(s)) return { family: 7, exact: true };
  if (/dowel_pin|iso2338|din7/.test(s)) return { family: 9, exact: true };
  if (/key_parallel|iso773|din6885/.test(s)) return { family: 10, exact: true };
  if (/bearing_thrust|thrust_ball/.test(s)) return { family: 11, exact: true };
  if (/oring|o_ring/.test(s)) return { family: 8, exact: true };
  return null;
}

/* ----------------------------- детали ----------------------------- */

export interface PartParams {
  family: number;
  size: number;
  length: number;
  bearing: number;
  teeth: number;
  module: number;
  width: number;
}

export function buildPart(p: PartParams, standards: PartStandardOverrides = {}): MeshData {
  const baseSize = SIZES[Math.max(0, Math.min(SIZES.length - 1, Math.round(p.size)))];
  const sz: Sz = { ...baseSize, ...standards.size, w: standards.size?.w ?? baseSize.w };
  switch (Math.round(p.family)) {
    case 0:
      return hexBolt(sz, p.length, false);
    case 1:
      return hexBolt(sz, p.length, true);
    case 2:
      return hexNut(sz);
    case 3:
      return washer(sz);
    case 4:
      return socketScrew(sz, p.length);
    case 5:
      return bearing(standards.bearing ?? BEARINGS[Math.max(0, Math.min(BEARINGS.length - 1, Math.round(p.bearing)))]);
    case 6:
      return spurGear(GEAR_MODULES[Math.max(0, Math.min(GEAR_MODULES.length - 1, Math.round(p.module)))], Math.round(p.teeth), p.width);
    case 7:
      return spring(sz.d * 1.5, Math.max(0.5, sz.d * 0.12), 8, p.length);
    case 9: {
      const pin = standards.dowelPin ?? { d: sz.d, chamfer: Math.min(0.5, sz.d * 0.08), minLength: sz.d, maxLength: 200 };
      return dowelPin(pin.d, p.length, pin.chamfer, pin.minLength, pin.maxLength);
    }
    case 10: {
      const keySize = KEY_SIZES[Math.max(0, Math.min(KEY_SIZES.length - 1, Math.round(p.size)))];
      const [defaultB, defaultH] = keySize.split("×").map(Number);
      const key = standards.keyParallel ?? {
        b: defaultB, h: defaultH, chamfer: 0.2, dmin: 0, dmax: 500, t1: defaultH / 2, t2: defaultH / 2, minLength: 5, maxLength: 200,
      };
      return parallelKey(keySize, key, p.length);
    }
    case 11:
      return thrustBearing(standards.thrustBearing ?? { n: "51104", d: 20, D: 35, T: 10, rs: 0.3 });
    default:
      return oring(sz.d * 2, Math.max(1.5, sz.d * 0.2));
  }
}

function shank(mb: MB, r: number, P: number, l: number, threadLen: number) {
  const plain = l - threadLen;
  if (plain > 0.01) lathe(mb, [[r, -plain], [r, 0]], 40);
  const yEnd = -plain;
  const yTip = -l;
  threadSurface(mb, yTip, yEnd, threadFn(r, P, yTip, false), rowsFor(threadLen, P), false);
  const tipR = threadFn(r, P, yTip, false);
  annulus(mb, ringPts((t) => tipR(t, yTip)), ringPts(() => 0), yTip, false);
}

function hexBolt(sz: Sz, l: number, full: boolean): MeshData {
  const mb = new MB();
  const len = Math.max(sz.d, l);
  const b = full ? len : Math.min(len, 2 * sz.d + 6);
  hexPrism(mb, { a: sz.s / 2, y0: 0, y1: sz.k, chamfer: sz.s * 0.09 });
  shank(mb, sz.d / 2, sz.P, len, b);
  return mb.finish(`${full ? "ISO 4017" : "ISO 4014"} ${sz.n}×${Math.round(len)}`);
}

function hexNut(sz: Sz): MeshData {
  const mb = new MB();
  const bore = threadFn(sz.d / 2, sz.P, null, true);
  hexPrism(mb, { a: sz.s / 2, y0: 0, y1: sz.m, chamfer: sz.s * 0.07, both: true, bore });
  threadSurface(mb, 0, sz.m, bore, rowsFor(sz.m, sz.P), true);
  return mb.finish(`ISO 4032 ${sz.n}`);
}

function washer(sz: Sz): MeshData {
  const mb = new MB();
  const [d1, D, h] = sz.w;
  lathe(mb, [[d1 / 2, 0], [D / 2, 0, true], [D / 2, h, true], [d1 / 2, h, true], [d1 / 2, 0]], 64);
  return mb.finish(`ISO 7089 ${sz.n}`);
}

function socketScrew(sz: Sz, l: number): MeshData {
  const mb = new MB();
  const len = Math.max(sz.d, l);
  const R = sz.dk / 2;
  const k = sz.ks;
  const c = Math.min(0.6, k * 0.06);
  lathe(mb, [[0, 0], [R, 0, true], [R, k - c * 2, false], [R - c, k, true]], 64);
  const sock = ringPts((t) => hexR(t, sz.sk / 2));
  annulus(mb, ringPts(() => R - c), sock, k, true);
  const depth = k * 0.6;
  hexWalls(mb, sz.sk / 2, k - depth, k, true);
  annulus(mb, sock, ringPts(() => 0), k - depth, true);
  const b = Math.min(len, 2 * sz.d + 12);
  shank(mb, sz.d / 2, sz.P, len, b);
  return mb.finish(`ISO 4762 ${sz.n}×${Math.round(len)}`);
}

function dowelPin(d: number, requestedLength: number, chamfer: number, minLength: number, maxLength: number): MeshData {
  const length = Math.max(minLength, Math.min(maxLength, requestedLength));
  const radius = d / 2;
  const c = Math.max(0, Math.min(chamfer, radius * 0.4, length * 0.1));
  const mb = new MB();
  lathe(mb, [[0, 0], [radius - c, 0], [radius, c], [radius, length - c], [radius - c, length], [0, length]], 48);
  return mb.finish(`ISO 2338 Ø${d}×${Math.round(length)}`);
}

function parallelKey(
  sizeName: string,
  key: NonNullable<PartStandardOverrides["keyParallel"]>,
  requestedLength: number,
): MeshData {
  const length = Math.max(key.minLength, Math.min(key.maxLength, requestedLength));
  const bevel = Math.max(0, Math.min(key.chamfer, key.b * 0.25, key.h * 0.25, length * 0.1));
  const outline: [number, number][] = [
    [-key.b / 2, 0], [key.b / 2, 0], [key.b / 2, key.h - bevel],
    [key.b / 2 - bevel, key.h], [-key.b / 2 + bevel, key.h], [-key.b / 2, key.h - bevel],
  ];
  const mb = new MB();
  const front = outline.map(([x, z]) => mb.vert(x, 0, z));
  const back = outline.map(([x, z]) => mb.vert(x, length, z));
  for (let i = 1; i < outline.length - 1; i++) {
    mb.tri(front[0], front[i], front[i + 1]);
    mb.tri(back[0], back[i + 1], back[i]);
  }
  for (let i = 0; i < outline.length; i++) {
    const next = (i + 1) % outline.length;
    mb.tri(front[i], back[i], back[next]);
    mb.tri(front[i], back[next], front[next]);
  }
  return mb.finish(`ISO 773 ${sizeName}×${Math.round(length)} · вал ${key.dmin}–${key.dmax} мм`);
}

function sphereAt(mb: MB, c: [number, number, number], r: number) {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2 + (i / 12) * Math.PI;
    prof.push([Math.max(0, r * Math.cos(a)), r * Math.sin(a)]);
  }
  lathe(mb, prof, 16, c);
}

function bearing(b: { n: string; d: number; D: number; B: number }): MeshData {
  const mb = new MB();
  const { d, D, B } = b;
  const dm = (d + D) / 2;
  const Dw = (D - d) * 0.3;
  const rg = Dw / 2 * 1.04;
  const gw = rg * 0.8;
  const rs = dm / 2 - Math.sqrt(rg * rg - gw * gw);
  const rso = dm / 2 + Math.sqrt(rg * rg - gw * gw);
  const inner: [number, number, boolean?][] = [[d / 2, -B / 2, true], [rs, -B / 2, true], [rs, -gw, true]];
  const outer: [number, number, boolean?][] = [[rso, -B / 2, true], [D / 2, -B / 2, true], [D / 2, B / 2, true], [rso, B / 2, true], [rso, gw, true]];
  for (let i = 0; i <= 10; i++) {
    const y = -gw + (2 * gw * i) / 10;
    inner.push([dm / 2 - Math.sqrt(rg * rg - y * y), y]);
  }
  inner.push([rs, gw, true], [rs, B / 2, true], [d / 2, B / 2, true], [d / 2, -B / 2]);
  for (let i = 0; i <= 10; i++) {
    const y = gw - (2 * gw * i) / 10;
    outer.push([dm / 2 + Math.sqrt(rg * rg - y * y), y]);
  }
  outer.push([rso, -gw, true], [rso, -B / 2]);
  lathe(mb, inner, 72);
  lathe(mb, outer, 72);
  const z = Math.max(6, Math.round((Math.PI * dm) / (Dw * 1.5)));
  for (let i = 0; i < z; i++) {
    const t = (i / z) * TAU;
    sphereAt(mb, [(dm / 2) * Math.cos(t), 0, (dm / 2) * Math.sin(t)], Dw / 2);
  }
  return mb.finish(`ISO 15 · ${b.n}`);
}

function thrustBearing(b: NonNullable<PartStandardOverrides["thrustBearing"]>): MeshData {
  const mb = new MB();
  const pitchDiameter = (b.d + b.D) / 2;
  const pitchRadius = pitchDiameter / 2;
  const ballDiameter = Math.max(0.2, Math.min((b.D - b.d) * 0.36, b.T * 0.45));
  const half = b.T / 2;
  const chamfer = Math.max(0, Math.min(b.rs, (b.D - b.d) * 0.05, b.T * 0.1));
  lathe(mb, [[b.d / 2 + chamfer, 0], [pitchRadius, 0], [pitchRadius, half], [b.d / 2, half], [b.d / 2 + chamfer, 0]], 72);
  lathe(mb, [[pitchRadius, half], [b.D / 2 - chamfer, half], [b.D / 2, b.T - chamfer], [b.D / 2 - chamfer, b.T], [pitchRadius, b.T]], 72);
  const count = Math.max(6, Math.min(48, Math.floor((Math.PI * pitchDiameter) / (ballDiameter * 1.66) + 0.3)));
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * TAU;
    sphereAt(mb, [pitchRadius * Math.cos(angle), half, pitchRadius * Math.sin(angle)], ballDiameter / 2);
  }
  return mb.finish(`ISO 104 ${b.n} · Ø${b.d}×Ø${b.D}×${b.T}`);
}

function inv(a: number) {
  return Math.tan(a) - a;
}

function spurGear(m: number, z: number, width: number): MeshData {
  const mb = new MB();
  z = Math.max(6, Math.min(120, z));
  const alpha = (20 * Math.PI) / 180;
  const rp = (m * z) / 2;
  const rb = rp * Math.cos(alpha);
  const ra = rp + m;
  const rf = rp - 1.25 * m;
  const theta = (r: number) => Math.PI / (2 * z) + inv(alpha) - inv(Math.acos(Math.min(1, rb / r)));
  const r0 = Math.max(rb, rf);
  const out: { r: number; a: number }[] = [];
  const steps = 6;
  for (let i = 0; i < z; i++) {
    const phi = (i / z) * TAU;
    if (rf < rb) out.push({ r: rf, a: phi - theta(rb) });
    for (let s = 0; s <= steps; s++) {
      const r = r0 + ((ra - r0) * s) / steps;
      out.push({ r, a: phi - theta(r) });
    }
    const ta = theta(ra);
    out.push({ r: ra, a: phi - ta * 0.33 }, { r: ra, a: phi + ta * 0.33 });
    for (let s = steps; s >= 0; s--) {
      const r = r0 + ((ra - r0) * s) / steps;
      out.push({ r, a: phi + theta(r) });
    }
    if (rf < rb) out.push({ r: rf, a: phi + theta(rb) });
    out.push({ r: rf, a: phi + TAU / z / 2 });
  }
  const y0 = -width / 2;
  const y1 = width / 2;
  const pts: P2[] = out.map((o) => [o.r * Math.cos(o.a), o.r * Math.sin(o.a)]);
  const rbore = Math.max(m * 1.5, Math.min(rf * 0.3, rf - 3 * m));
  const bore: P2[] = out.map((o) => [rbore * Math.cos(o.a), rbore * Math.sin(o.a)]);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const A = mb.vert(pts[i][0], y0, pts[i][1]);
    const B = mb.vert(pts[j][0], y0, pts[j][1]);
    const C = mb.vert(pts[j][0], y1, pts[j][1]);
    const D = mb.vert(pts[i][0], y1, pts[i][1]);
    mb.tri(A, D, C);
    mb.tri(A, C, B);
  }
  annulus(mb, pts, bore, y1, true);
  annulus(mb, pts, bore, y0, false);
  // отверстие
  const bi = bore.map((p) => mb.vert(p[0], y0, p[1]));
  const bj = bore.map((p) => mb.vert(p[0], y1, p[1]));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    mb.tri(bi[i], bj[j], bj[i]);
    mb.tri(bi[i], bi[j], bj[j]);
  }
  return mb.finish(`ISO 53 · m${m} z${z}`);
}

function spring(R: number, w: number, turns: number, H: number): MeshData {
  const mb = new MB();
  const steps = Math.round(turns * 28);
  const sec = 10;
  const rows: number[][] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const a = t * turns * TAU;
    const c: [number, number, number] = [R * Math.cos(a), -H / 2 + H * t, R * Math.sin(a)];
    const e1: [number, number, number] = [Math.cos(a), 0, Math.sin(a)];
    const T: [number, number, number] = [-R * Math.sin(a) * turns * TAU, H, R * Math.cos(a) * turns * TAU];
    const tl = Math.hypot(...T);
    const tn = [T[0] / tl, T[1] / tl, T[2] / tl];
    const e2 = [tn[1] * e1[2] - tn[2] * e1[1], tn[2] * e1[0] - tn[0] * e1[2], tn[0] * e1[1] - tn[1] * e1[0]];
    const row: number[] = [];
    for (let k = 0; k < sec; k++) {
      const q = (k / sec) * TAU;
      const cs = Math.cos(q) * w, sn = Math.sin(q) * w;
      row.push(mb.vert(c[0] + e1[0] * cs + e2[0] * sn, c[1] + e1[1] * cs + e2[1] * sn, c[2] + e1[2] * cs + e2[2] * sn, t * turns, k / sec));
    }
    rows.push(row);
  }
  for (let s = 0; s < steps; s++)
    for (let k = 0; k < sec; k++) {
      const k1 = (k + 1) % sec;
      const a = rows[s][k], b = rows[s][k1], c = rows[s + 1][k1], d = rows[s + 1][k];
      mb.tri(a, c, d);
      mb.tri(a, b, c);
    }
  return mb.finish("Пружина");
}

function oring(ID: number, cs: number): MeshData {
  return torus(ID / 2 + cs / 2, cs / 2, 48, 14, "O-ring");
}

/* --------------------------- примитивы --------------------------- */

function torus(R: number, r: number, seg: number, tube: number, name = "Тор"): MeshData {
  const mb = new MB();
  const prof: [number, number][] = [];
  for (let i = 0; i <= tube; i++) {
    const a = (i / tube) * TAU;
    prof.push([R + r * Math.cos(a), r * Math.sin(a)]);
  }
  lathe(mb, prof, seg);
  return mb.finish(name);
}

export const PRIMITIVES = ["Куб", "Сфера", "Цилиндр", "Конус", "Тор", "Плоскость"];

export function buildPrimitive(kind: number, sx: number, sy: number, sz: number): MeshData {
  const mb = new MB();
  switch (Math.round(kind)) {
    case 0: {
      const faces: [number[], number[], number[]][] = [
        [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
        [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
        [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
        [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
        [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
        [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
      ];
      for (const [n, u, v] of faces) {
        const pt = (a: number, b: number) =>
          mb.vert(
            (n[0] + u[0] * a + v[0] * b) * (sx / 2),
            (n[1] + u[1] * a + v[1] * b) * (sy / 2),
            (n[2] + u[2] * a + v[2] * b) * (sz / 2),
            (a + 1) / 2,
            (b + 1) / 2,
          );
        const A = pt(-1, -1), B = pt(1, -1), C = pt(1, 1), D = pt(-1, 1);
        mb.tri(A, B, C);
        mb.tri(A, C, D);
      }
      return mb.finish("Куб");
    }
    case 1: {
      const prof: [number, number][] = [];
      for (let i = 0; i <= 20; i++) {
        const a = -Math.PI / 2 + (i / 20) * Math.PI;
        prof.push([Math.max(0, Math.cos(a)) * 0.5, Math.sin(a) * 0.5]);
      }
      lathe(mb, prof, 40);
      return scaled(mb.finish("Сфера"), sx, sy, sz);
    }
    case 2:
      lathe(mb, [[0, -0.5], [0.5, -0.5, true], [0.5, 0.5, true], [0, 0.5]], 48);
      return scaled(mb.finish("Цилиндр"), sx, sy, sz);
    case 3:
      lathe(mb, [[0, -0.5], [0.5, -0.5, true], [0, 0.5]], 48);
      return scaled(mb.finish("Конус"), sx, sy, sz);
    case 4:
      return scaled(torus(0.35, 0.15, 48, 16), sx, sy, sz);
    default: {
      const A = mb.vert(-sx / 2, 0, -sz / 2, 0, 0), B = mb.vert(sx / 2, 0, -sz / 2, 1, 0);
      const C = mb.vert(sx / 2, 0, sz / 2, 1, 1), D = mb.vert(-sx / 2, 0, sz / 2, 0, 1);
      mb.tri(A, D, C);
      mb.tri(A, C, B);
      return mb.finish("Плоскость");
    }
  }
}

function scaled(m: MeshData, sx: number, sy: number, sz: number): MeshData {
  const pos = new Float32Array(m.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = m.pos[i] * sx;
    pos[i + 1] = m.pos[i + 1] * sy;
    pos[i + 2] = m.pos[i + 2] * sz;
  }
  return { ...m, pos };
}

/** Карта высот → сетка. size — сторона, amp — высота рельефа. */
export function heightMesh(sample: (u: number, v: number) => number, size: number, amp: number, res: number): MeshData {
  const mb = new MB();
  const n = Math.max(2, Math.round(res));
  const rows: number[][] = [];
  for (let j = 0; j <= n; j++) {
    const row: number[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, v = j / n;
      row.push(mb.vert((u - 0.5) * size, sample(u, v) * amp, (v - 0.5) * size, u, v));
    }
    rows.push(row);
  }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i + 1], d = rows[j + 1][i];
      mb.tri(a, d, c);
      mb.tri(a, c, b);
    }
  return mb.finish("Рельеф");
}
