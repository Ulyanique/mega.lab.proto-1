"use client";
import { create } from "zustand";
import { evaluateGraph, demoGraph, newNode, uid, type EvalEntry } from "./engine";
import { onLibraryChange } from "./library";
import { NODE_MAP, canConnect } from "./nodes";
import {
  PRESETS, addTab, findPanel, lid, movePanel, removePanel, setActive, setKind, setRatio, splitGroup, validLayout, allTabs,
  type DropZone, type Layout, type PanelKind,
} from "./layout";
import type { GNode, Graph, MatData, ParamValue } from "./types";

/** Результаты вычислений живут вне состояния (большие буферы), в состоянии — только ревизия. */
export let results = new Map<string, EvalEntry>();

const LS_LAYOUT = "megalab.layout.v1";
const LS_GRAPH = "megalab.graph.v1";
const LS_META = "megalab.meta.v1";

interface State {
  hydrated: boolean;
  /** 3D: «общий вид» (scene) или «следовать за выбором» (selection). */
  viewMode: "scene" | "selection";
  /** 3D: явно закреплённый узел (перебивает режим). */
  viewPinned: string | null;
  layout: Layout;
  maximized: string | null;
  focusGroup: string | null;
  workspace: string;
  graph: Graph;
  selected: string | null;
  res: number;
  rev: number;
  published: MatData | null;
  publishedFrom: string | null;
  toast: string | null;
  /** Растёт при каждом изменении истории — по нему UI знает, доступны ли undo/redo. */
  histRev: number;

  hydrate: () => void;
  setViewMode: (mode: "scene" | "selection") => void;
  setViewPinned: (id: string | null) => void;
  setLayout: (l: Layout, name?: string) => void;
  preset: (name: string) => void;
  addPanel: (kind: PanelKind) => void;
  splitPanel: (panelId: string, dir: "row" | "col", kind: PanelKind) => void;
  closePanel: (panelId: string) => void;
  activate: (groupId: string, panelId: string) => void;
  changeKind: (panelId: string, kind: PanelKind) => void;
  dropPanel: (panelId: string, groupId: string, zone: DropZone) => void;
  resize: (splitId: string, ratio: number) => void;
  toggleMax: (panelId: string) => void;

  setGraph: (g: Graph) => void;
  addNode: (type: string, x: number, y: number, params?: Record<string, ParamValue>) => GNode;
  moveNode: (id: string, x: number, y: number) => void;
  removeNodes: (ids: string[]) => void;
  connect: (from: string, to: string, toPort: string) => boolean;
  removeEdge: (id: string) => void;
  setParam: (id: string, key: string, v: ParamValue) => void;
  select: (id: string | null) => void;
  setRes: (r: number) => void;
  recompute: () => void;
  publish: (nodeId: string | null) => void;
  say: (msg: string) => void;

  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  copyNode: (id?: string | null) => boolean;
  pasteNode: () => void;
}

let timer: ReturnType<typeof setTimeout> | null = null;

/* ------------------------- история изменений графа ------------------------- */

const HISTORY_LIMIT = 60;
/** Изменения одного параметра/перетаскивания подряд склеиваем в один шаг истории. */
const COALESCE_MS = 700;

interface History {
  past: Graph[];
  future: Graph[];
  /** ключ последней склейки и время — чтобы слайдер не рождал 300 шагов undo */
  lastKey: string | null;
  lastAt: number;
}

const history: History = { past: [], future: [], lastKey: null, lastAt: 0 };

let clipboard: { node: GNode; edges: { id: string; from: string; to: string; toPort: string }[] } | null = null;

function pushHistory(prev: Graph, coalesceKey?: string) {
  const now = Date.now();
  if (coalesceKey && history.lastKey === coalesceKey && now - history.lastAt < COALESCE_MS) {
    history.lastAt = now;
    return;
  }
  history.past.push(prev);
  if (history.past.length > HISTORY_LIMIT) history.past.shift();
  history.future = [];
  history.lastKey = coalesceKey ?? null;
  history.lastAt = now;
}

export const useLab = create<State>((set, get) => ({
  hydrated: false,
  viewMode: "scene",
  viewPinned: null,
  layout: PRESETS["Лаборатория"](),
  maximized: null,
  focusGroup: null,
  workspace: "Лаборатория",
  graph: demoGraph(),
  selected: null,
  res: 256,
  rev: 0,
  published: null,
  publishedFrom: null,
  toast: null,
  histRev: 0,

  hydrate: () => {
    try {
      const l = JSON.parse(localStorage.getItem(LS_LAYOUT) ?? "null");
      const g = JSON.parse(localStorage.getItem(LS_GRAPH) ?? "null") as Graph | null;
      const m = JSON.parse(localStorage.getItem(LS_META) ?? "null") as
        | { workspace?: string; res?: number; viewMode?: "scene" | "selection"; viewPinned?: string | null }
        | null;
      set({
        layout: validLayout(l) ? l : get().layout,
        graph: g && g.schema === "lab.graph/1" && Array.isArray(g.nodes) ? g : get().graph,
        workspace: m?.workspace ?? get().workspace,
        res: m?.res ?? get().res,
        viewMode: m?.viewMode === "selection" ? "selection" : m?.viewMode === "scene" ? "scene" : get().viewMode,
        viewPinned: m?.viewPinned ?? get().viewPinned,
        hydrated: true,
      });
    } catch {
      set({ hydrated: true });
    }
    get().recompute();
  },

  setLayout: (layout, name) => set({ layout, workspace: name ?? get().workspace, maximized: null }),
  setViewMode: (viewMode) => set({ viewMode }),
  setViewPinned: (viewPinned) => set({ viewPinned }),
  preset: (name) => {
    const f = PRESETS[name];
    if (f) set({ layout: f(), workspace: name, maximized: null });
  },
  addPanel: (kind) => {
    const { layout, focusGroup } = get();
    const groups = allTabs(layout);
    const target = groups.find((g) => g.id === focusGroup) ?? groups[groups.length - 1];
    set({ layout: addTab(layout, target.id, { id: lid(), kind }) });
  },
  splitPanel: (panelId, dir, kind) => {
    const f = findPanel(get().layout, panelId);
    if (f) set({ layout: splitGroup(get().layout, f.group.id, dir, { id: lid(), kind }) });
  },
  closePanel: (panelId) => {
    const l = removePanel(get().layout, panelId);
    set({ layout: l ?? PRESETS["Лаборатория"](), maximized: get().maximized === panelId ? null : get().maximized });
  },
  activate: (groupId, panelId) => set({ layout: setActive(get().layout, groupId, panelId), focusGroup: groupId }),
  changeKind: (panelId, kind) => set({ layout: setKind(get().layout, panelId, kind) }),
  dropPanel: (panelId, groupId, zone) => set({ layout: movePanel(get().layout, panelId, groupId, zone), focusGroup: groupId }),
  resize: (splitId, ratio) => set({ layout: setRatio(get().layout, splitId, ratio) }),
  toggleMax: (panelId) => set({ maximized: get().maximized === panelId ? null : panelId }),

  setGraph: (graph) => {
    pushHistory(get().graph);
    set({ graph, selected: null, histRev: get().histRev + 1 });
    get().recompute();
  },
  addNode: (type, x, y, params) => {
    const n = newNode(type, x, y, params);
    pushHistory(get().graph);
    set({ graph: { ...get().graph, nodes: [...get().graph.nodes, n] }, selected: n.id, histRev: get().histRev + 1 });
    get().recompute();
    return n;
  },
  moveNode: (id, x, y) => {
    pushHistory(get().graph, `move:${id}`);
    set({ graph: { ...get().graph, nodes: get().graph.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) }, histRev: get().histRev + 1 });
  },
  removeNodes: (ids) => {
    const g = get().graph;
    if (!ids.length) return;
    pushHistory(g);
    set({
      graph: { ...g, nodes: g.nodes.filter((n) => !ids.includes(n.id)), edges: g.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to)) },
      selected: ids.includes(get().selected ?? "") ? null : get().selected,
      histRev: get().histRev + 1,
    });
    get().recompute();
  },
  connect: (from, to, toPort) => {
    const g = get().graph;
    const a = g.nodes.find((n) => n.id === from);
    const b = g.nodes.find((n) => n.id === to);
    if (!a || !b || from === to) return false;
    const da = NODE_MAP[a.type], db = NODE_MAP[b.type];
    const port = db?.inputs.find((p) => p.id === toPort);
    if (!da || !port || !canConnect(da.out, port.type)) return false;
    // защита от циклов
    const hasPath = (x: string, y: string): boolean => x === y || g.edges.filter((e) => e.from === x).some((e) => hasPath(e.to, y));
    if (hasPath(to, from)) return false;
    pushHistory(g);
    set({
      graph: { ...g, edges: [...g.edges.filter((e) => !(e.to === to && e.toPort === toPort)), { id: uid("e"), from, to, toPort }] },
      histRev: get().histRev + 1,
    });
    get().recompute();
    return true;
  },
  removeEdge: (id) => {
    pushHistory(get().graph);
    set({ graph: { ...get().graph, edges: get().graph.edges.filter((e) => e.id !== id) }, histRev: get().histRev + 1 });
    get().recompute();
  },
  setParam: (id, key, v) => {
    pushHistory(get().graph, `param:${id}:${key}`);
    set({
      graph: { ...get().graph, nodes: get().graph.nodes.map((n) => (n.id === id ? { ...n, params: { ...n.params, [key]: v } } : n)) },
      histRev: get().histRev + 1,
    });
    get().recompute();
  },
  select: (selected) => set({ selected }),
  setRes: (res) => {
    set({ res });
    get().recompute();
  },
  recompute: () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const { graph, res } = get();
      results = evaluateGraph(graph, res);
      set({ rev: get().rev + 1 });
    }, 30);
  },
  publish: (nodeId) => {
    if (!nodeId) return set({ published: null, publishedFrom: null });
    const v = results.get(nodeId)?.value;
    if (v && typeof v === "object" && !Array.isArray(v) && "rough" in v) {
      set({ published: v as MatData, publishedFrom: nodeId });
      get().say("Материал опубликован в игру");
    } else get().say("Выберите узел материала (PBR / материал из репозитория)");
  },
  say: (toast) => {
    set({ toast });
    setTimeout(() => get().toast === toast && set({ toast: null }), 2600);
  },

  undo: () => {
    const prev = history.past.pop();
    if (!prev) return;
    history.future.push(get().graph);
    history.lastKey = null;
    set({ graph: prev, selected: null, histRev: get().histRev + 1 });
    get().recompute();
  },
  redo: () => {
    const next = history.future.pop();
    if (!next) return;
    history.past.push(get().graph);
    history.lastKey = null;
    set({ graph: next, selected: null, histRev: get().histRev + 1 });
    get().recompute();
  },
  canUndo: () => history.past.length > 0,
  canRedo: () => history.future.length > 0,

  copyNode: (id) => {
    const nodeId = id ?? get().selected;
    const node = get().graph.nodes.find((n) => n.id === nodeId);
    if (!node) {
      get().say("Выберите узел, чтобы скопировать");
      return false;
    }
    const edges = get().graph.edges.filter((e) => e.from === node.id || e.to === node.id);
    clipboard = { node: { ...node, params: { ...node.params } }, edges };
    get().say(`Скопирован узел «${NODE_MAP[node.type]?.label ?? node.type}»`);
    return true;
  },
  pasteNode: () => {
    if (!clipboard) {
      get().say("Буфер пуст: скопируйте узел (Ctrl+C)");
      return;
    }
    const g = get().graph;
    const src = clipboard.node;
    const clone: GNode = { ...src, id: uid(), x: src.x + 36, y: src.y + 36, params: { ...src.params } };
    pushHistory(g);
    set({
      graph: { ...g, nodes: [...g.nodes, clone] },
      selected: clone.id,
      histRev: get().histRev + 1,
    });
    clipboard = { ...clipboard, node: clone };
    get().recompute();
    get().say(`Вставлен узел «${NODE_MAP[clone.type]?.label ?? clone.type}»`);
  },
}));

if (typeof window !== "undefined") {
  let saveT: ReturnType<typeof setTimeout> | null = null;
  useLab.subscribe((s, prev) => {
    if (!s.hydrated) return;
    if (
      s.layout === prev.layout &&
      s.graph === prev.graph &&
      s.workspace === prev.workspace &&
      s.res === prev.res &&
      s.viewMode === prev.viewMode &&
      s.viewPinned === prev.viewPinned
    )
      return;
    if (saveT) clearTimeout(saveT);
    saveT = setTimeout(() => {
      try {
        localStorage.setItem(LS_LAYOUT, JSON.stringify(s.layout));
        localStorage.setItem(LS_GRAPH, JSON.stringify(s.graph));
        localStorage.setItem(LS_META, JSON.stringify({ workspace: s.workspace, res: s.res, viewMode: s.viewMode, viewPinned: s.viewPinned }));
      } catch {
        /* квота */
      }
    }, 400);
  });
  // асинхронные образцы библиотеки → пересчёт графа
  onLibraryChange(() => useLab.getState().recompute());
}
