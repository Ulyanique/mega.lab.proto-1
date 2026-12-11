/** Шумы: периодические (для бесшовных текстур) и обычные (для мира). */

const TAU = Math.PI * 2;

export function ihash(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function wrap(i: number, p: number) {
  if (p <= 0) return i;
  const m = i % p;
  return m < 0 ? m + p : m;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Градиентный шум Перлина, примерно -1..1. px/py — период в ячейках (0 = без периода). */
export function pnoise(x: number, y: number, seed = 0, px = 0, py = 0): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const ax = wrap(x0, px);
  const ay = wrap(y0, py);
  const bx = wrap(x0 + 1, px);
  const by = wrap(y0 + 1, py);
  const g = (ix: number, iy: number, dx: number, dy: number) => {
    const a = ihash(ix, iy, seed) * TAU;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const n00 = g(ax, ay, fx, fy);
  const n10 = g(bx, ay, fx - 1, fy);
  const n01 = g(ax, by, fx, fy - 1);
  const n11 = g(bx, by, fx - 1, fy - 1);
  const u = fade(fx);
  const v = fade(fy);
  return (n00 + (n10 - n00) * u + (n01 + (n11 - n01) * u - (n00 + (n10 - n00) * u)) * v) * 1.4;
}

export type NoiseMode = 0 | 1 | 2 | 3;

export interface FbmOpts {
  octaves?: number;
  gain?: number;
  lacunarity?: number;
  seed?: number;
  mode?: number;
  px?: number;
  py?: number;
}

/** fBm 0..1. mode: 0 fbm, 1 ridged, 2 billow, 3 turbulence. */
export function fbm(x: number, y: number, o: FbmOpts = {}): number {
  const oct = o.octaves ?? 5;
  const gain = o.gain ?? 0.5;
  const lac = o.lacunarity ?? 2;
  const seed = o.seed ?? 0;
  const mode = o.mode ?? 0;
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let fx = 1;
  let px = o.px ?? 0;
  let py = o.py ?? 0;
  for (let i = 0; i < oct; i++) {
    let n = pnoise(x * fx, y * fx, seed + i * 17, px, py);
    if (mode === 1) n = 1 - Math.abs(n) * 1.6;
    else if (mode === 2) n = Math.abs(n) * 1.6 * 2 - 1;
    else if (mode === 3) n = Math.abs(n) * 2 - 1;
    sum += n * amp;
    norm += amp;
    amp *= gain;
    fx *= lac;
    px *= lac;
    py *= lac;
  }
  const v = sum / norm;
  if (mode === 0) return Math.min(1, Math.max(0, v * 0.5 + 0.5));
  if (mode === 1) return Math.min(1, Math.max(0, v * 0.5 + 0.5));
  return Math.min(1, Math.max(0, v * 0.5 + 0.5));
}

export interface Vor {
  f1: number;
  f2: number;
  id: number;
}

/** Периодический Вороной. Координаты в ячейках. */
export function voronoi(x: number, y: number, jitter: number, seed: number, px = 0, py = 0): Vor {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = x0 + i;
      const cy = y0 + j;
      const wx = wrap(cx, px);
      const wy = wrap(cy, py);
      const ox = 0.5 + (ihash(wx, wy, seed) - 0.5) * jitter;
      const oy = 0.5 + (ihash(wx, wy, seed + 101) - 0.5) * jitter;
      const dx = cx + ox - x;
      const dy = cy + oy - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = ihash(wx, wy, seed + 7);
      } else if (d < f2) f2 = d;
    }
  }
  return { f1, f2, id };
}

export function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-6)));
  return t * t * (3 - 2 * t);
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
