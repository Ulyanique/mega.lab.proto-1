"use client";
import { useEffect, useRef, useState } from "react";
import { results, useLab } from "@/lab/store";
import { previewId } from "@/lab/target";
import { NODE_MAP } from "@/lab/nodes";
import type { MatData, Raster } from "@/lab/types";
import { constRaster } from "@/lab/raster";
import { rasterCanvas } from "../raster-draw";
import { Empty } from "../ui";

const CHANNELS = ["albedo", "normal", "rough", "metal", "height"] as const;

export default function ImageView(_props: { panelId?: string }) {
  void _props;
  const graph = useLab((s) => s.graph);
  const selected = useLab((s) => s.selected);
  useLab((s) => s.rev);
  const [pinned, setPinned] = useState<string | null>(null);
  const [tiles, setTiles] = useState(1);
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]>("albedo");
  const [gray, setGray] = useState(false);
  const cv = useRef<HTMLCanvasElement>(null);
  const id = previewId(graph, selected, { pinned });
  const entry = id ? results.get(id) : undefined;
  const node = graph.nodes.find((n) => n.id === id);
  const out = node ? NODE_MAP[node.type]?.out : undefined;

  let raster: Raster | null = null;
  if (entry?.value && out === "tex") raster = entry.value as Raster;
  if (entry?.value && out === "mat") {
    const m = entry.value as MatData;
    const pick = { albedo: m.albedo, normal: m.normal, rough: m.roughMap, metal: m.metalMap, height: m.height }[channel];
    raster = pick ?? (channel === "albedo" ? constRaster(256, m.color) : channel === "rough" ? constRaster(256, m.rough) : channel === "metal" ? constRaster(256, m.metal) : channel === "normal" ? constRaster(256, [0.5, 0.5, 1]) : constRaster(256, 0));
  }

  useEffect(() => {
    const c = cv.current;
    if (!c || !raster) return;
    const size = 512;
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    const src = rasterCanvas(raster, gray ? "r" : "rgb");
    const t = size / tiles;
    for (let y = 0; y < tiles; y++) for (let x = 0; x < tiles; x++) ctx.drawImage(src, x * t, y * t, t, t);
  });

  const download = () => {
    if (!raster) return;
    const a = document.createElement("a");
    a.href = rasterCanvas(raster, gray ? "r" : "rgb").toDataURL("image/png");
    a.download = `${node?.type ?? "image"}-${raster.w}.png`;
    a.click();
  };

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex items-center gap-1 px-2 h-[26px] shrink-0" style={{ borderBottom: "1px solid var(--line)" }}>
        <span className="truncate dim">{node ? NODE_MAP[node.type].label : "—"}</span>
        {out === "mat" &&
          CHANNELS.map((c) => (
            <button key={c} className={`ghost ${channel === c ? "on" : ""}`} onClick={() => setChannel(c)}>
              {c}
            </button>
          ))}
        <div className="flex-1" />
        {[1, 2, 3].map((t) => (
          <button key={t} className={`ghost ${tiles === t ? "on" : ""}`} onClick={() => setTiles(t)} title="Тайлинг">
            {t}×
          </button>
        ))}
        <button className={`ghost ${gray ? "on" : ""}`} onClick={() => setGray(!gray)} title="Только красный канал">
          R
        </button>
        <button className={`ghost ${pinned ? "on" : ""}`} onClick={() => setPinned(pinned ? null : id)} title="Закрепить на этом узле">
          ⚲
        </button>
        <button className="ghost" onClick={download} title="Скачать PNG">
          ↓
        </button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 checker overflow-hidden">
        {raster ? (
          <canvas ref={cv} style={{ maxWidth: "100%", maxHeight: "100%", aspectRatio: "1", imageRendering: "auto", boxShadow: "0 0 0 1px var(--line2)" }} />
        ) : (
          <Empty title={entry?.error ? "Ошибка узла" : "Нет изображения"}>{entry?.error ? entry.error : "Выберите узел, который выдаёт текстуру или материал (tex / mat)."}</Empty>
        )}
      </div>
      {raster && (
        <div className="px-2 h-[20px] dim shrink-0" style={{ borderTop: "1px solid var(--line)" }}>
          {raster.w}×{raster.h} · {raster.c === 1 ? "gray" : "rgb"} · бесшовно
        </div>
      )}
    </div>
  );
}
