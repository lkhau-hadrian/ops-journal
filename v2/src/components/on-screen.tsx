"use client";
// Drawn on sight (gh#395): what's below the fold is a placeholder of its height until it comes within a screen
// of view (IntersectionObserver), then drawn and kept. The height is the one it last had under the same `id`,
// else `h`, so nothing below it moves when it's drawn. Drawn, its box is display: contents, so the layout is the
// one it had without it. Client component.
import { useEffect, useRef, useState } from "react";

const seen = new Map<string, number>(); // each section's drawn height, for the next placeholder

export function OnScreen({ id, h, children }: { id: string; h: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!on) {
      const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setOn(true); io.disconnect(); } }, { rootMargin: "100% 0px" });
      io.observe(el);
      return () => io.disconnect();
    }
    const kid = el.firstElementChild as HTMLElement | null;
    if (!kid) return;
    const ro = new ResizeObserver(() => { if (kid.offsetHeight) seen.set(id, kid.offsetHeight); });
    ro.observe(kid);
    return () => ro.disconnect();
  }, [on, id]);
  return on ? <div ref={box} style={{ display: "contents" }}>{children}</div> : <div ref={box} style={{ height: seen.get(id) ?? h }} aria-busy="true" />;
}
