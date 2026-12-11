"use client";
import { useEffect, useState } from "react";
import { getList, onLibraryChange, type CatalogEntry } from "@/lab/library";
import { nativeFamilyFor } from "@/lab/parts";
import { useLab } from "@/lab/store";
import { Empty } from "../ui";

/** Позиция нового узла рядом с центром графа (случайность — только в обработчике, не в рендере). */
function spawnPos() {
  return { x: 80 + Math.random() * 160, y: 80 + Math.random() * 160 };
}

export default function Library(_props: { panelId?: string }) {
  void _props;
  const [tab, setTab] = useState<"part" | "material">("part");
  const [q, setQ] = useState("");
  const [, force] = useState(0);
  useEffect(() => onLibraryChange(() => force((x) => x + 1)), []);
  const list = getList(tab);

  const filtered = (list ?? []).filter((i) => (i.name + i.itemId + (i.category ?? "") + JSON.stringify(i.meta.designations ?? "")).toLowerCase().includes(q.toLowerCase()));
  const groups = new Map<string, CatalogEntry[]>();
  for (const i of filtered) {
    const k = i.category ?? "Без категории";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  }

  const add = (i: CatalogEntry) => {
    const st = useLab.getState();
    const { x, y } = spawnPos();
    if (tab === "material") {
      st.addNode("procmat", x, y, { id: i.itemId });
      st.say(`Материал «${i.name}» добавлен в граф`);
    } else {
      const nat = nativeFamilyFor(i.itemId);
      if (!nat) return st.say("Для этой детали ещё нет нативного генератора — см. ROADMAP");
      st.addNode("part", x, y, { family: nat.family });
      st.say(nat.exact ? `Деталь «${i.itemId}» добавлена` : `Приближение: «${i.itemId}» → ближайшая нативная деталь`);
    }
  };

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex items-center gap-1 px-2 h-[28px] shrink-0" style={{ borderBottom: "1px solid var(--line)" }}>
        <button className={`ghost ${tab === "part" ? "on" : ""}`} onClick={() => setTab("part")}>
          детали
        </button>
        <button className={`ghost ${tab === "material" ? "on" : ""}`} onClick={() => setTab("material")}>
          материалы
        </button>
        <input type="text" className="flex-1 ml-1" placeholder="поиск…" aria-label="Поиск по каталогу" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="dim">{filtered.length}</span>
      </div>
      <div className="flex-1 overflow-auto">
        {list === undefined && <Empty>Загрузка каталога…</Empty>}
        {list && !list.length && <Empty title="Каталог пуст">Нажмите индикатор sync справа вверху — реестр заберёт образцы из репозиториев Ulyanique.</Empty>}
        {!!list?.length && !filtered.length && <Empty title="Ничего не найдено">Измените поисковый запрос.</Empty>}
        {[...groups.entries()].map(([cat, items]) => (
          <div key={cat}>
            <div className="lbl px-3 pt-2 pb-1">{cat}</div>
            {items.map((i) => {
              const nat = tab === "part" ? nativeFamilyFor(i.itemId) : null;
              const des = ((i.meta.designations as string[] | undefined) ?? []).slice(0, 2).join(" · ");
              return (
                <div key={i.key} className="flex items-center gap-2 px-3 py-[4px] row-hover group">
                  <div className="flex-1 min-w-0">
                    <div className="truncate">{i.name}</div>
                    <div className="dimmer truncate">
                      {des || i.itemId} · {i.repo}
                    </div>
                  </div>
                  {tab === "part" && <span className={`chip ${nat ? (nat.exact ? "ok" : "hot") : ""}`}>{nat ? (nat.exact ? "native" : "≈") : "json"}</span>}
                  <button className="ghost opacity-40 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => add(i)} disabled={tab === "part" && !nat}>
                    + граф
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
