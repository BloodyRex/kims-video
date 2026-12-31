import { useEffect, useState } from "react";

/**
 * 全局详情浮层计数：任何 DetailOverlay 打开时，App 右侧悬浮按钮组（安装/收藏/语言/分享）
 * 抬到浮层之上，保持可见可点（与购物车打开时同一套层级处理）。
 */
let openCount = 0;
const listeners = new Set();

function emit() {
  const active = openCount > 0;
  for (const l of listeners) l(active);
}

export function enterOverlayLayer() {
  openCount += 1;
  emit();
  return () => {
    openCount = Math.max(0, openCount - 1);
    emit();
  };
}

export function useOverlayLayerActive() {
  const [active, setActive] = useState(openCount > 0);
  useEffect(() => {
    listeners.add(setActive);
    setActive(openCount > 0);
    return () => { listeners.delete(setActive); };
  }, []);
  return active;
}
