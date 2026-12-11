"use client";
import { useEffect, useRef, useState } from "react";
import { Game, type GameOptions, type Hud, type Weather } from "@/game/engine";
import { useLab } from "@/lab/store";

const WEATHER: Record<Weather, string> = { clear: "ясно", snow: "снег", rain: "дождь" };

const fmtHour = (h: number) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`;

export default function GamePanel(_props: { panelId?: string }) {
  void _props;
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [opts, setOpts] = useState<GameOptions>({ seed: 7, radius: 5, weather: "clear", hour: 9, timeScale: 1 });
  const [cfg, setCfg] = useState(false);
  const published = useLab((s) => s.published);
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    const el = host.current!;
    const g = new Game(el, optsRef.current, setHud);
    game.current = g;
    g.setMaterial(useLab.getState().published);
    const ro = new ResizeObserver(() => g.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      g.dispose();
      game.current = null;
    };
  }, []);

  useEffect(() => {
    game.current?.setMaterial(published);
  }, [published]);

  const update = (p: Partial<GameOptions>) => {
    setOpts((o) => ({ ...o, ...p }));
    game.current?.setOptions(p);
  };

  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: "#000" }}>
      <div ref={host} className="absolute inset-0" />
      {hud?.locked && <div className="crosshair" />}

      {hud && (
        <div className="absolute left-3 bottom-2 dim leading-tight" style={{ pointerEvents: "none", textShadow: "0 0 4px #000" }}>
          <div>
            {hud.biome}
            {hud.swimming ? " · плывёте" : hud.fly ? " · полёт" : ""} · {fmtHour(hud.hour)} · {WEATHER[hud.weather]}
          </div>
          <div className="dimmer">
            {Math.round(hud.x)} {Math.round(hud.y)} {Math.round(hud.z)} · чанков {hud.chunks} · {Math.round(hud.fps)} fps · костров {hud.fires}
          </div>
        </div>
      )}
      {hud && (
        <div className="absolute right-3 bottom-2" style={{ pointerEvents: "none", textShadow: "0 0 4px #000" }}>
          <span className="acc">⚙ {hud.parts}</span> <span className="dim">деталей</span>
        </div>
      )}

      {!hud?.locked && (
        <div className="absolute inset-0 flex items-center justify-center" style={{ background: "#0006" }} onClick={() => game.current?.requestLock()}>
          <div className="text-center cursor-pointer" style={{ background: "#0b0b0dcc", border: "1px solid var(--line2)", padding: "16px 24px" }}>
            <div className="text-[13px] mb-2" style={{ color: "var(--acc)" }}>
              Бесконечный процедурный мир
            </div>
            <div className="dim leading-relaxed">
              WASD — ходьба · Shift — бег · Пробел — прыжок/плыть
              <br />F — полёт · E — костёр · 1 / 2 / 3 — ясно / снег / дождь
              <br />T — скорость времени · Esc — выйти из игры
            </div>
            <div className="mt-3">клик — играть</div>
            <div className="dimmer mt-2">
              материал терраина: {useLab.getState().publishedFrom ? "из лаборатории" : "генератор шума"} · seed {opts.seed}
            </div>
          </div>
        </div>
      )}

      <div className="absolute right-2 top-2 flex flex-col items-end gap-1" onClick={(e) => e.stopPropagation()}>
        <button className={`ghost ${cfg ? "on" : ""}`} onClick={() => setCfg(!cfg)}>
          мир
        </button>
        {cfg && (
          <div className="flex flex-col gap-2 p-2" style={{ background: "#0d0d10ee", border: "1px solid var(--line2)", width: 220 }}>
            <label className="flex items-center gap-2">
              <span className="dim w-[70px]">seed</span>
              <input type="number" className="flex-1" value={opts.seed} onChange={(e) => update({ seed: Math.round(+e.target.value) })} />
              <button className="ghost" onClick={() => update({ seed: Math.floor(Math.random() * 9999) })} title="Случайный">
                ⟳
              </button>
            </label>
            <label className="flex items-center gap-2">
              <span className="dim w-[70px]">дальность</span>
              <input type="range" min={3} max={8} value={opts.radius} onChange={(e) => update({ radius: +e.target.value })} />
              <span>{opts.radius}</span>
            </label>
            <label className="flex items-center gap-2">
              <span className="dim w-[70px]">время</span>
              <input type="range" min={0} max={24} step={0.25} value={Math.round((hud?.hour ?? opts.hour) * 4) / 4} onChange={(e) => update({ hour: +e.target.value })} />
              <span>{fmtHour(hud?.hour ?? opts.hour)}</span>
            </label>
            <div className="flex gap-1">
              {(Object.keys(WEATHER) as Weather[]).map((w) => (
                <button key={w} className={`ghost ${hud?.weather === w ? "on" : ""}`} onClick={() => update({ weather: w })}>
                  {WEATHER[w]}
                </button>
              ))}
            </div>
            <div className="dimmer">Материал терраина берётся из лаборатории: выберите узел материала → «→ в игру».</div>
            {published && (
              <button className="ghost" onClick={() => useLab.getState().publish(null)}>
                сбросить материал
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
