"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutView, PANELS } from "./Dock";
import { Menu, ago } from "./ui";
import { PANEL_META, PRESETS, allTabs, findPanel, validLayout, type PanelKind } from "@/lab/layout";
import { useLab } from "@/lab/store";
import { NODE_DEFS } from "@/lab/nodes";
import { useRegistry } from "@/lab/registryClient";

interface Cmd {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export default function Shell() {
  const hydrated = useLab((s) => s.hydrated);
  const layout = useLab((s) => s.layout);
  const maximized = useLab((s) => s.maximized);
  const workspace = useLab((s) => s.workspace);
  const toast = useLab((s) => s.toast);
  const [palette, setPalette] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [saveAs, setSaveAs] = useState(false);

  useEffect(() => {
    useLab.getState().hydrate();
    useRegistry.getState().load();
    const t = setInterval(() => useRegistry.getState().load(), 60_000);
    return () => clearInterval(t);
  }, []);

  const loadSaved = useCallback(async () => {
    try {
      const r = await fetch("/api/workspaces");
      const j = (await r.json()) as { items?: { name: string }[] };
      setSaved((j.items ?? []).map((i) => i.name));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/workspaces")
      .then((r) => r.json() as Promise<{ items?: { name: string }[] }>)
      .then((j) => alive && setSaved((j.items ?? []).map((i) => i.name)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const saveWorkspace = async (nameIn?: string) => {
    const st = useLab.getState();
    if (nameIn === undefined) {
      setSaveAs(true);
      return;
    }
    const name = nameIn.trim();
    if (!name) return;
    const r = await fetch("/api/workspaces", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, layout: st.layout, graph: st.graph }),
    });
    if (r.ok) {
      useLab.setState({ workspace: name });
      st.say(`Сохранено: ${name}`);
      loadSaved();
    } else st.say("Не удалось сохранить рабочее пространство");
  };
  const loadWorkspace = async (name: string) => {
    const r = await fetch(`/api/workspaces?name=${encodeURIComponent(name)}`);
    if (!r.ok) return;
    const j = (await r.json()) as { layout: unknown; graph: unknown };
    const st = useLab.getState();
    if (validLayout(j.layout)) st.setLayout(j.layout, name);
    if (j.graph && typeof j.graph === "object" && "nodes" in j.graph) st.setGraph(j.graph as never);
    st.say(`Загружено: ${name}`);
  };
  const deleteWorkspace = async (name: string) => {
    if (!window.confirm(`Удалить рабочее пространство «${name}»?`)) return;
    await fetch(`/api/workspaces?name=${encodeURIComponent(name)}`, { method: "DELETE" });
    useLab.getState().say(`Удалено: ${name}`);
    loadSaved();
  };

  useEffect(() => {
    /** В полях ввода не перехватываем системные сочетания (копирование текста, отмена ввода). */
    const inField = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);

    const h = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && !inField(e.target)) {
        const st = useLab.getState();
        if (key === "z") {
          e.preventDefault();
          if (e.shiftKey) st.redo();
          else st.undo();
          return;
        }
        if (key === "y") {
          e.preventDefault();
          st.redo();
          return;
        }
        if (key === "c") {
          if (st.selected) {
            e.preventDefault();
            st.copyNode();
          }
          return;
        }
        if (key === "v") {
          e.preventDefault();
          st.pasteNode();
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
      if (e.altKey && e.key === "Enter") {
        e.preventDefault();
        const st = useLab.getState();
        if (st.maximized) st.toggleMax(st.maximized);
        else {
          const g = allTabs(st.layout).find((x) => x.id === st.focusGroup) ?? allTabs(st.layout)[0];
          st.toggleMax(g.active);
        }
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const maxInfo = maximized ? findPanel(layout, maximized) : null;
  const Max = maxInfo ? PANELS[maxInfo.panel.kind] : null;

  return (
    <div className="flex flex-col h-screen w-screen">
      <header className="flex items-center h-[34px] shrink-0 px-3 gap-1" style={{ background: "#09090b", borderBottom: "1px solid var(--line)" }}>
        <span className="mr-3 tracking-[0.2em] font-semibold text-[12px]" style={{ color: "var(--acc)" }}>
          MEGA·LAB
        </span>
        <Menu title="Рабочее пространство" label={<>{workspace} <span className="dim">▾</span></>}>
          {(close) => (
            <>
              <div className="item lbl">Раскладки</div>
              {Object.keys(PRESETS).map((p) => (
                <button key={p} onClick={() => (useLab.getState().preset(p), close())}>
                  <span style={{ color: p === workspace ? "var(--acc)" : undefined }}>{p}</span>
                </button>
              ))}
              {saved.length > 0 && (
                <>
                  <hr />
                  <div className="item lbl">Сохранённые</div>
                  {saved.map((n) => (
                    <button key={n} onClick={() => (loadWorkspace(n), close())}>
                      <span style={{ color: n === workspace ? "var(--acc)" : undefined }}>{n}</span>
                      <span
                        className="dim hover:text-white"
                        title="Удалить"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteWorkspace(n);
                        }}
                      >
                        ×
                      </span>
                    </button>
                  ))}
                </>
              )}
              <hr />
              <button onClick={() => (saveWorkspace(), close())}>Сохранить как…</button>
            </>
          )}
        </Menu>
        <Menu label="+ панель" title="Добавить панель">
          {(close) => (
            <>
              {(Object.keys(PANEL_META) as PanelKind[]).map((k) => (
                <button key={k} onClick={() => (useLab.getState().addPanel(k), close())}>
                  <span>{PANEL_META[k].label}</span>
                  <span className="dim">{k}</span>
                </button>
              ))}
            </>
          )}
        </Menu>
        <div className="flex-1" />
        <SyncBadge />
        <button className="ghost flex items-center gap-2 dim" onClick={() => setPalette(true)} title="Командная палитра (Ctrl+K)" aria-label="Командная палитра">
          <span>Команды</span>
          <kbd>Ctrl K</kbd>
        </button>
      </header>

      <main className="flex-1 min-h-0 relative">
        {!hydrated ? null : maxInfo && Max ? (
          <div className="absolute inset-0 flex flex-col" style={{ background: "var(--panel)" }}>
            <div className="flex items-center h-[26px] px-3 gap-3 shrink-0" style={{ borderBottom: "1px solid var(--line)", background: "#09090b" }}>
              <span style={{ color: "var(--acc)" }}>{PANEL_META[maxInfo.panel.kind].label}</span>
              <span className="dim">{PANEL_META[maxInfo.panel.kind].hint}</span>
              <div className="flex-1" />
              <button className="ghost" onClick={() => useLab.getState().toggleMax(maxInfo.panel.id)}>
                свернуть · Alt+Enter
              </button>
            </div>
            <div className="flex-1 min-h-0 relative">
              <Max panelId={maxInfo.panel.id} />
            </div>
          </div>
        ) : (
          <LayoutView node={layout} />
        )}
      </main>

      <div role="status" aria-live="polite">
        {toast && <div className="toast">{toast}</div>}
      </div>
      {saveAs && <SaveDialog initial={workspace} existing={saved} onClose={() => setSaveAs(false)} onSave={(n) => (setSaveAs(false), void saveWorkspace(n))} />}
      {palette && <Palette onClose={() => setPalette(false)} saveWorkspace={saveWorkspace} saved={saved} loadWorkspace={loadWorkspace} />}
    </div>
  );
}

function SyncBadge() {
  const data = useRegistry((s) => s.data);
  const busy = useRegistry((s) => s.busy);
  const seen = useRegistry((s) => s.seen);
  const last = data?.runs.find((r) => r.status === "ok");
  const fresh = useMemo(() => (data ? data.events.filter((e) => new Date(e.at).getTime() > seen).length : 0), [data, seen]);
  const syncing = busy || data?.syncing;
  return (
    <button
      className="ghost flex items-center gap-2"
      title="Синхронизация с github.com/Ulyanique — нажмите, чтобы обновить сейчас"
      onClick={() => useRegistry.getState().sync()}
    >
      <span
        style={{ width: 6, height: 6, borderRadius: 3, background: syncing ? "var(--acc)" : last ? "var(--ok)" : "var(--dimmer)", animation: syncing ? "pulse 1s infinite" : undefined }}
      />
      <span className="dim">{syncing ? "синхронизация…" : last ? `sync ${ago(last.finishedAt)}` : "нет синхронизации"}</span>
      {fresh > 0 && <span className="chip hot">+{fresh}</span>}
      <style>{`@keyframes pulse{50%{opacity:.25}}`}</style>
    </button>
  );
}

function Palette({
  onClose, saveWorkspace, saved, loadWorkspace,
}: {
  onClose: () => void;
  saveWorkspace: (n?: string) => void;
  saved: string[];
  loadWorkspace: (n: string) => void;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const st = useLab.getState();
  const cmds: Cmd[] = useMemo(() => {
    const list: Cmd[] = [];
    Object.keys(PRESETS).forEach((p) => list.push({ id: "p" + p, label: `Раскладка: ${p}`, run: () => st.preset(p) }));
    (Object.keys(PANEL_META) as PanelKind[]).forEach((k) => list.push({ id: "a" + k, label: `Добавить панель: ${PANEL_META[k].label}`, hint: PANEL_META[k].hint, run: () => st.addPanel(k) }));
    NODE_DEFS.forEach((d) => list.push({ id: "n" + d.type, label: `Узел: ${d.label}`, hint: d.category, run: () => st.addNode(d.type, 120 + Math.random() * 200, 120 + Math.random() * 200) }));
    list.push({ id: "sync", label: "Синхронизировать репозитории сейчас", run: () => void useRegistry.getState().sync() });
    list.push({ id: "save", label: "Сохранить рабочее пространство…", run: () => saveWorkspace() });
    saved.forEach((n) => list.push({ id: "l" + n, label: `Загрузить: ${n}`, run: () => loadWorkspace(n) }));
    [128, 256, 512].forEach((r) => list.push({ id: "r" + r, label: `Разрешение текстур: ${r}`, run: () => st.setRes(r) }));
    list.push({ id: "v3scene", label: "3D: общий вид (не следовать за выбором)", hint: "режим", run: () => (st.setViewPinned(null), st.setViewMode("scene")) });
    list.push({ id: "v3sel", label: "3D: следовать за выбором узла", hint: "режим", run: () => (st.setViewPinned(null), st.setViewMode("selection")) });
    list.push({ id: "v3pin", label: "3D: закрепить выбранный узел", hint: "⚲", run: () => st.setViewPinned(st.selected) });
    list.push({ id: "v3unpin", label: "3D: снять закрепление", hint: "⚲", run: () => st.setViewPinned(null) });
    list.push({ id: "undo", label: "Отменить изменение графа", hint: "Ctrl+Z", run: () => st.undo() });
    list.push({ id: "redo", label: "Повторить изменение графа", hint: "Ctrl+Shift+Z", run: () => st.redo() });
    list.push({ id: "copy", label: "Копировать выбранный узел", hint: "Ctrl+C", run: () => st.copyNode() });
    list.push({ id: "paste", label: "Вставить скопированный узел", hint: "Ctrl+V", run: () => st.pasteNode() });
    list.push({ id: "pub", label: "Опубликовать выбранный материал в игру", run: () => st.publish(st.selected) });
    list.push({ id: "unpub", label: "Сбросить материал игры", run: () => st.publish(null) });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);
  const filtered = cmds.filter((c) => (c.label + (c.hint ?? "")).toLowerCase().includes(q.toLowerCase())).slice(0, 40);
  return (
    <div className="backdrop pt-[12vh] items-start" onMouseDown={onClose}>
      <div className="dialog w-[560px] max-w-[92vw] overflow-hidden" role="dialog" aria-modal="true" aria-label="Командная палитра" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={ref}
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          placeholder="команда, панель, узел…"
          className="w-full !border-0 !border-b !rounded-none px-3 !py-2.5 text-[13px]"
          style={{ borderBottom: "1px solid var(--line2)" }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(filtered.length - 1, s + 1)));
            if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
            if (e.key === "Enter" && filtered[sel]) {
              filtered[sel].run();
              onClose();
            }
          }}
        />
        <div className="max-h-[50vh] overflow-auto">
          {filtered.map((c, i) => (
            <div
              key={c.id}
              ref={(el) => {
                if (el && i === sel) el.scrollIntoView({ block: "nearest" });
              }}
              className="flex justify-between gap-4 px-3 py-1.5 cursor-pointer"
              style={{ background: i === sel ? "#1a1a1f" : undefined, boxShadow: i === sel ? "inset 2px 0 0 var(--acc)" : undefined }}
              onMouseEnter={() => setSel(i)}
              onClick={() => (c.run(), onClose())}
            >
              <span className="truncate">{c.label}</span>
              {c.hint && <span className="dim shrink-0">{c.hint}</span>}
            </div>
          ))}
          {!filtered.length && <div className="px-3 py-3 dim">Ничего не найдено по запросу «{q}»</div>}
        </div>
        <div className="flex gap-4 px-3 py-1.5 dim text-[11px]" style={{ borderTop: "1px solid var(--line)" }}>
          <span><kbd>↑↓</kbd> выбор</span>
          <span><kbd>Enter</kbd> выполнить</span>
          <span><kbd>Esc</kbd> закрыть</span>
        </div>
      </div>
    </div>
  );
}

function SaveDialog({ initial, existing, onClose, onSave }: { initial: string; existing: string[]; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const trimmed = name.trim();
  const overwrite = existing.includes(trimmed);
  const submit = () => trimmed && onSave(trimmed);
  return (
    <div className="backdrop pt-[18vh] items-start" onMouseDown={onClose}>
      <form
        className="dialog w-[400px] max-w-[92vw] p-4 flex flex-col gap-3"
        role="dialog"
        aria-modal="true"
        aria-label="Сохранить рабочее пространство"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => (e.preventDefault(), submit())}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="text-[13px] text-[var(--fg-strong)]">Сохранить рабочее пространство</div>
        <div className="dim">Сохраняются раскладка панелей и граф узлов.</div>
        <input ref={ref} type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Название" aria-label="Название" className="!py-1.5" />
        <div className="h-[16px]" style={{ color: overwrite ? "var(--acc)" : "var(--dim)" }}>
          {overwrite ? "Пространство с таким именем будет перезаписано" : ""}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose}>Отмена</button>
          <button type="submit" className="primary" disabled={!trimmed}>{overwrite ? "Перезаписать" : "Сохранить"}</button>
        </div>
      </form>
    </div>
  );
}
