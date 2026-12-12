/** Раскладка рабочего пространства: дерево разделителей и групп вкладок (панелей). */

export type PanelKind = "nodes" | "viewport" | "image" | "game" | "inspector" | "library" | "registry";

export const PANEL_META: Record<PanelKind, { label: string; hint: string }> = {
  nodes: { label: "Узлы", hint: "граф: генераторы → материалы → сцена" },
  viewport: { label: "3D", hint: "просмотр выбранного узла" },
  image: { label: "Изображение", hint: "карты и текстуры выбранного узла" },
  game: { label: "Игра", hint: "бесконечный процедурный мир от первого лица" },
  inspector: { label: "Параметры", hint: "параметры выбранного узла" },
  library: { label: "Библиотека", hint: "детали и материалы из репозиториев" },
  registry: { label: "Реестр", hint: "репозитории Ulyanique, обновления, контракты" },
};

export interface PanelRef {
  id: string;
  kind: PanelKind;
}
export interface TabsNode {
  t: "tabs";
  id: string;
  tabs: PanelRef[];
  active: string;
}
export interface SplitNode {
  t: "split";
  id: string;
  dir: "row" | "col";
  ratio: number;
  a: Layout;
  b: Layout;
}
export type Layout = TabsNode | SplitNode;
export type DropZone = "center" | "left" | "right" | "top" | "bottom";

let seq = 0;
export const lid = (p = "p") => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export const tabs = (...kinds: PanelKind[]): TabsNode => {
  const t = kinds.map((kind) => ({ id: lid(), kind }));
  return { t: "tabs", id: lid("g"), tabs: t, active: t[0].id };
};
export const split = (dir: "row" | "col", ratio: number, a: Layout, b: Layout): SplitNode => ({ t: "split", id: lid("s"), dir, ratio, a, b });

export const PRESETS: Record<string, () => Layout> = {
  "Лаборатория": () => split("row", 0.5, tabs("nodes"), split("col", 0.58, tabs("viewport"), split("row", 0.5, tabs("image"), tabs("inspector", "library")))),
  "Узлы": () => split("row", 0.72, tabs("nodes"), split("col", 0.5, tabs("inspector"), tabs("image"))),
  "Студия": () => split("row", 0.2, tabs("library"), split("row", 0.74, tabs("viewport"), split("col", 0.5, tabs("inspector"), tabs("image")))),
  "Игра": () => tabs("game"),
  "Микс": () => split("row", 0.5, split("col", 0.6, tabs("nodes"), tabs("inspector", "image")), split("col", 0.5, tabs("game"), tabs("viewport"))),
  "Реестр": () => split("row", 0.62, tabs("registry"), split("col", 0.5, tabs("library"), tabs("viewport"))),
};

export function walk(l: Layout, fn: (n: Layout) => void) {
  fn(l);
  if (l.t === "split") {
    walk(l.a, fn);
    walk(l.b, fn);
  }
}

export function allTabs(l: Layout): TabsNode[] {
  const o: TabsNode[] = [];
  walk(l, (n) => n.t === "tabs" && o.push(n));
  return o;
}

export function findPanel(l: Layout, panelId: string): { group: TabsNode; panel: PanelRef } | null {
  for (const g of allTabs(l)) {
    const p = g.tabs.find((x) => x.id === panelId);
    if (p) return { group: g, panel: p };
  }
  return null;
}

function mapNode(l: Layout, id: string, fn: (n: Layout) => Layout | null): Layout | null {
  if (l.id === id) return fn(l);
  if (l.t === "tabs") return l;
  const a = mapNode(l.a, id, fn);
  const b = mapNode(l.b, id, fn);
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  if (a === l.a && b === l.b) return l;
  return { ...l, a, b };
}

export function removePanel(l: Layout, panelId: string): Layout | null {
  const f = findPanel(l, panelId);
  if (!f) return l;
  return mapNode(l, f.group.id, (n) => {
    const g = n as TabsNode;
    const rest = g.tabs.filter((t) => t.id !== panelId);
    if (!rest.length) return null;
    return { ...g, tabs: rest, active: g.active === panelId ? rest[Math.max(0, g.tabs.findIndex((t) => t.id === panelId) - 1)].id : g.active };
  });
}

export function addTab(l: Layout, groupId: string, ref: PanelRef): Layout {
  return mapNode(l, groupId, (n) => ({ ...(n as TabsNode), tabs: [...(n as TabsNode).tabs, ref], active: ref.id }))!;
}

export function splitGroup(l: Layout, groupId: string, dir: "row" | "col", ref: PanelRef, before = false): Layout {
  return mapNode(l, groupId, (n) => {
    const fresh: TabsNode = { t: "tabs", id: lid("g"), tabs: [ref], active: ref.id };
    return split(dir, 0.5, before ? fresh : n, before ? n : fresh);
  })!;
}

export function setActive(l: Layout, groupId: string, panelId: string): Layout {
  return mapNode(l, groupId, (n) => ({ ...(n as TabsNode), active: panelId }))!;
}

export function setRatio(l: Layout, splitId: string, ratio: number): Layout {
  return mapNode(l, splitId, (n) => ({ ...(n as SplitNode), ratio: Math.min(0.9, Math.max(0.1, ratio)) }))!;
}

export function setKind(l: Layout, panelId: string, kind: PanelKind): Layout {
  const f = findPanel(l, panelId);
  if (!f) return l;
  return mapNode(l, f.group.id, (n) => ({ ...(n as TabsNode), tabs: (n as TabsNode).tabs.map((t) => (t.id === panelId ? { ...t, kind } : t)) }))!;
}

export function movePanel(l: Layout, panelId: string, targetGroupId: string, zone: DropZone): Layout {
  const f = findPanel(l, panelId);
  if (!f) return l;
  if (f.group.id === targetGroupId && (f.group.tabs.length === 1 || zone === "center")) return l;
  const ref = f.panel;
  const removed = removePanel(l, panelId);
  if (!removed) return l;
  if (zone === "center") return addTab(removed, targetGroupId, ref);
  const dir = zone === "left" || zone === "right" ? "row" : "col";
  return splitGroup(removed, targetGroupId, dir, ref, zone === "left" || zone === "top");
}

const MAX_LAYOUT_DEPTH = 32;
const MAX_LAYOUT_NODES = 255;
const MAX_PANELS = 256;
const MAX_TABS_PER_GROUP = 64;
const MAX_ID_LENGTH = 128;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

/** Validate persisted layouts before either storing them or hydrating the UI. */
export function validLayout(l: unknown): l is Layout {
  const seenIds = new Set<string>();
  let nodeCount = 0;
  let panelCount = 0;

  const uniqueId = (value: unknown): value is string => {
    if (!validId(value) || seenIds.has(value)) return false;
    seenIds.add(value);
    return true;
  };

  const check = (value: unknown, depth: number): value is Layout => {
    if (!isRecord(value) || depth > MAX_LAYOUT_DEPTH || ++nodeCount > MAX_LAYOUT_NODES || !uniqueId(value.id)) return false;
    if (value.t === "tabs") {
      if (!Array.isArray(value.tabs) || value.tabs.length < 1 || value.tabs.length > MAX_TABS_PER_GROUP) return false;
      const panelIds = new Set<string>();
      for (const panel of value.tabs) {
        if (!isRecord(panel) || !uniqueId(panel.id) || typeof panel.kind !== "string" || !Object.hasOwn(PANEL_META, panel.kind)) return false;
        panelIds.add(panel.id);
        if (++panelCount > MAX_PANELS) return false;
      }
      return typeof value.active === "string" && panelIds.has(value.active);
    }
    if (value.t !== "split" || (value.dir !== "row" && value.dir !== "col")) return false;
    if (typeof value.ratio !== "number" || !Number.isFinite(value.ratio) || value.ratio <= 0 || value.ratio >= 1) return false;
    return check(value.a, depth + 1) && check(value.b, depth + 1);
  };

  try {
    return check(l, 0);
  } catch {
    return false;
  }
}
