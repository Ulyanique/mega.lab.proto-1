import { clamp01 } from "./noise";
import type { Raster } from "./types";

export function makeRaster(w: number, h: number, c: 1 | 3): Raster {
  return { w, h, c, data: new Float32Array(w * h * c) };
}

export function constRaster(res: number, rgb: [number, number, number] | number): Raster {
  if (typeof rgb === "number") {
    const r = makeRaster(res, res, 1);
    r.data.fill(rgb);
    return r;
  }
  const r = makeRaster(res, res, 3);
  for (let i = 0; i < res * res; i++) {
    r.data[i * 3] = rgb[0];
    r.data[i * 3 + 1] = rgb[1];
    r.data[i * 3 + 2] = rgb[2];
  }
  return r;
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.5, 0.5, 0.5];
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(c: [number, number, number]): string {
  const f = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${f(c[0])}${f(c[1])}${f(c[2])}`;
}

export function toColor(r: Raster): Raster {
  if (r.c === 3) return r;
  const o = makeRaster(r.w, r.h, 3);
  for (let i = 0; i < r.w * r.h; i++) {
    const v = r.data[i];
    o.data[i * 3] = v;
    o.data[i * 3 + 1] = v;
    o.data[i * 3 + 2] = v;
  }
  return o;
}

export function toGray(r: Raster): Raster {
  if (r.c === 1) return r;
  const o = makeRaster(r.w, r.h, 1);
  for (let i = 0; i < r.w * r.h; i++) {
    o.data[i] = r.data[i * 3] * 0.2126 + r.data[i * 3 + 1] * 0.7152 + r.data[i * 3 + 2] * 0.0722;
  }
  return o;
}

/** Билинейная выборка с заворачиванием (тайлинг). */
export function sampleWrap(r: Raster, u: number, v: number, ch: number): number {
  const x = u * r.w - 0.5;
  const y = v * r.h - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const w = r.w;
  const h = r.h;
  const wx0 = ((x0 % w) + w) % w;
  const wy0 = ((y0 % h) + h) % h;
  const wx1 = (wx0 + 1) % w;
  const wy1 = (wy0 + 1) % h;
  const c = r.c;
  const d = r.data;
  const a = d[(wy0 * w + wx0) * c + ch];
  const b = d[(wy0 * w + wx1) * c + ch];
  const e = d[(wy1 * w + wx0) * c + ch];
  const f = d[(wy1 * w + wx1) * c + ch];
  return a + (b - a) * fx + (e + (f - e) * fx - (a + (b - a) * fx)) * fy;
}

/** Нормали из карты высот (OpenGL, Y+). strength — глубина рельефа в долях тайла. */
export function normalFromHeight(hm: Raster, strength: number): Raster {
  const g = toGray(hm);
  const { w, h } = g;
  const o = makeRaster(w, h, 3);
  const d = g.data;
  const k = strength * w;
  for (let y = 0; y < h; y++) {
    const ym = ((y - 1 + h) % h) * w;
    const yp = ((y + 1) % h) * w;
    const y0 = y * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (d[y0 + xp] - d[y0 + xm]) * k;
      const dy = (d[yp + x] - d[ym + x]) * k;
      const il = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y0 + x) * 3;
      o.data[i] = (-dx * il) * 0.5 + 0.5;
      o.data[i + 1] = (dy * il) * 0.5 + 0.5;
      o.data[i + 2] = il * 0.5 + 0.5;
    }
  }
  return o;
}

export function boxBlur(r: Raster, radius: number): Raster {
  if (radius < 1) return r;
  const { w, h, c } = r;
  const tmp = makeRaster(w, h, c);
  const out = makeRaster(w, h, c);
  const n = radius * 2 + 1;
  for (let ch = 0; ch < c; ch++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += r.data[(y * w + ((k + w) % w)) * c + ch];
      for (let x = 0; x < w; x++) {
        tmp.data[(y * w + x) * c + ch] = s / n;
        s += r.data[(y * w + ((x + radius + 1) % w)) * c + ch] - r.data[(y * w + ((x - radius + w * 4) % w)) * c + ch];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += tmp.data[(((k + h) % h) * w + x) * c + ch];
      for (let y = 0; y < h; y++) {
        out.data[(y * w + x) * c + ch] = s / n;
        s += tmp.data[(((y + radius + 1) % h) * w + x) * c + ch] - tmp.data[(((y - radius + h * 4) % h) * w + x) * c + ch];
      }
    }
  }
  return out;
}

/** Растр → RGBA8 (для canvas / DataTexture). */
export function toRGBA8(r: Raster, mode: "rgb" | "r" | "normal" = "rgb"): Uint8ClampedArray {
  const n = r.w * r.h;
  const o = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    let R: number, G: number, B: number;
    if (r.c === 1) {
      R = G = B = r.data[i];
    } else {
      R = r.data[i * 3];
      G = r.data[i * 3 + 1];
      B = r.data[i * 3 + 2];
      if (mode === "r") G = B = R;
    }
    o[i * 4] = R * 255;
    o[i * 4 + 1] = G * 255;
    o[i * 4 + 2] = B * 255;
    o[i * 4 + 3] = 255;
  }
  return o;
}

/** Среднее значение (для нормировки деталей в игре). */
export function meanLuma(r: Raster): number {
  const g = toGray(r);
  let s = 0;
  for (let i = 0; i < g.data.length; i++) s += g.data[i];
  return s / g.data.length;
}
