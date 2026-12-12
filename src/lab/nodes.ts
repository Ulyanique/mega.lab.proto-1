import { clamp01, fbm, ihash, smoothstep, voronoi } from "./noise";
import {
  boxBlur,
  constRaster,
  hexToRgb,
  makeRaster,
  normalFromHeight,
  sampleWrap,
  toColor,
  toGray,
} from "./raster";
import { PART_FAMILIES, PRIMITIVES, BEARINGS, GEAR_MODULES, KEY_SIZES, THRUST_BEARING_SIZES, SIZES, buildPart, buildPrimitive, heightMesh } from "./parts";
import { getBody } from "./library";
import { partStandardsFromTable } from "./standard-tables";
import { procmatToMat, type ProcmatJson } from "./procmat";
import { IDENTITY, mul4, trs } from "./types";
import type { FxKind, MatData, MeshData, ParamValue, PortType, Raster, SceneItem, Value } from "./types";

export interface ParamDef {
  key: string;
  label: string;
  kind: "num" | "int" | "color" | "select" | "bool" | "text";
  def: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  when?: (p: Record<string, ParamValue>) => boolean;
}

export interface InputDef {
  id: string;
  label: string;
  type: PortType;
  optional?: boolean;
}

 
type Params = Record<string, any>;
 
type Inputs = Record<string, any>;

export interface NodeDef {
  type: string;
  label: string;
  category: string;
  inputs: InputDef[];
  out: PortType;
  params: ParamDef[];
  run: (c: { p: Params; i: Inputs; res: number }) => Value;
}

const num = (key: string, label: string, def: number, min = 0, max = 1, step = 0.01, when?: ParamDef["when"]): ParamDef => ({ key, label, kind: "num", def, min, max, step, when });
const int = (key: string, label: string, def: number, min = 0, max = 64, when?: ParamDef["when"]): ParamDef => ({ key, label, kind: "int", def, min, max, step: 1, when });
const sel = (key: string, label: string, options: string[], def = 0, when?: ParamDef["when"]): ParamDef => ({ key, label, kind: "select", def, options, when });
const col = (key: string, label: string, def: string, when?: ParamDef["when"]): ParamDef => ({ key, label, kind: "color", def, when });
const bool = (key: string, label: string, def: boolean): ParamDef => ({ key, label, kind: "bool", def });
const seed = () => int("seed", "Seed", 1, 0, 999);

const inp = (id: string, label: string, type: PortType, optional = false): InputDef => ({ id, label, type, optional });

function gen(res: number, c: 1 | 3, fn: (u: number, v: number, i: number) => number | [number, number, number]): Raster {
  const r = makeRaster(res, res, c);
  for (let y = 0; y < res; y++)
    for (let x = 0; x < res; x++) {
      const i = y * res + x;
      const o = fn((x + 0.5) / res, (y + 0.5) / res, i);
      if (c === 1) r.data[i] = o as number;
      else {
        const t = o as [number, number, number];
        r.data[i * 3] = t[0];
        r.data[i * 3 + 1] = t[1];
        r.data[i * 3 + 2] = t[2];
      }
    }
  return r;
}

function mapCh(r: Raster, fn: (v: number) => number): Raster {
  const o = makeRaster(r.w, r.h, r.c);
  for (let i = 0; i < r.data.length; i++) o.data[i] = fn(r.data[i]);
  return o;
}

const BLEND = ["Смешать", "Умножить", "Сложить", "Вычесть", "Экран", "Наложение", "Разница", "Мин", "Макс"];

function blendFn(mode: number, a: number, b: number) {
  switch (mode) {
    case 1: return a * b;
    case 2: return a + b;
    case 3: return a - b;
    case 4: return 1 - (1 - a) * (1 - b);
    case 5: return a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case 6: return Math.abs(a - b);
    case 7: return Math.min(a, b);
    case 8: return Math.max(a, b);
    default: return b;
  }
}

const SIZE_NAMES = SIZES.map((s) => s.n);
const isFam = (...f: number[]) => (p: Record<string, ParamValue>) => f.includes(Number(p.family));

function scenify(v: Value | undefined): SceneItem[] {
  return Array.isArray(v) ? v : [];
}

export const NODE_DEFS: NodeDef[] = [
  /* ---------------- Генераторы ---------------- */
  {
    type: "noise", label: "Шум", category: "Генераторы", inputs: [], out: "tex",
    params: [int("scale", "Масштаб", 6, 1, 64), int("octaves", "Октавы", 5, 1, 8), num("gain", "Gain", 0.5, 0.1, 0.9), sel("mode", "Тип", ["fBm", "Ridged", "Billow", "Turbulence"]), num("contrast", "Контраст", 1, 0.2, 4), seed()],
    run: ({ p, res }) => {
      const sc = Math.round(p.scale);
      return gen(res, 1, (u, v) => {
        const f = fbm(u * sc, v * sc, { octaves: p.octaves, gain: p.gain, seed: p.seed, mode: p.mode, px: sc, py: sc });
        return clamp01((f - 0.5) * p.contrast + 0.5);
      });
    },
  },
  {
    type: "voronoi", label: "Вороной", category: "Генераторы", inputs: [], out: "tex",
    params: [int("scale", "Ячейки", 8, 1, 64), num("jitter", "Хаос", 1, 0, 1), sel("mode", "Выход", ["Ячейки", "Расстояние", "Границы"]), seed()],
    run: ({ p, res }) => {
      const sc = Math.round(p.scale);
      return gen(res, 1, (u, v) => {
        const r = voronoi(u * sc, v * sc, p.jitter, p.seed, sc, sc);
        if (p.mode === 0) return r.id;
        if (p.mode === 1) return clamp01(r.f1 * 1.2);
        return clamp01((r.f2 - r.f1) * 2.2);
      });
    },
  },
  {
    type: "bricks", label: "Кладка", category: "Генераторы", inputs: [], out: "tex",
    params: [int("cols", "Колонки", 6, 1, 32), int("rows", "Ряды", 12, 2, 64), num("mortar", "Шов", 0.01, 0, 0.05, 0.001), num("bevel", "Фаска", 0.012, 0.001, 0.05, 0.001), bool("stagger", "Смещение рядов", true), seed()],
    run: ({ p, res }) =>
      gen(res, 1, (u, v) => {
        const row = Math.floor(v * p.rows);
        const uu = u * p.cols + (p.stagger && row % 2 === 1 ? 0.5 : 0);
        const cx = Math.floor(uu);
        const fx = uu - cx;
        const fy = v * p.rows - row;
        const d = Math.min(Math.min(fx, 1 - fx) / p.cols, Math.min(fy, 1 - fy) / p.rows);
        return smoothstep(p.mortar, p.mortar + p.bevel, d) * (0.75 + 0.25 * ihash(((cx % p.cols) + p.cols) % p.cols, row, p.seed));
      }),
  },
  {
    type: "gradient", label: "Градиент", category: "Генераторы", inputs: [], out: "tex",
    params: [sel("axis", "Ось", ["X", "Y", "Радиальный"]), sel("shape", "Форма", ["Пила", "Треугольник", "Синус", "Линейный"], 1), int("freq", "Частота", 1, 1, 32)],
    run: ({ p, res }) =>
      gen(res, 1, (u, v) => {
        const t = (p.axis === 0 ? u : p.axis === 1 ? v : Math.hypot(u - 0.5, v - 0.5) * 2) * p.freq;
        const f = t - Math.floor(t);
        if (p.shape === 0) return f;
        if (p.shape === 1) return 1 - Math.abs(2 * f - 1);
        if (p.shape === 2) return 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
        return clamp01(t);
      }),
  },
  {
    type: "checker", label: "Шахматка", category: "Генераторы", inputs: [], out: "tex",
    params: [int("n", "Клеток", 8, 1, 64)],
    run: ({ p, res }) => gen(res, 1, (u, v) => (Math.floor(u * p.n) + Math.floor(v * p.n)) % 2),
  },
  {
    type: "color", label: "Цвет", category: "Генераторы", inputs: [], out: "tex",
    params: [col("color", "Цвет", "#9a8a78")],
    run: ({ p, res }) => constRaster(res, hexToRgb(p.color)),
  },

  /* ---------------- Фильтры ---------------- */
  {
    type: "levels", label: "Уровни", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex",
    params: [num("inMin", "Вход мин", 0, 0, 1), num("inMax", "Вход макс", 1, 0, 1), num("gamma", "Гамма", 1, 0.2, 4), num("outMin", "Выход мин", 0, 0, 1), num("outMax", "Выход макс", 1, 0, 1)],
    run: ({ p, i }) => {
      const span = Math.abs(p.inMax - p.inMin) < 1e-4 ? 1e-4 : p.inMax - p.inMin;
      return mapCh(i.in, (v) => p.outMin + (p.outMax - p.outMin) * Math.pow(clamp01((v - p.inMin) / span), 1 / p.gamma));
    },
  },
  {
    type: "invert", label: "Инверсия", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex", params: [],
    run: ({ i }) => mapCh(i.in, (v) => 1 - v),
  },
  {
    type: "threshold", label: "Порог", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex",
    params: [num("edge", "Порог", 0.5), num("soft", "Мягкость", 0.05, 0, 0.5)],
    run: ({ p, i }) => mapCh(i.in, (v) => smoothstep(p.edge - p.soft - 1e-4, p.edge + p.soft + 1e-4, v)),
  },
  {
    type: "blur", label: "Размытие", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex",
    params: [int("radius", "Радиус", 3, 0, 24)],
    run: ({ p, i }) => boxBlur(i.in, p.radius),
  },
  {
    type: "blend", label: "Смешение", category: "Фильтры",
    inputs: [inp("a", "A", "tex"), inp("b", "B", "tex"), inp("mask", "Маска", "tex", true)], out: "tex",
    params: [sel("mode", "Режим", BLEND), num("fac", "Фактор", 0.5)],
    run: ({ p, i }) => {
      const A: Raster = i.a, B: Raster = i.b, M: Raster | undefined = i.mask;
      const c: 1 | 3 = A.c === 3 || B.c === 3 ? 3 : 1;
      const a = c === 3 ? toColor(A) : A, b = c === 3 ? toColor(B) : B;
      const m = M ? toGray(M) : null;
      const o = makeRaster(A.w, A.h, c);
      const n = A.w * A.h;
      for (let k = 0; k < n; k++) {
        const f = clamp01((m ? m.data[k] : 1) * p.fac * (M ? 1 : 1));
        for (let ch = 0; ch < c; ch++) {
          const x = a.data[k * c + ch];
          const y = b.data[k * c + ch];
          o.data[k * c + ch] = clamp01(x + (blendFn(p.mode, x, y) - x) * f);
        }
      }
      return o;
    },
  },
  {
    type: "ramp", label: "Рамп цвета", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex",
    params: [col("c0", "Цвет 0", "#1c1814"), col("c1", "Цвет 1", "#7b6a55"), col("c2", "Цвет 2", "#d8cfc0"), num("mid", "Середина", 0.5, 0.05, 0.95)],
    run: ({ p, i }) => {
      const g = toGray(i.in);
      const a = hexToRgb(p.c0), b = hexToRgb(p.c1), c = hexToRgb(p.c2);
      const o = makeRaster(g.w, g.h, 3);
      for (let k = 0; k < g.data.length; k++) {
        const v = clamp01(g.data[k]);
        const lo = v < p.mid;
        const t = lo ? v / p.mid : (v - p.mid) / (1 - p.mid);
        const x = lo ? a : b, y = lo ? b : c;
        for (let ch = 0; ch < 3; ch++) o.data[k * 3 + ch] = x[ch] + (y[ch] - x[ch]) * t;
      }
      return o;
    },
  },
  {
    type: "warp", label: "Искажение", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex",
    params: [num("strength", "Сила", 0.06, 0, 0.3, 0.001), int("scale", "Масштаб", 4, 1, 32), seed()],
    run: ({ p, i }) => {
      const src: Raster = i.in;
      const o = makeRaster(src.w, src.h, src.c);
      const sc = Math.round(p.scale);
      for (let y = 0; y < src.h; y++)
        for (let x = 0; x < src.w; x++) {
          const u = (x + 0.5) / src.w, v = (y + 0.5) / src.h;
          const du = (fbm(u * sc, v * sc, { seed: p.seed, px: sc, py: sc, octaves: 3 }) - 0.5) * 2 * p.strength;
          const dv = (fbm(u * sc, v * sc, { seed: p.seed + 31, px: sc, py: sc, octaves: 3 }) - 0.5) * 2 * p.strength;
          for (let ch = 0; ch < src.c; ch++) o.data[(y * src.w + x) * src.c + ch] = sampleWrap(src, u + du, v + dv, ch);
        }
      return o;
    },
  },
  {
    type: "gray", label: "В серое", category: "Фильтры", inputs: [inp("in", "Вход", "tex")], out: "tex", params: [],
    run: ({ i }) => toGray(i.in),
  },
  {
    type: "normal", label: "Нормали из высоты", category: "Фильтры", inputs: [inp("in", "Высота", "tex")], out: "tex",
    params: [num("strength", "Рельеф", 0.04, 0.002, 0.2, 0.001)],
    run: ({ p, i }) => normalFromHeight(i.in, p.strength),
  },

  /* ---------------- Материалы ---------------- */
  {
    type: "pbr", label: "PBR материал", category: "Материал",
    inputs: [inp("color", "Цвет", "tex", true), inp("height", "Высота", "tex", true), inp("rough", "Шероховатость", "tex", true), inp("metal", "Металл", "tex", true)], out: "mat",
    params: [col("tint", "Тон", "#ffffff"), num("roughness", "Шероховатость", 0.7), num("metalness", "Металличность", 0), num("relief", "Рельеф", 0.04, 0, 0.2, 0.001), col("emissive", "Свечение", "#000000"), num("emit", "Сила свечения", 0, 0, 5), num("tiling", "Тайлинг", 1, 0.25, 16, 0.25)],
    run: ({ p, i }) => {
      const tint = hexToRgb(p.tint);
      const color: Raster | undefined = i.color;
      let albedo: Raster | null = null;
      if (color) {
        albedo = toColor(color);
        albedo = { ...albedo, data: albedo.data.map((v, k) => v * tint[k % 3]) };
      }
      const m: MatData = {
        name: "PBR",
        albedo,
        color: color ? [1, 1, 1] : tint,
        normal: i.height ? normalFromHeight(i.height, p.relief) : null,
        roughMap: i.rough ? toGray(i.rough) : null,
        metalMap: i.metal ? toGray(i.metal) : null,
        height: i.height ? toGray(i.height) : null,
        rough: p.roughness,
        metal: p.metalness,
        emissive: hexToRgb(p.emissive),
        emissiveIntensity: p.emit,
        tiling: p.tiling,
        normalStrength: 1,
      };
      return m;
    },
  },
  {
    type: "procmat", label: "Материал из репозитория", category: "Материал", inputs: [], out: "mat",
    params: [{ key: "id", label: "ID образца", kind: "text", def: "metal_copper" }, num("tiling", "Тайлинг", 1, 0.25, 16, 0.25)],
    run: ({ p, res }) => {
      const body = getBody<ProcmatJson>("material", String(p.id));
      if (body === undefined) throw new Error("загрузка образца…");
      if (body === null) throw new Error(`образец «${p.id}» не найден — синхронизируйте реестр`);
      const { mat } = procmatToMat(body, res);
      mat.tiling = p.tiling;
      return mat;
    },
  },
  {
    type: "matmap", label: "Карта материала", category: "Материал", inputs: [inp("mat", "Материал", "mat")], out: "tex",
    params: [sel("channel", "Канал", ["Альбедо", "Нормали", "Шероховатость", "Металл", "Высота"])],
    run: ({ p, i, res }) => {
      const m: MatData = i.mat;
      const pick = [m.albedo, m.normal, m.roughMap, m.metalMap, m.height][p.channel] as Raster | null;
      if (pick) return pick;
      if (p.channel === 0) return constRaster(res, m.color);
      if (p.channel === 2) return constRaster(res, m.rough);
      if (p.channel === 3) return constRaster(res, m.metal);
      if (p.channel === 1) return constRaster(res, [0.5, 0.5, 1]);
      return constRaster(res, 0);
    },
  },

  /* ---------------- Геометрия ---------------- */
  {
    type: "part", label: "ISO деталь", category: "Геометрия", inputs: [], out: "mesh",
    params: [
      sel("family", "Деталь", PART_FAMILIES),
      sel("size", "Размер", SIZE_NAMES, 5, (q) => !isFam(5, 6, 11)(q)),
      int("length", "Длина, мм", 40, 5, 200, isFam(0, 1, 4, 7, 9, 10)),
      sel("bearing", "Серия", BEARINGS.map((b) => `${b.n} · ${b.d}×${b.D}×${b.B}`), 4, isFam(5, 11)),
      int("teeth", "Зубья z", 24, 8, 80, isFam(6)),
      sel("module", "Модуль m", GEAR_MODULES.map(String), 5, isFam(6)),
      num("width", "Ширина, мм", 8, 2, 40, 0.5, isFam(6)),
    ],
    run: ({ p }) => {
      const family = Math.round(Number(p.family));
      const sizeIndex = Math.max(0, Math.min((family === 10 ? KEY_SIZES : SIZES).length - 1, Math.round(Number(p.size))));
      const bearingIndex = Math.max(0, Math.min((family === 11 ? THRUST_BEARING_SIZES : BEARINGS).length - 1, Math.round(Number(p.bearing))));
      const rowKey = family === 5
        ? BEARINGS[bearingIndex].n
        : family === 11
          ? THRUST_BEARING_SIZES[bearingIndex]
          : family === 9
            ? String(SIZES[sizeIndex].d)
            : family === 10
              ? KEY_SIZES[sizeIndex]
              : SIZE_NAMES[sizeIndex];
      const standard = partStandardsFromTable(family, rowKey, (id) => getBody("table", id, "parts.lab.proto-4"));
      if (standard.status === "pending") throw new Error("загрузка таблицы стандартных размеров…");
      if (standard.status === "invalid") throw new Error(`таблица «${standard.tableId}» не прошла проверку`);
      if (family === 11 && standard.status === "missing") throw new Error(`таблица «${standard.tableId}» отсутствует — синхронизируйте реестр`);
      return buildPart(
        { family, size: p.size, length: p.length, bearing: p.bearing, teeth: p.teeth, module: p.module, width: p.width },
        standard.status === "ready" ? standard.overrides : undefined,
      );
    },
  },
  {
    type: "primitive", label: "Примитив", category: "Геометрия", inputs: [], out: "mesh",
    params: [sel("shape", "Форма", PRIMITIVES, 2), num("sx", "X", 100, 1, 400, 1), num("sy", "Y", 10, 1, 400, 1), num("sz", "Z", 100, 1, 400, 1)],
    run: ({ p }) => buildPrimitive(p.shape, p.sx, p.sy, p.sz),
  },
  {
    type: "heightmesh", label: "Рельеф из текстуры", category: "Геометрия", inputs: [inp("height", "Высота", "tex")], out: "mesh",
    params: [num("size", "Размер", 120, 10, 400, 1), num("amp", "Высота", 14, 0, 100, 0.5), sel("res", "Сетка", ["64", "128", "192"], 1)],
    run: ({ p, i }) => {
      const g = toGray(i.height);
      return heightMesh((u, v) => sampleWrap(g, u, v, 0), p.size, p.amp, [64, 128, 192][p.res]);
    },
  },

  /* ---------------- Сцена ---------------- */
  {
    type: "object", label: "Объект", category: "Сцена", inputs: [inp("mesh", "Меш", "mesh"), inp("mat", "Материал", "mat", true)], out: "scene",
    params: [num("px", "X", 0, -300, 300, 0.5), num("py", "Y", 0, -300, 300, 0.5), num("pz", "Z", 0, -300, 300, 0.5), num("rx", "Rot X°", 0, -180, 180, 1), num("ry", "Rot Y°", 0, -180, 180, 1), num("rz", "Rot Z°", 0, -180, 180, 1), num("s", "Масштаб", 1, 0.01, 20, 0.01)],
    run: ({ p, i }) => [{ kind: "mesh", mesh: i.mesh as MeshData, mat: (i.mat as MatData) ?? null, m: trs([p.px, p.py, p.pz], [p.rx, p.ry, p.rz], [p.s, p.s, p.s]) }],
  },
  {
    type: "transform", label: "Трансформ", category: "Сцена", inputs: [inp("in", "Сцена", "scene")], out: "scene",
    params: [num("px", "X", 0, -300, 300, 0.5), num("py", "Y", 0, -300, 300, 0.5), num("pz", "Z", 0, -300, 300, 0.5), num("rx", "Rot X°", 0, -180, 180, 1), num("ry", "Rot Y°", 0, -180, 180, 1), num("rz", "Rot Z°", 0, -180, 180, 1), num("s", "Масштаб", 1, 0.01, 20, 0.01)],
    run: ({ p, i }) => {
      const t = trs([p.px, p.py, p.pz], [p.rx, p.ry, p.rz], [p.s, p.s, p.s]);
      return scenify(i.in).map((it) => ({ ...it, m: mul4(t, it.m) }) as SceneItem);
    },
  },
  {
    type: "array", label: "Массив", category: "Сцена", inputs: [inp("in", "Сцена", "scene")], out: "scene",
    params: [
      sel("mode", "Режим", ["Линейный", "Круговой", "Сетка"], 1),
      int("count", "Количество", 8, 1, 64),
      int("count2", "Рядов", 3, 1, 32, (q) => q.mode === 2),
      sel("axis", "Ось", ["X", "Y", "Z"], 1, (q) => q.mode === 1),
      num("radius", "Радиус", 38, 0, 300, 0.5, (q) => q.mode === 1),
      num("dx", "Шаг X", 20, -200, 200, 0.5, (q) => q.mode !== 1),
      num("dy", "Шаг Y", 0, -200, 200, 0.5, (q) => q.mode === 0),
      num("dz", "Шаг Z", 20, -200, 200, 0.5, (q) => q.mode === 2),
    ],
    run: ({ p, i }) => {
      const src = scenify(i.in);
      const out: SceneItem[] = [];
      const add = (t: number[]) => src.forEach((it) => out.push({ ...it, m: mul4(t, it.m) } as SceneItem));
      if (p.mode === 0) for (let k = 0; k < p.count; k++) add(trs([p.dx * k, p.dy * k, 0], [0, 0, 0], [1, 1, 1]));
      else if (p.mode === 1) {
        for (let k = 0; k < p.count; k++) {
          const a = (360 * k) / p.count;
          const rot = p.axis === 0 ? [a, 0, 0] : p.axis === 1 ? [0, a, 0] : [0, 0, a];
          const off = p.axis === 0 ? [0, p.radius, 0] : [p.radius, 0, 0];
          add(mul4(trs([0, 0, 0], rot, [1, 1, 1]), trs(off, [0, 0, 0], [1, 1, 1])));
        }
      } else for (let a = 0; a < p.count; a++) for (let b = 0; b < p.count2; b++) add(trs([p.dx * a, 0, p.dz * b], [0, 0, 0], [1, 1, 1]));
      return out;
    },
  },
  {
    type: "group", label: "Группа", category: "Сцена",
    inputs: [inp("a", "A", "scene", true), inp("b", "B", "scene", true), inp("c", "C", "scene", true), inp("d", "D", "scene", true)], out: "scene", params: [],
    run: ({ i }) => [...scenify(i.a), ...scenify(i.b), ...scenify(i.c), ...scenify(i.d)],
  },

  /* ---------------- Эффекты ---------------- */
  {
    type: "fx", label: "Эффект", category: "Эффекты", inputs: [], out: "scene",
    params: [
      sel("kind", "Тип", ["Огонь", "Дым", "Снег", "Дождь", "Искры"]),
      num("intensity", "Плотность", 1, 0.1, 3),
      num("size", "Радиус", 8, 0.5, 200, 0.5),
      num("height", "Высота", 20, 1, 200, 0.5),
      num("px", "X", 0, -300, 300, 0.5), num("py", "Y", 5, -300, 300, 0.5), num("pz", "Z", 0, -300, 300, 0.5),
    ],
    run: ({ p }) => {
      const kinds: FxKind[] = ["fire", "smoke", "snow", "rain", "sparks"];
      return [{ kind: "fx", fx: { kind: kinds[p.kind], intensity: p.intensity, size: p.size, height: p.height, color: "#ff7a1a" }, m: trs([p.px, p.py, p.pz], [0, 0, 0], [1, 1, 1]) }];
    },
  },
  {
    type: "light", label: "Свет", category: "Эффекты", inputs: [], out: "scene",
    params: [col("color", "Цвет", "#ffb070"), num("intensity", "Сила", 2, 0, 20, 0.1), num("px", "X", 0, -300, 300, 0.5), num("py", "Y", 30, -300, 300, 0.5), num("pz", "Z", 0, -300, 300, 0.5)],
    run: ({ p }) => [{ kind: "light", color: p.color, intensity: p.intensity, m: trs([p.px, p.py, p.pz], [0, 0, 0], [1, 1, 1]) }],
  },
];

export const NODE_MAP: Record<string, NodeDef> = Object.fromEntries(NODE_DEFS.map((d) => [d.type, d]));
export const CATEGORIES = [...new Set(NODE_DEFS.map((d) => d.category))];

export const PORT_COLORS: Record<PortType, string> = {
  tex: "#d6d6d6",
  mat: "#ff8a3d",
  mesh: "#5ec2ff",
  scene: "#a58bff",
  num: "#7bd88f",
};

export function defaultParams(type: string): Record<string, ParamValue> {
  const d = NODE_MAP[type];
  const o: Record<string, ParamValue> = {};
  d?.params.forEach((p) => (o[p.key] = p.def));
  return o;
}

export function canConnect(from: PortType, to: PortType) {
  return from === to || (from === "mesh" && to === "scene");
}

export { IDENTITY };
