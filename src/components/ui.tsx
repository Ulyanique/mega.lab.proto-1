"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function Menu({
  label,
  children,
  align = "left",
  className = "",
  title,
}: {
  label: ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  className?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open]);
  return (
    <div ref={ref} className={`relative inline-block ${className}`}>
      <button className={`ghost ${open ? "on" : ""}`} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && (
        <div className="menu" style={{ top: "100%", [align]: 0 }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function useResize<T extends HTMLElement>(cb: (w: number, h: number) => void) {
  const ref = useRef<T>(null);
  const cbr = useRef(cb);
  // держим актуальный колбэк без пересоздания ResizeObserver
  useEffect(() => {
    cbr.current = cb;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => cbr.current(el.clientWidth, el.clientHeight));
    ro.observe(el);
    cbr.current(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);
  return ref;
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 90) return "сейчас";
  if (s < 3600) return `${Math.round(s / 60)} мин`;
  if (s < 86400) return `${Math.round(s / 3600)} ч`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} д`;
  return `${Math.round(s / 86400 / 30)} мес`;
}

export function Empty({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="empty-state">
      {title && <div className="title">{title}</div>}
      <div>{children}</div>
    </div>
  );
}
