"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildScene, disposeBuilt, type BuiltScene } from "@/lab/bridge";
import { results, useLab } from "@/lab/store";
import { previewId } from "@/lab/target";
import { NODE_MAP } from "@/lab/nodes";
import { exportGLTF, exportValue, supportsExport } from "@/lib/export-actions";

interface Ctx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  grid: THREE.GridHelper;
  built: BuiltScene | null;
  lastId: string | null;
  lastKey: string;
  wire: boolean;
}

export default function Viewport3D(_props: { panelId?: string }) {
  void _props;
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<Ctx | null>(null);
  const graph = useLab((s) => s.graph);
  const selected = useLab((s) => s.selected);
  const rev = useLab((s) => s.rev);
  const viewMode = useLab((s) => s.viewMode);
  const pinned = useLab((s) => s.viewPinned);
  const [wire, setWire] = useState(false);
  const [grid, setGrid] = useState(true);
  const [spin, setSpin] = useState(false);
  const [info, setInfo] = useState("");
  const id = previewId(graph, selected, { mode: viewMode, pinned });
  const labelOf = (nodeId: string | null) =>
    nodeId ? (NODE_MAP[graph.nodes.find((n) => n.id === nodeId)?.type ?? ""]?.label ?? "узел") : null;
  const selectedLabel = selected && selected !== id ? labelOf(selected) : null;
  const pinnedLabel = labelOf(pinned);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0b0d);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.7;
    const sun = new THREE.DirectionalLight(0xfff1e0, 2.2);
    sun.position.set(60, 120, 80);
    scene.add(sun, new THREE.HemisphereLight(0x8899bb, 0x221a14, 0.5));
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    camera.position.set(90, 70, 110);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const gridH = new THREE.GridHelper(10, 20, 0x2a2a31, 0x18181c);
    scene.add(gridH);
    const c: Ctx = { renderer, scene, camera, controls, grid: gridH, built: null, lastId: null, lastKey: "", wire: false };
    ctx.current = c;

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = (performance.now() - t0) / 1000;
      c.built?.fx.forEach((f) => f.update(t));
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      if (c.built) disposeBuilt(c.built);
      renderer.dispose();
      pm.dispose();
      renderer.domElement.remove();
      ctx.current = null;
    };
  }, []);

  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.controls.autoRotate = spin;
    c.controls.autoRotateSpeed = 1.2;
  }, [spin]);
  useEffect(() => {
    if (ctx.current) ctx.current.grid.visible = grid;
  }, [grid]);

  // перестроение сцены при изменении результатов
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    const entry = id ? results.get(id) : undefined;
    const node = graph.nodes.find((n) => n.id === id);
    if (c.built) {
      c.scene.remove(c.built.root);
      disposeBuilt(c.built);
      c.built = null;
    }
    if (!entry?.value || !node) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInfo(entry?.error ?? "");
      return;
    }
    const built = buildScene(entry.value, NODE_MAP[node.type]?.out);
    c.built = built;
    c.scene.add(built.root);
    built.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) (m.material as THREE.MeshStandardMaterial).wireframe = wire;
    });
    setInfo(`${NODE_MAP[node.type].label} · ${Math.round(built.triangles).toLocaleString("ru")} △ · ${built.fx.length} эфф.`);
    const box = new THREE.Box3();
    built.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) box.expandByObject(o);
    });
    const key = `${id}`;
    if (!box.isEmpty() && (c.lastKey !== key || !c.lastId)) {
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const r = Math.max(size.x, size.y, size.z, 1);
      c.camera.near = r / 200;
      c.camera.far = r * 100;
      c.camera.updateProjectionMatrix();
      c.camera.position.copy(center).add(new THREE.Vector3(r * 0.9, r * 0.65, r * 1.1));
      c.controls.target.copy(center);
      c.grid.scale.setScalar(Math.max(0.5, (r * 2.2) / 10));
      c.grid.position.y = box.min.y;
      c.lastKey = key;
      c.lastId = id;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, id]);

  useEffect(() => {
    ctx.current?.built?.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) (m.material as THREE.MeshStandardMaterial).wireframe = wire;
    });
  }, [wire]);

  /** Что доступно для экспорта: результат узла (STL/OBJ) и построенная сцена (glTF). */
  const entry = id ? results.get(id) : undefined;
  const nodeType = graph.nodes.find((n) => n.id === id)?.type;
  const exportable = supportsExport(entry?.value);
  const exportName = (nodeType && NODE_MAP[nodeType]?.label) || "mega-lab";

  const doExport = (format: "stl" | "obj" | "gltf") => {
    const st = useLab.getState();
    if (format === "gltf") {
      void exportGLTF(ctx.current?.built?.root, exportName).then((r) => st.say(r.message));
      return;
    }
    const r = exportValue(entry?.value, exportName, format);
    st.say(r.message);
  };

  const frame = () => {
    const c = ctx.current;
    if (c) {
      c.lastKey = "";
      c.lastId = null;
      useLab.setState({ rev: useLab.getState().rev + 1 });
    }
  };

  return (
    <div className="absolute inset-0">
      <div ref={host} className="absolute inset-0" />
      <div className="absolute left-2 top-2 flex flex-col items-start gap-1" style={{ maxWidth: "calc(100% - 260px)" }}>
        <div className="overlay flex items-center gap-2">
          <span className="lbl">вид</span>
          <span className="seg">
            <button
              className={!pinned && viewMode === "scene" ? "on" : ""}
              aria-label="3D: сцена"
              onClick={() => {
                useLab.getState().setViewPinned(null);
                useLab.getState().setViewMode("scene");
              }}
              title="Итог графа: выделение узлов на 3D не влияет"
            >
              сцена
            </button>
            <button
              className={!pinned && viewMode === "selection" ? "on" : ""}
              aria-label="3D: узел"
              onClick={() => {
                useLab.getState().setViewPinned(null);
                useLab.getState().setViewMode("selection");
              }}
              title="Следовать за выделением: выбранный узел, без выделения — сцена"
            >
              узел
            </button>
          </span>
          <span className="dimmer">
            {pinned
              ? "закреплено ⚲"
              : viewMode === "scene"
                ? "итог графа"
                : selectedLabel
                  ? "за выделением"
                  : "нет выделения — сцена"}
          </span>
        </div>
        <div className="overlay flex items-center gap-1">
          <span data-info="3d" className="dim">{info || "нет данных для 3D"}</span>
          {pinned && (
            <button className="chip acc" onClick={() => useLab.getState().setViewPinned(null)} title="Снять закрепление">
              {pinnedLabel} ×
            </button>
          )}
          {!pinned && viewMode === "scene" && selectedLabel && (
            <button
              className="chip"
              onClick={() => useLab.getState().setViewPinned(selected)}
              title={`Показать в 3D: ${selectedLabel} (общий вид останется на переключателе «сцена»)`}
            >
              показать: {selectedLabel}
            </button>
          )}
        </div>
      </div>
      <div className="absolute right-2 top-2 flex items-center gap-1">
        <button className="ghost" disabled={!exportable} onClick={() => doExport("stl")} title="Экспорт детали в STL (3D-печать, CAD)">
          stl
        </button>
        <button className="ghost" disabled={!exportable} onClick={() => doExport("obj")} title="Экспорт в OBJ (сцена целиком)">
          obj
        </button>
        <button className="ghost" disabled={!exportable} onClick={() => doExport("gltf")} title="Экспорт сцены в glTF (GLB)">
          gltf
        </button>
        <button className={`ghost ${wire ? "on" : ""}`} onClick={() => setWire(!wire)} title="Каркас">
          wire
        </button>
        <button className={`ghost ${grid ? "on" : ""}`} onClick={() => setGrid(!grid)} title="Сетка">
          grid
        </button>
        <button className={`ghost ${spin ? "on" : ""}`} onClick={() => setSpin(!spin)} title="Вращение">
          spin
        </button>
        <button
          className={`ghost ${pinned ? "on" : ""}`}
          onClick={() => useLab.getState().setViewPinned(pinned ? null : (selected ?? id))}
          title={pinned ? "Снять закрепление" : "Закрепить выбранный узел (или текущий) — выбор в графе на 3D не влияет"}
        >
          ⚲
        </button>
        <button className="ghost" onClick={frame} title="Вписать">
          ⌖
        </button>
      </div>
    </div>
  );
}
