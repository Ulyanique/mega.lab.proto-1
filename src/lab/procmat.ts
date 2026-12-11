/**
 * Адаптер контракта material/1: читает JSON-графы `procmat/1` из репозитория mat.lab.proto-*
 * и считает их на CPU в набор PBR-карт (альбедо, высота→нормали, шероховатость, металличность).
 * Это реализация «по контракту», а не копия кода GPU-бейкера — см. ROADMAP (подключение бейкера как модуля).
 */
import { fbm, ihash, voronoi, smoothstep, clamp01, pnoise } from "./noise";
import { hexToRgb, makeRaster, normalFromHeight } from "./raster";
import type { MatData, Raster } from "./types";

interface F {
  c: 1 | 2 | 3;
  d: Float32Array;
}

type Link = { node: string } | number | string | undefined;

interface PNode {
  id: string;
  type: string;
  params?: Record<string, unknown>;
  inputs?: Record<string, Link>;
}

export interface ProcmatJson {
  id?: string;
  name?: string;
  nodes: PNode[];
  phys?: Record<string, unknown>;
}

export const PROCMAT_SUPPORTED = [
  "noise", "voronoi", "levels", "math", "ramp", "mix", "warp", "stripes", "bricks",
  "weave", "grain", "waves", "scratches", "color", "uvOffset", "output",
];

export function procmatToMat(json: ProcmatJson, res: number): { mat: MatData; warnings: string[] } {
  const warnings: string[] = [];
  const n = res * res;
  const byId = new Map(json.nodes.map((x) => [x.id, x]));
  const memo = new Map<string, F>();
  const busy = new Set<string>();
  const uv: F = { c: 2, d: new Float32Array(n * 2) };
  for (let y = 0; y < res; y++)
    for (let x = 0; x < res; x++) {
      uv.d[(y * res + x) * 2] = (x + 0.5) / res;
      uv.d[(y * res + x) * 2 + 1] = (y + 0.5) / res;
    }

  const num = (p: Record<string, unknown> | undefined, k: string, d: number) => {
    const v = p?.[k];
    return typeof v === "number" ? v : d;
  };

  const constF = (v: number): F => {
    const d = new Float32Array(n);
    d.fill(v);
    return { c: 1, d };
  };
  const constC = (rgb: [number, number, number]): F => {
    const d = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      d[i * 3] = rgb[0];
      d[i * 3 + 1] = rgb[1];
      d[i * 3 + 2] = rgb[2];
    }
    return { c: 3, d };
  };

  const resolve = (l: Link, fallback?: F): F | undefined => {
    if (l === undefined || l === null) return fallback;
    if (typeof l === "number") return constF(l);
    if (typeof l === "string") return constC(hexToRgb(l));
    return evalNode(l.node) ?? fallback;
  };

  const coords = (l: Link): F => resolve(l) ?? uv;

  const map1 = (fn: (u: number, v: number, i: number) => number, src: F): F => {
    const d = new Float32Array(n);
    for (let i = 0; i < n; i++) d[i] = fn(src.d[i * 2], src.d[i * 2 + 1], i);
    return { c: 1, d };
  };

  const evalNode = (id: string): F | undefined => {
    const hit = memo.get(id);
    if (hit) return hit;
    const node = byId.get(id);
    if (!node) return undefined;
    if (busy.has(id)) {
      warnings.push("цикл в графе материала");
      return constF(0.5);
    }
    busy.add(id);
    const p = node.params;
    const inp = node.inputs ?? {};
    let out: F | undefined;
    switch (node.type) {
      case "noise": {
        const sx = Math.max(1, Math.round(num(p, "scaleX", 8)));
        const sy = Math.max(1, Math.round(num(p, "scaleY", sx)));
        const o = { octaves: num(p, "octaves", 4), gain: num(p, "gain", 0.5), lacunarity: Math.round(num(p, "lacunarity", 2)), seed: num(p, "seed", 0), mode: num(p, "mode", 0), px: sx, py: sy };
        out = map1((u, v) => fbm(u * sx, v * sy, o), coords(inp.uv));
        break;
      }
      case "voronoi": {
        const sx = Math.max(1, Math.round(num(p, "scaleX", 8)));
        const sy = Math.max(1, Math.round(num(p, "scaleY", sx)));
        const j = num(p, "jitter", 1);
        const seed = num(p, "seed", 0);
        const facet = num(p, "facet", 1);
        out = map1((u, v) => {
          const r = voronoi(u * sx, v * sy, j, seed, sx, sy);
          return clamp01(r.id * 0.85 + (1 - Math.min(1, r.f1)) * 0.15 * facet);
        }, coords(inp.uv));
        break;
      }
      case "color":
        out = constC(hexToRgb(String(p?.color ?? "#808080")));
        break;
      case "grain": {
        const g = Math.max(8, Math.round(num(p, "res", 512)));
        const seed = num(p, "seed", 0);
        out = map1((u, v) => ihash(Math.floor(u * g), Math.floor(v * g), seed), coords(inp.uv));
        break;
      }
      case "bricks": {
        const cols = Math.max(1, Math.round(num(p, "cols", 6)));
        const rows = Math.max(1, Math.round(num(p, "rows", 12)));
        const mortar = num(p, "mortar", 0.01);
        const bevel = num(p, "bevel", 0.01) + num(p, "soft", 0.003);
        const stagger = num(p, "stagger", 1) > 0;
        const seed = num(p, "seed", 0);
        out = map1((u, v) => {
          const row = Math.floor(v * rows);
          const uu = u * cols + (stagger && row % 2 === 1 ? 0.5 : 0);
          const cx = Math.floor(uu);
          const fx = uu - cx;
          const fy = v * rows - row;
          const d = Math.min(Math.min(fx, 1 - fx) / cols, Math.min(fy, 1 - fy) / rows);
          const h = smoothstep(mortar, mortar + bevel, d);
          return h * (0.78 + 0.22 * ihash(((cx % cols) + cols) % cols, row, seed));
        }, uv);
        break;
      }
      case "weave": {
        const cnt = Math.max(2, Math.round(num(p, "n", 32)));
        const round = num(p, "round", 0.7);
        const twill = num(p, "pattern", 0) > 0;
        out = map1((u, v) => {
          const cx = Math.floor(u * cnt), cy = Math.floor(v * cnt);
          const fx = u * cnt - cx, fy = v * cnt - cy;
          const over = twill ? (cx + cy) % 4 < 2 : (cx + cy) % 2 === 0;
          const a = Math.pow(Math.sin(Math.PI * fx), round);
          const b = Math.pow(Math.sin(Math.PI * fy), round);
          return over ? 0.5 + 0.5 * a * (0.6 + 0.4 * b) : 0.5 * b * (0.6 + 0.4 * a);
        }, uv);
        break;
      }
      case "waves": {
        const count = Math.round(num(p, "count", 8));
        const freq = Math.max(1, Math.round(num(p, "freq", 16)));
        const gain = num(p, "gain", 0.7);
        const sharp = num(p, "sharp", 0.4);
        const seed = num(p, "seed", 0);
        const ws: [number, number, number][] = [];
        for (let k = 0; k < count; k++) {
          const a = ihash(k, 1, seed) * Math.PI * 2;
          const f = Math.max(1, Math.round(freq * (0.4 + ihash(k, 2, seed))));
          ws.push([Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), ihash(k, 3, seed) * 6.283]);
        }
        out = map1((u, v) => {
          let s = 0;
          let amp = 1;
          let norm = 0;
          for (const w of ws) {
            s += Math.sin(6.2832 * (w[0] * u + w[1] * v) + w[2]) * amp;
            norm += amp;
            amp *= gain + 0.2;
          }
          let t = (s / norm) * 0.5 + 0.5;
          t = Math.pow(t, 1 + sharp * 3);
          return clamp01(t);
        }, coords(inp.uv));
        break;
      }
      case "scratches": {
        const dens = num(p, "density", 10);
        const ang = (num(p, "angle", 0) * Math.PI) / 180;
        const seed = num(p, "seed", 0);
        const len = num(p, "length", 0.6);
        out = map1((u, v) => {
          const a = u * Math.cos(ang) + v * Math.sin(ang);
          const b = -u * Math.sin(ang) + v * Math.cos(ang);
          const sx = Math.max(1, Math.round(dens * 0.6));
          const q = pnoise(a * sx * (1 / (len + 0.1)), b * 160, seed, 0, 0);
          return smoothstep(0.55, 0.85, q * 0.5 + 0.5) * 0.9;
        }, uv);
        break;
      }
      case "stripes": {
        const fx = num(p, "freqX", 4), fy = num(p, "freqY", 0), warp = num(p, "warp", 0);
        const phase = num(p, "phase", 0);
        const prof = Math.round(num(p, "profile", 1)) % 5;
        const off = resolve(inp.offset);
        out = map1((u, v, i) => {
          const t = fx * u + fy * v + phase + (off ? (off.c === 1 ? off.d[i] : off.d[i * 3]) * warp : 0);
          const f = t - Math.floor(t);
          switch (prof) {
            case 0: return f;
            case 1: return 1 - Math.abs(2 * f - 1);
            case 2: return 0.5 + 0.5 * Math.sin(6.2832 * t);
            case 3: return f < 0.5 ? 1 : 0;
            default: return Math.pow(1 - Math.abs(2 * f - 1), 2);
          }
        }, coords(inp.uv));
        break;
      }
      case "warp": {
        const sx = Math.max(1, Math.round(num(p, "scaleX", 4)));
        const sy = Math.max(1, Math.round(num(p, "scaleY", sx)));
        const st = num(p, "strength", 0.05);
        const seed = num(p, "seed", 0);
        const oct = num(p, "octaves", 3);
        const src = coords(inp.uv);
        const d = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) {
          const u = src.d[i * 2], v = src.d[i * 2 + 1];
          d[i * 2] = u + (fbm(u * sx, v * sy, { octaves: oct, seed, px: sx, py: sy }) - 0.5) * 2 * st;
          d[i * 2 + 1] = v + (fbm(u * sx, v * sy, { octaves: oct, seed: seed + 31, px: sx, py: sy }) - 0.5) * 2 * st;
        }
        out = { c: 2, d };
        break;
      }
      case "uvOffset": {
        const val = resolve(inp.value) ?? constF(0.5);
        const ax = num(p, "ax", 1), ay = num(p, "ay", 1), bias = num(p, "bias", 0);
        const d = new Float32Array(n * 2);
        const g = (i: number) => (val.c === 1 ? val.d[i] : val.d[i * 3]);
        for (let i = 0; i < n; i++) {
          d[i * 2] = uv.d[i * 2] + (g(i) + bias) * ax;
          d[i * 2 + 1] = uv.d[i * 2 + 1] + (g(i) + bias) * ay;
        }
        out = { c: 2, d };
        break;
      }
      case "levels": {
        const v = resolve(inp.v, constF(0.5))!;
        const a = num(p, "inMin", 0), b = num(p, "inMax", 1), gm = Math.max(0.05, num(p, "gamma", 1));
        const o0 = num(p, "outMin", 0), o1 = num(p, "outMax", 1);
        const cl = p?.clamp !== false;
        const d = new Float32Array(v.d.length);
        const span = Math.abs(b - a) < 1e-5 ? 1e-5 : b - a;
        for (let i = 0; i < d.length; i++) {
          let t = (v.d[i] - a) / span;
          if (cl) t = clamp01(t);
          t = Math.pow(Math.max(0, t), 1 / gm);
          d[i] = o0 + (o1 - o0) * t;
        }
        out = { c: v.c === 2 ? 1 : v.c, d };
        break;
      }
      case "math": {
        const a = resolve(inp.a, constF(0.5))!;
        const b = resolve(inp.b, constF(0.5))!;
        const op = Math.round(num(p, "op", 0));
        const cl = p?.clamp === true;
        const ga = (i: number) => (a.c === 1 ? a.d[i] : a.d[i * 3]);
        const gb = (i: number) => (b.c === 1 ? b.d[i] : b.d[i * 3]);
        const d = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const x = ga(i), y = gb(i);
          let r: number;
          switch (op) {
            case 0: r = x + y; break;
            case 1: r = x - y; break;
            case 2: r = x * y; break;
            case 3: r = x / (Math.abs(y) < 1e-4 ? 1e-4 : y); break;
            case 4: r = Math.min(x, y); break;
            case 5: r = Math.max(x, y); break;
            case 6: r = Math.pow(Math.max(0, x), y); break;
            case 7: r = Math.abs(x - y); break;
            case 8: r = x % Math.max(1e-4, y); break;
            case 9: r = (x + y) / 2; break;
            default: r = x * y;
          }
          d[i] = cl ? clamp01(r) : r;
        }
        out = { c: 1, d };
        break;
      }
      case "ramp": {
        const t = resolve(inp.t, constF(0.5))!;
        const stops = ((p?.stops as { pos: number; color: string }[]) ?? [])
          .map((s) => ({ pos: s.pos, c: hexToRgb(s.color) }))
          .sort((x, y) => x.pos - y.pos);
        if (!stops.length) stops.push({ pos: 0, c: [0, 0, 0] }, { pos: 1, c: [1, 1, 1] });
        const mode = Math.round(num(p, "interp", 1));
        const d = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          const v = t.c === 1 ? t.d[i] : t.d[i * 3];
          let c0 = stops[0], c1 = stops[stops.length - 1];
          let f = 0;
          if (v <= stops[0].pos) c1 = stops[0];
          else if (v >= c1.pos) c0 = c1;
          else {
            for (let k = 0; k < stops.length - 1; k++) {
              if (v >= stops[k].pos && v <= stops[k + 1].pos) {
                c0 = stops[k];
                c1 = stops[k + 1];
                f = (v - c0.pos) / (c1.pos - c0.pos || 1);
                break;
              }
            }
          }
          if (mode === 0) f = f < 1 ? 0 : 1;
          else if (mode === 2) f = f * f * (3 - 2 * f);
          for (let k = 0; k < 3; k++) d[i * 3 + k] = c0.c[k] + (c1.c[k] - c0.c[k]) * f;
        }
        out = { c: 3, d };
        break;
      }
      case "mix": {
        const a = resolve(inp.a, constF(0))!;
        const b = resolve(inp.b, constF(0))!;
        const fac = resolve(inp.fac, constF(0.5))!;
        const mode = Math.round(num(p, "mode", 0));
        const cl = p?.clamp !== false;
        const c = a.c === 3 || b.c === 3 ? 3 : 1;
        const d = new Float32Array(n * c);
        const get = (f: F, i: number, k: number) => (f.c === 1 ? f.d[i] : f.d[i * 3 + k]);
        for (let i = 0; i < n; i++) {
          const fc = clamp01(fac.c === 1 ? fac.d[i] : fac.d[i * 3]);
          for (let k = 0; k < c; k++) {
            const x = get(a, i, k), y = get(b, i, k);
            let r: number;
            switch (mode) {
              case 1: r = x * y; break;
              case 2: r = x + y; break;
              case 3: r = x - y; break;
              case 4: r = 1 - (1 - x) * (1 - y); break;
              case 5: r = x < 0.5 ? 2 * x * y : 1 - 2 * (1 - x) * (1 - y); break;
              case 6: r = y < 0.5 ? x - (1 - 2 * y) * x * (1 - x) : x + (2 * y - 1) * (Math.sqrt(x) - x); break;
              case 7: r = Math.abs(x - y); break;
              case 8: r = Math.min(x, y); break;
              case 9: r = Math.max(x, y); break;
              default: r = y;
            }
            const m = x + (r - x) * fc;
            d[i * c + k] = cl ? clamp01(m) : Math.max(0, m);
          }
        }
        out = { c: c as 1 | 3, d };
        break;
      }
      default:
        warnings.push(`узел «${node.type}» не поддержан`);
        out = constF(0.5);
    }
    busy.delete(id);
    if (out) memo.set(id, out);
    return out;
  };

  const outNode = json.nodes.find((x) => x.type === "output");
  const inp = outNode?.inputs ?? {};
  const toRaster = (f: F | undefined, c: 1 | 3): Raster | null => {
    if (!f) return null;
    const r = makeRaster(res, res, c);
    if (f.c === c) r.data.set(f.d);
    else if (c === 3) for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) r.data[i * 3 + k] = f.d[i];
    else for (let i = 0; i < n; i++) r.data[i] = f.d[i * 3];
    return r;
  };

  const color = toRaster(resolve(inp.color), 3);
  const ao = toRaster(resolve(inp.ao), 1);
  if (color && ao) for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) color.data[i * 3 + k] *= 0.5 + 0.5 * ao.data[i];
  const height = toRaster(resolve(inp.height), 1);
  const rl = inp.roughness;
  const mt = inp.metalness;
  const rough = typeof rl === "number" ? rl : 1;
  const metal = typeof mt === "number" ? mt : 1;
  const relief = typeof json.phys?.relief === "number" ? (json.phys.relief as number) : 0.01;
  const emission = resolve(inp.emission);
  let emissive: [number, number, number] = [0, 0, 0];
  if (emission) {
    let s = 0;
    for (let i = 0; i < n; i++) s += emission.d[emission.c === 1 ? i : i * 3];
    s /= n;
    if (s > 0.02) emissive = [1, 0.5, 0.15];
  }
  const mat: MatData = {
    name: json.name ?? json.id,
    albedo: color,
    color: [1, 1, 1],
    normal: height ? normalFromHeight(height, 0.02 + Math.min(0.05, relief * 4)) : null,
    roughMap: typeof rl === "object" ? toRaster(resolve(rl), 1) : null,
    metalMap: typeof mt === "object" ? toRaster(resolve(mt), 1) : null,
    height,
    rough,
    metal,
    emissive,
    emissiveIntensity: emissive[0] > 0 ? 1.2 : 0,
    tiling: 1,
    normalStrength: 1,
  };
  return { mat, warnings: [...new Set(warnings)] };
}
