/**
 * Контракты — то, что делает стеки совместимыми. Репозиторий не обязан использовать наш код:
 * достаточно, чтобы его вывод описывался одним из контрактов (JSON-схемой или типом данных),
 * тогда реестр подключает его как поставщика (provider) соответствующей возможности.
 */
export interface Contract {
  id: string;
  title: string;
  shape: string;
  producers: string;
  consumers: string;
  status: "live" | "adapter" | "planned";
}

export const CONTRACTS: Contract[] = [
  {
    id: "part/1",
    title: "Деталь каталога",
    shape: "JSON: id, kind, table, params, derive, bodies[solid{revolve|extrude|loft|thread|pattern|csg}] — мм, ось Z",
    producers: "parts.lab.proto-1..4 (каталог ISO/DIN/ГОСТ)",
    consumers: "узел «ISO деталь», игра (монументы), сборки станков",
    status: "adapter",
  },
  {
    id: "mesh/1",
    title: "Меш",
    shape: "pos/nor/uv: Float32Array, idx: Uint32Array — индексированные треугольники",
    producers: "узлы part, primitive, heightmesh",
    consumers: "узел «Объект», 3D-панель, игра",
    status: "live",
  },
  {
    id: "tex/1",
    title: "Растр",
    shape: "Float32 w×h×(1|3), бесшовный в [0,1)², периодические генераторы",
    producers: "noise, voronoi, bricks, gradient, ramp, warp…",
    consumers: "pbr, normal, heightmesh, панель «Изображение»",
    status: "live",
  },
  {
    id: "material/1",
    title: "PBR материал (procmat/1)",
    shape: "JSON-граф: noise|voronoi|levels|math|ramp|mix|warp|… → output{color,roughness,metalness,height,ao}",
    producers: "mat.lab.proto-1 (63 материала), mat.lab.proto-2 (GPU-бейкер)",
    consumers: "узел «Материал из репозитория», терраин игры",
    status: "adapter",
  },
  {
    id: "fx/1",
    title: "Эффект",
    shape: "{kind: fire|smoke|snow|rain|sparks, intensity, size, height} → GPU-частицы без CPU-симуляции",
    producers: "узел «Эффект»; fx.lab.proto-1/2 (граф эффектов) — адаптер в ROADMAP",
    consumers: "сцена, игра (костры, погода)",
    status: "live",
  },
  {
    id: "scene/1",
    title: "Сцена",
    shape: "[{kind: mesh|fx|light, m: mat4, …}] — плоский список с матрицами",
    producers: "object, array, transform, group, fx, light",
    consumers: "3D-панель; экспорт glTF — ROADMAP",
    status: "live",
  },
  {
    id: "graph/1",
    title: "Граф лаборатории",
    shape: "{schema:'lab.graph/1', nodes[{id,type,x,y,params}], edges[{from,to,toPort}]}",
    producers: "редактор узлов, сохранённые рабочие пространства",
    consumers: "любой клиент: граф — это данные",
    status: "live",
  },
  {
    id: "world/1",
    title: "Мир",
    shape: "height(x,z), биомы, правила расстановки; чанки 64 м, детерминированные от seed",
    producers: "встроенный генератор игры; ProceduralPlanet(s), tiny-planet, procedural-worlds — адаптеры в ROADMAP",
    consumers: "игра от первого лица",
    status: "adapter",
  },
  {
    id: "timeline/1",
    title: "Таймлайн / кинематография",
    shape: "камеры, ключи, рендер в видео",
    producers: "cinematic.lab.proto-*, circle.animaation",
    consumers: "—",
    status: "planned",
  },
  {
    id: "render/1",
    title: "Рендер-модуль",
    shape: "WebGL2/WebGPU/Rust+wgpu: виртуальная геометрия, GI, океан, сплаты",
    producers: "solstice, open-water, spark, vork",
    consumers: "—",
    status: "planned",
  },
];
