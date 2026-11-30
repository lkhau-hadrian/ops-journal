"use client";
// Breathing held still (gh#395): each blueprint diagram (.bp-svgf) under the ref'd element gets data-still while it's
// off screen, and the element itself while the tab is hidden; blueprint.ts and globals.css pause the breathing boxes
// and the needs-you dot under data-still. A diagram drawn later (on sight, on-screen.tsx) is picked up as it lands.
// An attribute, not a class, so a React className never wipes it. The Workshop first; the map's next. Client component.
import { useCallback, useRef } from "react";

const still = (el: Element, on: boolean) => { if (on) el.setAttribute("data-still", ""); else el.removeAttribute("data-still"); };

export function useStill(): React.RefCallback<HTMLElement> {
  const stop = useRef<() => void>(() => {});
  return useCallback((root: HTMLElement | null) => {
    stop.current();
    stop.current = () => {};
    if (!root) return;
    const io = new IntersectionObserver((es) => { for (const e of es) still(e.target, !e.isIntersecting); });
    const watched = new Set<Element>();
    const scan = () => {
      for (const el of watched) if (!root.contains(el)) { io.unobserve(el); watched.delete(el); }
      for (const el of root.querySelectorAll(".bp-svgf")) if (!watched.has(el)) { watched.add(el); io.observe(el); }
    };
    const mo = new MutationObserver(scan);
    mo.observe(root, { childList: true, subtree: true });
    const vis = () => still(root, document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", vis);
    scan(); vis();
    stop.current = () => { io.disconnect(); mo.disconnect(); document.removeEventListener("visibilitychange", vis); still(root, false); };
  }, []);
}
