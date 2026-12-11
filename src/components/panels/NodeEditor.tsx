"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { results, useLab } from "@/lab/store";
import { CATEGORIES, NODE_DEFS, NODE_MAP, PORT_COLORS } from "@/lab/nodes";
import type { MatData, Raster } from "@/lab/types";
import { rasterCanvas } from "../raster-draw";

const W = 172;
const HEAD = 24;
const ROW = 18;
const THUMB = 84;

function nodeHeight(type: string) {
  const d = NODE_MAP[type];
  const rows = Math.max(1, d.inputs.length);
  const thumb = d.out === "tex" || d.out === "mat" ? THUMB + 8 : 18;
  return HEAD + rows * ROW + thumb + 4;
}

export default function NodeEditor() {
  const graph = useLab((s) => s.graph);
  const selected = useLab((s) => s.selected);
  const res = useLab((s) => s.res);
  useLab((s) => s.rev);
  useLab((s) => s.histRev);
  const [view, setView] = useState({ x: 40, y: 30, k: 0.85 });
  const [conn, setConn] = useState<{ from: string; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ sx: number; sy: number; gx: number; gy: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });

  const toGraph = (cx: number, cy: number) => {
    const r = wrap.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.x) / v.k, y: (cy - r.top - v.y) / v.k };
  };

  const fit = () => {
    const el = wrap.current;
    if (!el || !graph.nodes.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of graph.nodes) {
      x0 = Math.min(x0, n.x);
      y0 = Math.min(y0, n.y);
      x1 = Math.max(x1, n.x + W);
      y1 = Math.max(y1, n.y + nodeHeight(n.type));
    }
    const k = Math.min(1.2, Math.min((el.clientWidth - 60) / (x1 - x0), (el.clientHeight - 60) / (y1 - y0)));
    setView({ k, x: (el.clientWidth - (x1 - x0) * k) / 2 - x0 * k, y: (el.clientHeight - (y1 - y0) * k) / 2 - y0 * k });
  };

  useEffect(() => {
    const t = setTimeout(fit, 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // колесо — масштаб вокруг курсора
  useEffect(() => {
    const el = wrap.current!;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = viewRef.current;
      const nk = Math.min(2, Math.max(0.2, v.k * Math.exp(-e.deltaY * 0.0012)));
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      setView({ k: nk, x: mx - ((mx - v.x) / v.k) * nk, y: my - ((my - v.y) / v.k) * nk });
    };
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, []);

  const portPos = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const n of graph.nodes) {
      const d = NODE_MAP[n.type];
      if (!d) continue;
      m.set(`o:${n.id}`, { x: n.x + W, y: n.y + HEAD / 2 });
      d.inputs.forEach((p, i) => m.set(`i:${n.id}:${p.id}`, { x: n.x, y: n.y + HEAD + i * ROW + ROW / 2 }));
    }
    return m;
  }, [graph.nodes]);

  const onBgDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("[data-node],[data-menu]")) return;
    setMenu(null);
    wrap.current?.focus();
    if (e.button === 2) return;
    useLab.getState().select(null);
    const sx = e.clientX, sy = e.clientY, v0 = viewRef.current;
    const move = (ev: PointerEvent) => setView({ ...v0, x: v0.x + ev.clientX - sx, y: v0.y + ev.clientY - sy });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const dragNode = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useLab.getState();
    st.select(id);
    const n = st.graph.nodes.find((x) => x.id === id)!;
    const sx = e.clientX, sy = e.clientY, nx = n.x, ny = n.y;
    const move = (ev: PointerEvent) => {
      const k = viewRef.current.k;
      st.moveNode(id, Math.round((nx + (ev.clientX - sx) / k) / 4) * 4, Math.round((ny + (ev.clientY - sy) / k) / 4) * 4);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const startConn = (e: React.PointerEvent, from: string) => {
    e.stopPropagation();
    e.preventDefault();
    const g = toGraph(e.clientX, e.clientY);
    setConn({ from, x: g.x, y: g.y });
    const move = (ev: PointerEvent) => {
      const p = toGraph(ev.clientX, ev.clientY);
      setConn({ from, x: p.x, y: p.y });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setConn(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const t = el?.closest("[data-port]") as HTMLElement | null;
      if (t && t.dataset.node) {
        const ok = useLab.getState().connect(from, t.dataset.node, t.dataset.port!);
        if (!ok) useLab.getState().say("Несовместимое соединение");
      } else if (!el?.closest("[data-node]")) {
        const r = wrap.current!.getBoundingClientRect();
        const p = toGraph(ev.clientX, ev.clientY);
        setMenu({ sx: ev.clientX - r.left, sy: ev.clientY - r.top, gx: p.x, gy: p.y });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const grabInput = (e: React.PointerEvent, nodeId: string, port: string) => {
    const edge = useLab.getState().graph.edges.find((x) => x.to === nodeId && x.toPort === port);
    if (!edge) return;
    useLab.getState().removeEdge(edge.id);
    startConn(e, edge.from);
  };

  const edgePath = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };

  return (
    <div
      ref={wrap}
      tabIndex={0}
      className="absolute inset-0 overflow-hidden outline-none"
      style={{
        backgroundImage: "radial-gradient(#23232a 1px, transparent 1px)",
        backgroundSize: `${22 * view.k}px ${22 * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
        touchAction: "none",
      }}
      onPointerDown={onBgDown}
      onContextMenu={(e) => {
        e.preventDefault();
        const r = wrap.current!.getBoundingClientRect();
        const p = toGraph(e.clientX, e.clientY);
        setMenu({ sx: e.clientX - r.left, sy: e.clientY - r.top, gx: p.x, gy: p.y });
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("[data-node],[data-menu]")) return;
        const r = wrap.current!.getBoundingClientRect();
        const p = toGraph(e.clientX, e.clientY);
        setMenu({ sx: e.clientX - r.left, sy: e.clientY - r.top, gx: p.x, gy: p.y });
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "INPUT") return;
        if ((e.key === "Delete" || e.key === "Backspace") && selected) useLab.getState().removeNodes([selected]);
        if (e.key.toLowerCase() === "f") fit();
        if (e.key === " ") {
          e.preventDefault();
          const r = wrap.current!.getBoundingClientRect();
          const p = toGraph(r.left + r.width / 2, r.top + r.height / 2);
          setMenu({ sx: r.width / 2 - 100, sy: 40, gx: p.x, gy: p.y });
        }
      }}
    >
      <div style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: "0 0", position: "absolute", left: 0, top: 0 }}>
        <svg width={1} height={1} style={{ position: "absolute", overflow: "visible", left: 0, top: 0 }}>
          {graph.edges.map((e) => {
            const a = portPos.get(`o:${e.from}`);
            const b = portPos.get(`i:${e.to}:${e.toPort}`);
            if (!a || !b) return null;
            const from = graph.nodes.find((n) => n.id === e.from);
            const color = from ? PORT_COLORS[NODE_MAP[from.type].out] : "#888";
            const d = edgePath(a, b);
            return (
              <g key={e.id}>
                <path d={d} fill="none" stroke={color} strokeOpacity={0.75} strokeWidth={1.4} />
                <path d={d} fill="none" stroke="transparent" strokeWidth={10} style={{ pointerEvents: "stroke", cursor: "pointer" }} onDoubleClick={() => useLab.getState().removeEdge(e.id)}>
                  <title>двойной клик — удалить связь</title>
                </path>
              </g>
            );
          })}
          {conn && portPos.get(`o:${conn.from}`) && <path d={edgePath(portPos.get(`o:${conn.from}`)!, conn)} fill="none" stroke="var(--acc)" strokeWidth={1.4} strokeDasharray="4 3" />}
        </svg>

        {graph.nodes.map((n) => {
          const d = NODE_MAP[n.type];
          if (!d) return null;
          const r = results.get(n.id);
          return (
            <div
              key={n.id}
              data-node={n.id}
              className={`gnode ${selected === n.id ? "sel" : ""} ${r?.error && !/загрузка/.test(r.error) ? "err" : ""}`}
              style={{ left: n.x, top: n.y, width: W }}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest("input,select,button,[data-port],[data-out]")) return;
                const st = useLab.getState();
                const next = st.viewPinned === n.id ? null : n.id;
                st.setViewPinned(next);
                st.say(next ? `3D: показан узел «${d.label}»` : "3D: снято закрепление");
              }}
              title="двойной клик — показать узел в 3D (⚲), повторно — снять"
            >
              <div className="flex items-center gap-2 px-2 cursor-grab" style={{ height: HEAD, borderBottom: "1px solid var(--line)", position: "relative" }} onPointerDown={(e) => dragNode(e, n.id)}>
                <span style={{ width: 6, height: 6, background: PORT_COLORS[d.out], borderRadius: 1 }} />
                <span className="truncate flex-1">{d.label}</span>
                {r && !r.error && <span className="dim text-[9px]">{r.ms < 1 ? "<1" : Math.round(r.ms)}ms</span>}
                <span className="port" data-out={n.id} style={{ right: -5, background: PORT_COLORS[d.out] }} onPointerDown={(e) => startConn(e, n.id)} />
              </div>
              {(d.inputs.length ? d.inputs : [null]).map((p, i) => (
                <div key={p?.id ?? "none"} className="relative px-3 dim" style={{ height: ROW, lineHeight: `${ROW}px` }}>
                  {p && (
                    <>
                      <span
                        className="port"
                        data-port={p.id}
                        data-node={n.id}
                        style={{ left: -5, background: PORT_COLORS[p.type], opacity: p.optional ? 0.6 : 1 }}
                        onPointerDown={(e) => grabInput(e, n.id, p.id)}
                      />
                      {p.label}
                      {p.optional && <span className="dimmer"> ·</span>}
                    </>
                  )}
                  {!p && i === 0 && <span className="dimmer">источник</span>}
                </div>
              ))}
              <div className="px-2 pb-1">
                {r?.error ? (
                  <div style={{ color: /загрузка/.test(r.error) ? "var(--dim)" : "var(--err)", fontSize: 10 }} className="truncate" title={r.error}>
                    {r.error}
                  </div>
                ) : (
                  <Thumb id={n.id} out={d.out} />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {menu && <AddMenu menu={menu} onClose={() => setMenu(null)} conn={null} />}

      <div
        className="absolute left-2 bottom-2 flex items-center gap-2 dim"
        style={{ pointerEvents: "none", maxWidth: "calc(100% - 340px)", overflow: "hidden" }}
      >
        <span className="whitespace-nowrap">
          {graph.nodes.length} узлов · {graph.edges.length} связей · {Math.round(view.k * 100)}%
        </span>
        <span className="dimmer truncate min-w-0">Двойной клик — в 3D · Пробел — добавить узел</span>
      </div>
      <div className="absolute right-2 bottom-2 flex items-center gap-1 overlay !p-[2px]" role="toolbar" aria-label="Инструменты графа">
        <button className="ghost" disabled={!useLab.getState().canUndo()} onClick={() => useLab.getState().undo()} title="Отменить (Ctrl+Z)">
          ↶
        </button>
        <button className="ghost" disabled={!useLab.getState().canRedo()} onClick={() => useLab.getState().redo()} title="Повторить (Ctrl+Shift+Z)">
          ↷
        </button>
        <button className="ghost" onClick={fit} title="Вписать (F)" aria-label="Вписать граф">
          ⌖
        </button>
        <span className="lbl ml-1" title="Разрешение процедурных текстур">tex</span>
        <span className="seg">
          {[128, 256, 512].map((r) => (
            <button key={r} className={res === r ? "on" : ""} onClick={() => useLab.getState().setRes(r)} title={`Разрешение текстур: ${r}px`} aria-pressed={res === r}>
              {r}
            </button>
          ))}
        </span>
        <button className="primary" onClick={() => setMenu({ sx: 20, sy: 30, gx: toGraph(wrap.current!.getBoundingClientRect().left + 200, wrap.current!.getBoundingClientRect().top + 120).x, gy: toGraph(0, wrap.current!.getBoundingClientRect().top + 120).y })}>
          + узел
        </button>
      </div>
    </div>
  );
}

function Thumb({ id, out }: { id: string; out: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const v = results.get(id)?.value;
  useEffect(() => {
    const c = ref.current;
    if (!c || !v) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    let r: Raster | null = null;
    if (out === "tex") r = v as Raster;
    else if (out === "mat") {
      const m = v as MatData;
      r = m.albedo;
      if (!r) {
        ctx.fillStyle = `rgb(${m.color.map((x) => Math.round(x * 255)).join(",")})`;
        ctx.fillRect(0, 0, c.width, c.height);
      }
    }
    if (r) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(rasterCanvas(r), 0, 0, c.width, c.height);
    }
  });
  if (!v) return <div className="dimmer" style={{ height: 14 }}>—</div>;
  if (out === "tex" || out === "mat") return <canvas ref={ref} width={THUMB * 2} height={THUMB * 2} style={{ width: THUMB, height: THUMB, display: "block", border: "1px solid var(--line)" }} />;
  if (out === "mesh") {
    const m = v as { idx: Uint32Array; name?: string };
    return <div className="dim truncate">{m.name ?? "mesh"} · {Math.round(m.idx.length / 3)} △</div>;
  }
  if (out === "scene") return <div className="dim">{(v as unknown[]).length} эл.</div>;
  return null;
}

function AddMenu({ menu, onClose }: { menu: { sx: number; sy: number; gx: number; gy: number }; onClose: () => void; conn: null }) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const list = NODE_DEFS.filter((d) => (d.label + d.type + d.category).toLowerCase().includes(q.toLowerCase()));
  return (
    <div data-menu className="menu" style={{ left: Math.max(4, menu.sx), top: Math.max(4, menu.sy), width: 230 }} onPointerDown={(e) => e.stopPropagation()}>
      <input
        ref={ref}
        type="text"
        value={q}
        placeholder="добавить узел…"
        className="w-full mb-1"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && list[0]) {
            useLab.getState().addNode(list[0].type, menu.gx, menu.gy);
            onClose();
          }
          e.stopPropagation();
        }}
      />
      <div className="max-h-[300px] overflow-auto">
        {CATEGORIES.map((c) => {
          const items = list.filter((d) => d.category === c);
          if (!items.length) return null;
          return (
            <div key={c}>
              <div className="lbl px-2 pt-1">{c}</div>
              {items.map((d) => (
                <button
                  key={d.type}
                  onClick={() => {
                    useLab.getState().addNode(d.type, menu.gx, menu.gy);
                    onClose();
                  }}
                >
                  <span>{d.label}</span>
                  <span style={{ color: PORT_COLORS[d.out] }}>●</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
