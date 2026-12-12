"use client";
import { useEffect, useMemo, useState } from "react";
import { useRegistry, type RepoRow } from "@/lab/registryClient";
import { CONTRACTS } from "@/lab/contracts";
import { Empty, ago } from "../ui";

type Tab = "repos" | "feed" | "providers" | "contracts";
type SortKey = "name" | "kind" | "stack" | "caps" | "score" | "pushed";
interface Sort {
  key: SortKey;
  dir: 1 | -1;
}

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "репозиторий" },
  { key: "kind", label: "роль" },
  { key: "stack", label: "стек" },
  { key: "caps", label: "контракты" },
  { key: "score", label: "оценка" },
  { key: "pushed", label: "обновлён" },
];

function sortValue(r: RepoRow, key: SortKey): string | number {
  switch (key) {
    case "name": return r.name.toLowerCase();
    case "kind": return r.kind;
    case "stack": return r.stack.join(" ");
    case "caps": return r.capabilities.join(" ");
    case "score": return r.score;
    case "pushed": return r.pushedAt ? new Date(r.pushedAt).getTime() : 0;
  }
}

export default function Registry(_props: { panelId?: string }) {
  void _props;
  const { data, busy, sync, pin, markSeen, seen } = useRegistry();
  const [tab, setTab] = useState<Tab>("repos");
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>({ key: "score", dir: -1 });

  useEffect(() => {
    if (tab === "feed") markSeen();
  }, [tab, markSeen]);

  const kinds = useMemo(() => {
    const m = new Map<string, number>();
    data?.repos.forEach((r) => !r.ignored && m.set(r.kind, (m.get(r.kind) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  const rows = (data?.repos ?? []).filter(
    (r) => (kind === "all" ? !r.ignored : r.kind === kind) && (r.name + (r.description ?? "") + r.stack.join(" ")).toLowerCase().includes(q.toLowerCase()),
  );
  const sorted = useMemo(
    () =>
      [...rows].sort((a, b) => {
        const x = sortValue(a, sort.key);
        const y = sortValue(b, sort.key);
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ru");
        return c * sort.dir || a.name.localeCompare(b.name);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, kind, q, sort],
  );
  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "score" || key === "pushed" ? -1 : 1 }));
  const last = data?.runs[0];
  const maxScore = Math.max(1, ...(data?.repos.map((r) => r.score) ?? [1]));

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex items-center gap-1 px-2 h-[28px] shrink-0" style={{ borderBottom: "1px solid var(--line)" }}>
        {(["repos", "feed", "providers", "contracts"] as Tab[]).map((t) => (
          <button key={t} className={`ghost ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
            {{ repos: "репозитории", feed: "лента", providers: "поставщики", contracts: "контракты" }[t]}
            {t === "feed" && data && data.events.filter((e) => new Date(e.at).getTime() > seen).length > 0 && <span className="acc"> •</span>}
          </button>
        ))}
        <div className="flex-1" />
        <span className="dim truncate">
          {last ? `${last.status === "ok" ? "ok" : last.status} · ${ago(last.finishedAt ?? last.startedAt)} · ${last.trigger}${last.rateRemaining != null ? ` · API ${last.rateRemaining}` : ""}` : "ещё не синхронизировано"}
          {data?.mode === "embedded" && <span title="DATABASE_URL не задан: встроенная PGlite в .data/pglite"> · embedded</span>}
        </span>
        <button onClick={() => sync()} disabled={busy}>
          {busy ? "…" : "sync"}
        </button>
      </div>

      {tab === "repos" && (
        <>
          <div className="flex items-start gap-2 px-2 py-1 shrink-0" style={{ borderBottom: "1px solid var(--line)" }}>
            <div className="flex items-center gap-1 flex-wrap flex-1 min-w-0">
<button className={`ghost ${kind === "all" ? "on" : ""}`} onClick={() => setKind("all")}>
              все {data?.repos.filter((r) => !r.ignored).length ?? 0}
            </button>
            {kinds.map(([k, n]) => (
              <button key={k} className={`ghost ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>
                {k} {n}
              </button>
            ))}
            </div>
            <div className="flex items-center gap-2 shrink-0 h-[24px]">
            <span className="dim">{sorted.length} из {data?.repos.filter((r) => !r.ignored).length ?? 0}</span>
            <input type="text" className="w-[180px]" placeholder="поиск…" aria-label="Поиск репозиториев" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          <div className="flex-1 overflow-auto">
            {!data?.repos.length ? (
              <Empty>{busy || data?.syncing ? "Идёт первая синхронизация с github.com/Ulyanique…" : "Реестр пуст. Нажмите sync."}</Empty>
            ) : (
              <table className="t">
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th
                        key={c.key}
                        className={`sortable ${sort.key === c.key ? "sorted" : ""}`}
                        onClick={() => toggleSort(c.key)}
                        aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                        title="Сортировать"
                      >
                        {c.label}
                        {sort.key === c.key && <span className="acc"> {sort.dir === 1 ? "↑" : "↓"}</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <RepoRowView key={r.name} r={r} open={open === r.name} toggle={() => setOpen(open === r.name ? null : r.name)} maxScore={maxScore} fresh={new Date(r.firstSeenAt).getTime() > seen && seen > 0} />
                  ))}
                </tbody>
              </table>
            )}
            {!!data?.repos.length && !sorted.length && (
              <div className="empty-state">
                <div className="title">Ничего не найдено</div>
                <div>Измените запрос или выберите другую роль.</div>
                <button onClick={() => (setQ(""), setKind("all"))}>Сбросить фильтры</button>
              </div>
            )}
          </div>
        </>
      )}

      {tab === "feed" && (
        <div className="flex-1 overflow-auto">
          {!data?.events.length && <Empty>Пока нет событий. После синхронизации здесь появятся новые и обновлённые репозитории.</Empty>}
          {data?.events.map((e) => (
            <div key={e.id} className="flex gap-3 px-3 py-[3px] hover:bg-[#131317]">
              <span
                className={`chip ${e.type === "added" ? "ok" : e.type === "changed" ? "acc" : "hot"}`}
                style={{ width: 70, textAlign: "center" }}
                title={e.type === "changed" ? "изменилось содержимое контрактных файлов" : undefined}
              >
                {e.type === "added" ? "новый" : e.type === "changed" ? "контент" : "обновл."}
              </span>
              <span style={{ width: 190 }} className="truncate">
                {e.repo}
              </span>
              <span className="dim flex-1 truncate">{e.detail ?? ""}</span>
              <span className="dim">{ago(e.pushedAt ?? e.at)}</span>
            </div>
          ))}
          {last?.log && (
            <pre className="m-3 p-2 dimmer whitespace-pre-wrap" style={{ border: "1px solid var(--line)" }}>
              {last.log}
            </pre>
          )}
        </div>
      )}

      {tab === "providers" && (
        <div className="flex-1 overflow-auto p-3">
          <div className="dim mb-3">
            Для каждой возможности реестр выбирает поставщика по свежести, поколению proto-N, объёму, покрытию и совместимости стека. Для импортированных каталогов добавляется проверка локальным адаптером; код поставщика не запускается. Закрепление фиксирует выбор вручную.
          </div>
          {data?.providers.map((p) => (
            <div key={p.capability} className="mb-3">
              <div className="flex items-center gap-2 mb-1">
                <span className="acc">{p.capability}</span>
                {p.pinned && <span className="chip hot">закреплён</span>}
              </div>
              {p.candidates.map((c) => (
                <div key={c.name} className="flex items-center gap-2 pl-3 py-[1px]">
                  <span style={{ width: 8 }}>{c.name === p.selected ? "▸" : ""}</span>
                  <span className="truncate" style={{ width: 200, color: c.name === p.selected ? "var(--fg)" : "var(--dim)" }}>
                    {c.name}
                  </span>
                  <span className="dim" style={{ width: 44 }}>
                    {c.score}
                  </span>
                  <div style={{ width: 90, height: 3, background: "#1a1a1f" }}>
                    <div style={{ width: `${(c.score / maxScore) * 100}%`, height: 3, background: c.name === p.selected ? "var(--acc)" : "#3a3a44" }} />
                  </div>
                  <button className="ghost" onClick={() => pin(p.capability, p.pinned === c.name ? null : c.name)}>
                    {p.pinned === c.name ? "открепить" : "закрепить"}
                  </button>
                </div>
              ))}
            </div>
          ))}
          {!data?.providers.length && <Empty>Нет данных.</Empty>}
        </div>
      )}

      {tab === "contracts" && (
        <div className="flex-1 overflow-auto">
          <table className="t">
            <thead>
              <tr>
                <th>контракт</th>
                <th>форма</th>
                <th>поставщики</th>
                <th>потребители</th>
                <th>статус</th>
              </tr>
            </thead>
            <tbody>
              {CONTRACTS.map((c) => (
                <tr key={c.id} style={{ verticalAlign: "top" }}>
                  <td className="acc">
                    {c.id}
                    <div className="dim">{c.title}</div>
                  </td>
                  <td style={{ whiteSpace: "normal", maxWidth: 280 }} className="dim">
                    {c.shape}
                  </td>
                  <td style={{ whiteSpace: "normal", maxWidth: 200 }}>{c.producers}</td>
                  <td style={{ whiteSpace: "normal", maxWidth: 180 }}>{c.consumers}</td>
                  <td>
                    <span className={`chip ${c.status === "live" ? "ok" : c.status === "adapter" ? "hot" : ""}`}>{c.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-3 dimmer">
            Вебхук для мгновенных обновлений: POST /api/webhooks/github (событие push; секрет — GITHUB_WEBHOOK_SECRET). Автосинхронизация — каждые 30 минут (LAB_SYNC_INTERVAL_MIN), токен — GITHUB_TOKEN (поднимает лимит API).
          </div>
        </div>
      )}
    </div>
  );
}

function RepoRowView({ r, open, toggle, maxScore, fresh }: { r: RepoRow; open: boolean; toggle: () => void; maxScore: number; fresh: boolean }) {
  const evidence = r.classificationEvidence ?? { method: "none", confidence: "unknown", signals: [] };
  const methodLabel = { name: "имя", description: "описание", manifest: "манифест", source: "исходники", none: "нет данных" }[evidence.method] ?? "нет данных";
  const confidenceLabel = { high: "высокая", medium: "средняя", unknown: "не определена" }[evidence.confidence] ?? "не определена";
  const evidenceSignals = Array.isArray(evidence.signals) ? evidence.signals : [];
  return (
    <>
      <tr
        onClick={toggle}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle())}
        tabIndex={0}
        aria-expanded={open}
        style={{ cursor: "pointer", background: open ? "#101013" : undefined }}
      >
        <td>
          {fresh && <span className="acc">● </span>}
          {r.name}
        </td>
        <td>
          <span className="chip">{r.kind}</span>
        </td>
        <td className="dim">{r.stack.join(" ")}</td>
        <td className="dim">{r.capabilities.join(" ")}</td>
        <td>
          <span className="bar mr-2" style={{ width: 48 }}>
            <span style={{ width: `${(r.score / maxScore) * 100}%` }} />
          </span>
          <span className="mono">{r.score}</span>
        </td>
        <td className="dim">{ago(r.pushedAt)}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6} style={{ whiteSpace: "normal", background: "#0a0a0c" }}>
            <div className="py-1">
              <div>{r.description ?? <span className="dim">без описания</span>}</div>
              <div className="dim">
                классификация: {methodLabel} · уверенность {confidenceLabel}
                {evidenceSignals.length > 0 ? ` · ${evidenceSignals.join(" · ")}` : " · основание не распознано"}
              </div>
              {r.lastCommit && <div className="dim">последний коммит: {r.lastCommit}</div>}
              <div className="dim">
                оценка: {Object.entries(r.scoreParts).map(([k, v]) => `${k} ${v}`).join(" · ")} · размер {r.size} КБ{r.itemCount ? ` · образцов ${r.itemCount}` : ""}
              </div>
              {r.lastDiff && (
                <div className="dim">
                  последний дифф контента: <span style={{ color: "var(--ok)" }}>+{r.lastDiff.added}</span>{" "}
                  <span style={{ color: "var(--err)" }}>−{r.lastDiff.removed}</span> ~{r.lastDiff.changed} · всего {r.lastDiff.total}
                </div>
              )}
              <a href={r.htmlUrl} target="_blank" rel="noreferrer" className="acc">
                {r.htmlUrl} ↗
              </a>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
