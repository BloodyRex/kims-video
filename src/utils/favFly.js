/**
 * favFly.js — 8-bit 收藏飞入动画（Rex 2026-12-30）
 *
 * 用户点卡片上的收藏按钮（想看/喜欢）后，从按钮位置"跳"进右侧悬浮的「我的收藏」
 * （购物车）按钮：像素栅格对齐的阶梯式运动 + 硬阴影方块 + 落点脉冲。
 * 纯 DOM + rAF + WAAPI，无依赖；任何异常静默忽略（不影响收藏本身）。
 */

const CART_SELECTOR = 'button[data-fav-cart-button="true"], button[aria-label="我的收藏"], button[aria-label="My Favorites"]';

export function flyToCart(fromEl, { kind = "want" } = {}) {
  if (typeof document === "undefined" || !fromEl) return;
  try {
    const cart = document.querySelector(CART_SELECTOR);
    if (!cart) return;
    const a = fromEl.getBoundingClientRect();
    const b = cart.getBoundingClientRect();
    if (!a.width || !a.height || !b.width || !b.height) return;

    const SIZE = 26;
    const el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = [
      "position:fixed",
      "left:0",
      "top:0",
      `width:${SIZE}px`,
      `height:${SIZE}px`,
      "z-index:9997",
      "pointer-events:none",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      `background:${kind === "like" ? "#ff00ff" : "#ffd700"}`,
      kind === "like" ? "color:#ffffff" : "color:#000000",
      "border:2px solid #000",
      "box-shadow:3px 3px 0 0 #000",
      "font-size:14px",
      "line-height:1",
      "font-family:'Press Start 2P','Courier New',monospace",
      "will-change:transform",
      "image-rendering:pixelated",
    ].join(";");
    el.textContent = kind === "like" ? "♥" : "★";
    document.body.appendChild(el);

    const sx = a.left + a.width / 2 - SIZE / 2;
    const sy = a.top + a.height / 2 - SIZE / 2;
    const ex = b.left + b.width / 2 - SIZE / 2;
    const ey = b.top + b.height / 2 - SIZE / 2;

    // 8-bit 像素栅格：每一步的落点对齐到 4px
    const snap = (v) => Math.round(v / 4) * 4;
    const DURATION = 640;
    const HOPS = 8; // 8 段阶梯，像像素角色一格格跳过去
    const start = performance.now();

    const tick = (now) => {
      const t = Math.min(1, (now - start) / DURATION);
      const step = Math.floor(t * HOPS) / HOPS; // 阶梯式（不是连续插值）
      const e = step * step; // 缓入，越接近购物车越快
      const arc = Math.sin(Math.PI * e) * 24; // 抛物线拱起
      const x = snap(sx + (ex - sx) * e);
      const y = snap(sy + (ey - sy) * e - arc);
      const s = 1 - 0.42 * e;
      el.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        el.remove();
        try {
          cart.animate(
            [
              { transform: "scale(1)" },
              { transform: "scale(1.35) rotate(-6deg)" },
              { transform: "scale(0.92) rotate(3deg)" },
              { transform: "scale(1) rotate(0deg)" },
            ],
            { duration: 340, easing: "steps(5, end)" }
          );
        } catch (_) {}
      }
    };
    requestAnimationFrame(tick);
  } catch (_) {}
}
