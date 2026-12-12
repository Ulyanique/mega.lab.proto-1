"use client";
import { useEffect, useState } from "react";
import { results, useLab } from "@/lab/store";
import { NODE_MAP, PORT_COLORS, type ParamDef } from "@/lab/nodes";
import { KEY_SIZES, THRUST_BEARING_SIZES } from "@/lab/parts";
import { getList, onLibraryChange } from "@/lab/library";
import type { ParamValue } from "@/lab/types";
import { Empty } from "../ui";
import { exportValue, supportsExport } from "@/lib/export-actions";

export default function Inspector(_props: { panelId?: string }) {
  void _props;
  const selected = useLab((s) => s.selected);
  const graph = useLab((s) => s.graph);
  useLab((s) => s.rev);
  const node = graph.nodes.find((n) => n.id === selected);
  const def = node && NODE_MAP[node.type];
  const [, force] = useState(0);
  useEffect(() => onLibraryChange(() => force((x) => x + 1)), []);

  if (!node || !def) {
    return (
      <div className="absolute inset-0 overflow-auto p-4">
        <div className="text-[13px] mb-1">Параметры узла</div>
        <div className="dim mb-4">Выберите узел в графе — здесь появятся его параметры и экспорт.</div>
        <div className="lbl mb-1">Быстрые действия</div>
        {[
          ["Добавить узел", "Пробел · ПКМ"],
          ["Удалить узел", "Del"],
          ["Вписать граф", "F"],
          ["Копировать / вставить", "Ctrl+C / V"],
          ["Отменить / повторить", "Ctrl+Z / Shift+Z"],
          ["Развернуть панель", "Alt+Enter"],
        ].map(([a, k]) => (
          <div key={a} className="hint-row">
            <span>{a}</span>
            <kbd>{k}</kbd>
          </div>
        ))}
      </div>
    );
  }
  const r = results.get(node.id);
  const st = useLab.getState();
  const visible = def.params.filter((p) => !p.when || p.when(node.params));

  return (
    <div className="absolute inset-0 overflow-auto p-3">
      <div className="flex items-center gap-2 mb-1">
        <span style={{ width: 8, height: 8, background: PORT_COLORS[def.out], borderRadius: 1 }} />
        <span className="text-[13px]">{def.label}</span>
        <span className="dim">{def.out}</span>
        <div className="flex-1" />
        <span className="dimmer">{node.id.slice(0, 6)}</span>
      </div>
      <div className="mb-3" style={{ color: r?.error ? (/загрузка/.test(r.error) ? "var(--dim)" : "var(--err)") : "var(--dim)" }}>
        {r?.error ?? (r ? `вычислено за ${r.ms < 1 ? "<1" : Math.round(r.ms)} мс` : "…")}
      </div>

      <div className="flex flex-col gap-2">
        {visible.map((p) => (
          <Field key={p.key} p={p} node={node.id} type={node.type} value={node.params[p.key] ?? p.def} />
        ))}
        {!visible.length && <div className="dim">параметров нет</div>}
      </div>

      <div className="flex flex-wrap gap-2 mt-4">
        {def.out === "mat" && <button onClick={() => st.publish(node.id)}>→ в игру</button>}
        {(def.out === "mesh" || def.out === "scene") && (
          <>
            <button disabled={!supportsExport(r?.value)} onClick={() => st.say(exportValue(r?.value, def.label, "stl").message)} title="Скачать STL">
              STL
            </button>
            <button disabled={!supportsExport(r?.value)} onClick={() => st.say(exportValue(r?.value, def.label, "obj").message)} title="Скачать OBJ">
              OBJ
            </button>
          </>
        )}
        <button
          onClick={() => {
            const n = st.addNode(node.type, node.x + 30, node.y + 30, node.params);
            st.select(n.id);
          }}
        >
          дублировать
        </button>
        <button onClick={() => st.removeNodes([node.id])}>удалить</button>
      </div>
      {def.out === "mat" && <div className="dimmer mt-2">«в игру» — терраин игры начнёт использовать эту карту как детальную текстуру и рельеф.</div>}
    </div>
  );
}

function Field({ p, node, type, value }: { p: ParamDef; node: string; type: string; value: ParamValue }) {
  const set = (v: ParamValue) => useLab.getState().setParam(node, p.key, v);
  const label = <span className="dim w-[104px] shrink-0 truncate" title={p.label}>{p.label}</span>;
  if (p.kind === "num" || p.kind === "int") {
    const v = Number(value);
    return (
      <label className="flex items-center gap-2">
        {label}
        <input type="range" min={p.min} max={p.max} step={p.step} value={v} onChange={(e) => set(p.kind === "int" ? Math.round(+e.target.value) : +e.target.value)} />
        <input
          type="number"
          className="w-[62px] text-right"
          value={Number.isFinite(v) ? v : 0}
          step={p.step}
          onChange={(e) => e.target.value !== "" && set(p.kind === "int" ? Math.round(+e.target.value) : +e.target.value)}
        />
      </label>
    );
  }
  if (p.kind === "select") {
    const partFamily = type === "part" ? Number(useLab.getState().graph.nodes.find((n) => n.id === node)?.params.family) : -1;
    const options = type === "part" && p.key === "size" && partFamily === 10
      ? KEY_SIZES
      : type === "part" && p.key === "bearing" && partFamily === 11
        ? THRUST_BEARING_SIZES
        : p.options ?? [];
    return (
      <label className="flex items-center gap-2">
        {label}
        <select className="flex-1" value={Number(value)} onChange={(e) => set(+e.target.value)}>
          {options.map((o, i) => (
            <option key={i} value={i}>
              {o}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (p.kind === "color")
    return (
      <label className="flex items-center gap-2">
        {label}
        <input type="color" value={String(value)} onChange={(e) => set(e.target.value)} />
        <input type="text" className="w-[80px]" value={String(value)} onChange={(e) => /^#[0-9a-f]{6}$/i.test(e.target.value) && set(e.target.value)} />
      </label>
    );
  if (p.kind === "bool")
    return (
      <label className="flex items-center gap-2">
        {label}
        <input type="checkbox" checked={!!value} onChange={(e) => set(e.target.checked)} />
      </label>
    );
  const isMat = type === "procmat" && p.key === "id";
  const list = isMat ? getList("material") : undefined;
  return (
    <label className="flex items-center gap-2">
      {label}
      {isMat && list?.length ? (
        <select className="flex-1" value={String(value)} onChange={(e) => set(e.target.value)}>
          {!list.some((l) => l.itemId === value) && <option value={String(value)}>{String(value)}</option>}
          {list.map((l) => (
            <option key={l.key} value={l.itemId}>
              {l.category ? `${l.category} · ` : ""}
              {l.name}
            </option>
          ))}
        </select>
      ) : (
        <input type="text" className="flex-1" value={String(value)} onChange={(e) => set(e.target.value)} />
      )}
    </label>
  );
}
