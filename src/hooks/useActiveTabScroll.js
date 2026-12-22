import { useEffect } from "react";

/**
 * Mobile horizontal tab bar helper: centers the active tab in view whenever the
 * active section changes (e.g. direct visit to /intelligence/search or
 * /festivals/changes, where the active tab would otherwise sit off-screen).
 */
export function useActiveTabScroll(ref, activeKey) {
  useEffect(() => {
    const nav = ref?.current;
    if (!nav) return;
    if (nav.scrollWidth <= nav.clientWidth + 1) return;
    const active = nav.querySelector('[data-nav-active="true"]');
    if (!active) return;
    const navRect = nav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const target = nav.scrollLeft + (activeRect.left - navRect.left) - (nav.clientWidth - activeRect.width) / 2;
    const max = nav.scrollWidth - nav.clientWidth;
    nav.scrollTo({ left: Math.max(0, Math.min(max, target)), behavior: "smooth" });
  }, [ref, activeKey]);
}
