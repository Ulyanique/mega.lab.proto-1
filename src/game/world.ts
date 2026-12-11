/** Детерминированный бесконечный мир (контракт world/1): высота и биомы — чистые функции от seed и (x, z). */
import { fbm, pnoise, smoothstep } from "@/lab/noise";

export const SEA = 0;
export const CHUNK = 64;

export class World {
  constructor(public seed: number) {}

  height(x: number, z: number): number {
    const s = this.seed;
    const wx = x + pnoise(x * 0.0022, z * 0.0022, s + 11) * 140;
    const wz = z + pnoise(x * 0.0022 + 50, z * 0.0022, s + 12) * 140;
    const base = fbm(wx * 0.0011, wz * 0.0011, { octaves: 4, seed: s });
    const mount = fbm(wx * 0.0032, wz * 0.0032, { octaves: 5, mode: 1, seed: s + 3 });
    const mask = smoothstep(0.46, 0.72, fbm(wx * 0.0007, wz * 0.0007, { octaves: 2, seed: s + 5 }));
    const hills = fbm(wx * 0.011, wz * 0.011, { octaves: 4, seed: s + 9 });
    return (base - 0.48) * 70 + hills * 7 + mask * Math.pow(mount, 1.7) * 125;
  }

  moisture(x: number, z: number): number {
    return fbm(x * 0.0017, z * 0.0017, { octaves: 3, seed: this.seed + 21 });
  }

  forest(x: number, z: number): number {
    return fbm(x * 0.006, z * 0.006, { octaves: 3, seed: this.seed + 40 });
  }

  slope(x: number, z: number, h = this.height(x, z)): number {
    const e = 1.5;
    const dx = this.height(x + e, z) - h;
    const dz = this.height(x, z + e) - h;
    return Math.min(1, Math.hypot(dx, dz) / e);
  }

  biome(x: number, z: number): string {
    const h = this.height(x, z);
    const m = this.moisture(x, z);
    if (h < SEA - 0.5) return "море";
    if (h < SEA + 1.8) return "пляж";
    if (h > 95) return "ледник";
    if (h > 62) return "скалы";
    if (h > 32) return m > 0.5 ? "тайга" : "нагорье";
    return m > 0.58 ? "лес" : m > 0.44 ? "луга" : "степь";
  }
}

export function hash01(a: number, b: number, c: number) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
