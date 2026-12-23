"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export type Detent = "small" | "medium" | "large";

type Props = {
  detent: Detent;
  onDetent: (d: Detent) => void;
  header?: ReactNode;
  children: ReactNode;
  onHeight?: (px: number) => void;
};

function heights(vh: number): Record<Detent, number> {
  return { small: Math.min(210, vh * 0.3), medium: vh * 0.52, large: vh * 0.9 };
}

/** iOS-style sheet with three detents. Drag the grabber/header to resize. */
export default function BottomSheet({ detent, onDetent, header, children, onHeight }: Props) {
  const [vh, setVh] = useState(800);
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ y: number; h: number } | null>(null);

  useEffect(() => {
    const update = () => setVh(window.innerHeight);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const h = heights(vh);
  const height = drag ?? h[detent];

  const target = h[detent];
  useEffect(() => {
    onHeight?.(target);
  }, [target, onHeight]);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, input, select, a")) return;
    start.current = { y: e.clientY, h: height };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const next = start.current.h + (start.current.y - e.clientY);
    setDrag(Math.max(h.small * 0.8, Math.min(vh * 0.95, next)));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!start.current) return;
    const moved = Math.abs(e.clientY - start.current.y);
    const current = drag ?? height;
    start.current = null;
    setDrag(null);
    if (moved < 6) {
      onDetent(detent === "small" ? "medium" : detent === "medium" ? "large" : "medium");
      return;
    }
    const best = (Object.keys(h) as Detent[]).reduce((a, b) => (Math.abs(h[a] - current) < Math.abs(h[b] - current) ? a : b));
    onDetent(best);
  };

  return (
    <section
      className={`sheet${drag !== null ? " dragging" : ""}`}
      style={{ height }}
      aria-label="Ergebnisse"
    >
      <div
        className="sheet-top"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <button
          className="grabber"
          aria-label={detent === "large" ? "Liste verkleinern" : "Liste vergrößern"}
          onClick={() => onDetent(detent === "large" ? "small" : detent === "small" ? "medium" : "large")}
        />
        {header}
      </div>
      <div className="sheet-body">{children}</div>
    </section>
  );
}
