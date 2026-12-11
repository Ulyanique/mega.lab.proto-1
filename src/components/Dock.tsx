"use client";
import dynamic from "next/dynamic";
import { useRef, useState, type ComponentType } from "react";
import { create } from "zustand";
import { PANEL_META, type DropZone, type Layout, type PanelKind, type TabsNode } from "@/lab/layout";
import { useLab } from "@/lab/store";
import { Menu } from "./ui";
import NodeEditor from "./panels/NodeEditor";
import Inspector from "./panels/Inspector";
import ImageView from "./panels/ImageView";
import Library from "./panels/Library";
import Registry from "./panels/Registry";

const Viewport3D = dynamic(() => import("./panels/Viewport3D"), { ssr: false });
const GamePanel = dynamic(() => import("./panels/GamePanel"), { ssr: false });

 
export const PANELS: Record<PanelKind, ComponentType<any>> = {
  nodes: NodeEditor,
  viewport: Viewport3D,
  image: ImageView,
  game: GamePanel,
  inspector: Inspector,
  library: Library,
  registry: Registry,
};

const useDrag = create<{ id: string | null; set: (id: string | null) => void }>((set) => ({ id: null, set: (id) => set({ id }) }));

export function LayoutView({ node }: { node: Layout }) {
  if (node.t === "tabs") return <Group g={node} />;
  return <Split node={node} />;
}

function Split({ node }: { node: Extract<Layout, { t: "split" }> }) {
  const resize = useLab((s) => s.resize);
  const ref = useRef<HTMLDivElement>(null);
  const row = node.dir === "row";
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = ref.current!;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      resize(node.id, row ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height);
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };
  return (
    <div ref={ref} className="flex w-full h-full min-w-0 min-h-0" style={{ flexDirection: row ? "row" : "column" }}>
      <div style={{ flex: `${node.ratio} 1 0`, minWidth: 0, minHeight: 0 }} className="relative">
        <LayoutView node={node.a} />
      </div>
      <div
        onPointerDown={onDown}
        onDoubleClick={() => resize(node.id, 0.5)}
        role="separator"
        aria-orientation={row ? "vertical" : "horizontal"}
        title="Тяните, чтобы изменить размер · двойной клик — поровну"
        className="shrink-0 z-10 hover:bg-[var(--acc)] active:bg-[var(--acc)] transition-colors"
        style={{ background: "var(--line)", [row ? "width" : "height"]: 3, cursor: row ? "col-resize" : "row-resize" }}
      />
      <div style={{ flex: `${1 - node.ratio} 1 0`, minWidth: 0, minHeight: 0 }} className="relative">
        <LayoutView node={node.b} />
      </div>
    </div>
  );
}

function Group({ g }: { g: TabsNode }) {
  const { activate, closePanel, changeKind, splitPanel, toggleMax, dropPanel } = useLab.getState();
  const focus = useLab((s) => s.focusGroup === g.id);
  const dragId = useDrag((s) => s.id);
  const active = g.tabs.find((t) => t.id === g.active) ?? g.tabs[0];
  const Body = PANELS[active.kind];
  return (
    <div className="flex flex-col w-full h-full min-w-0 min-h-0" style={{ background: "var(--panel)" }} onMouseDown={() => useLab.setState({ focusGroup: g.id })}>
      <div className="flex shrink-0 items-stretch overflow-hidden" style={{ background: "#09090b", borderBottom: "1px solid var(--line)" }}>
        {g.tabs.map((t) => (
          <div
            key={t.id}
            className={`tab ${t.id === active.id ? "active" : ""}`}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("text/plain", t.id);
              e.dataTransfer.effectAllowed = "move";
              useDrag.getState().set(t.id);
            }}
            onDragEnd={() => useDrag.getState().set(null)}
            onClick={() => activate(g.id, t.id)}
          >
            <span style={{ color: focus && t.id === active.id ? "var(--acc)" : undefined }}>{PANEL_META[t.kind].label}</span>
            {g.tabs.length > 1 && (
              <span
                className="dim hover:text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  closePanel(t.id);
                }}
              >
                ×
              </span>
            )}
          </div>
        ))}
        <div className="flex-1" />
        <button className="ghost" title="Развернуть (Alt+Enter)" onClick={() => toggleMax(active.id)}>
          ⤢
        </button>
        <Menu label="⋯" align="right" title="Панель">
          {(close) => (
            <>
              <div className="item lbl">Вид панели</div>
              {(Object.keys(PANEL_META) as PanelKind[]).map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    changeKind(active.id, k);
                    close();
                  }}
                >
                  <span style={{ color: k === active.kind ? "var(--acc)" : undefined }}>{PANEL_META[k].label}</span>
                </button>
              ))}
              <hr />
              <button onClick={() => (splitPanel(active.id, "row", active.kind), close())}>Дублировать вправо</button>
              <button onClick={() => (splitPanel(active.id, "col", active.kind), close())}>Дублировать вниз</button>
              <button onClick={() => (toggleMax(active.id), close())}>Развернуть</button>
              <button onClick={() => (closePanel(active.id), close())}>Закрыть</button>
            </>
          )}
        </Menu>
      </div>
      <div className="relative flex-1 min-h-0">
        <Body key={active.id} panelId={active.id} />
        {dragId && <DropOverlay onDrop={(zone) => (dropPanel(dragId, g.id, zone), useDrag.getState().set(null))} />}
      </div>
    </div>
  );
}

function DropOverlay({ onDrop }: { onDrop: (z: DropZone) => void }) {
  const [zone, setZone] = useState<DropZone>("center");
  const calc = (e: React.DragEvent): DropZone => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0.25) return "left";
    if (x > 0.75) return "right";
    if (y < 0.25) return "top";
    if (y > 0.75) return "bottom";
    return "center";
  };
  const box: Record<DropZone, React.CSSProperties> = {
    center: { inset: 6 },
    left: { left: 0, top: 0, bottom: 0, width: "50%" },
    right: { right: 0, top: 0, bottom: 0, width: "50%" },
    top: { left: 0, right: 0, top: 0, height: "50%" },
    bottom: { left: 0, right: 0, bottom: 0, height: "50%" },
  };
  return (
    <div
      className="absolute inset-0 z-40"
      onDragOver={(e) => {
        e.preventDefault();
        setZone(calc(e));
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(calc(e));
      }}
    >
      <div className="absolute" style={{ ...box[zone], background: "#ff6a2b22", border: "1px solid var(--acc)", pointerEvents: "none" }} />
    </div>
  );
}
