"use client";
// The app's one way to open and fold a section: like a codec screen. Opening,
// the section grows out of a thin line across its middle; folding, it closes
// back into that line and only then leaves the page. Every collapsible part of
// Mission Control uses this, so they all move the same way.
import { useEffect, useRef, useState } from "react";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// Holds a section on the page for its closing beat, then lets it go.
export function useFold(open: boolean, ms = 200) {
  const [shown, setShown] = useState(open);
  const [phase, setPhase] = useState<"in" | "out" | "">("");
  const first = useRef(true);
  useEffect(() => {
    const skip = first.current; first.current = false;
    // Opening plays once, then the class comes off so a re-render never replays it.
    if (open) { const id = requestAnimationFrame(() => { setShown(true); setPhase(skip ? "" : "in"); }); const done = setTimeout(() => setPhase(""), skip ? 0 : 340); return () => { cancelAnimationFrame(id); clearTimeout(done); }; }
    if (!shown) return;
    if (reduced()) { const id = requestAnimationFrame(() => setShown(false)); return () => cancelAnimationFrame(id); }
    const a = requestAnimationFrame(() => setPhase("out"));
    const id = setTimeout(() => { setShown(false); setPhase(""); }, ms);
    return () => { cancelAnimationFrame(a); clearTimeout(id); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return { shown, cls: phase === "in" ? "fold-in" : phase === "out" ? "fold-out" : "" };
}

// A section that opens and folds the codec way. `as` keeps the element the
// layout needs (a div, a dl, a list); className and the rest pass through.
export function FoldOpen({ open, as: Tag = "div", className = "", children, ...rest }: { open: boolean; as?: React.ElementType; className?: string; children: React.ReactNode } & Record<string, unknown>) {
  const { shown, cls } = useFold(open);
  if (!shown) return null;
  return <Tag className={`${className} ${cls}`} {...rest}>{children}</Tag>;
}
