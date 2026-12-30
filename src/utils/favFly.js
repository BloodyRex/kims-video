/**
 * favFly.js — 8-bit 收藏飞入动画（Rex 2026-12-30）
 *
 * 用户点卡片上的收藏按钮（想看/喜欢）后，从按钮位置"跳"进右侧悬浮的「我的收藏」
 * （购物车）按钮：抛物线跳跃 + 硬阴影像素方块 + 落点脉冲。
 *
 * 流畅度（2026-12-30 调整）：关键帧从 8 段加密到 28 段，且不再逐帧 `steps(1,end)` 停留
 * —— 现在帧间线性插值，WAAPI 在合成器上按刷新率跑，肉眼是顺滑的跳跃弧线；总时长
 * 仍保持 640ms（运动速度不变）。坐标取整到 1px，避免半像素抖动；整体用 WAAPI，
 * 后台/无头标签页 rAF 被节流也不会卡住（另有超时兜底移除）。任何异常静默忽略。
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
      "will-change:transform,opacity",
      "image-rendering:pixelated",
    ].join(";");
    el.textContent = kind === "like" ? "♥" : "★";
    document.body.appendChild(el);

    const sx = a.left + a.width / 2 - SIZE / 2;
    const sy = a.top + a.height / 2 - SIZE / 2;
    const ex = b.left + b.width / 2 - SIZE / 2;
    const ey = b.top + b.height / 2 - SIZE / 2;

    const DURATION = 640;
    const HOPS = 28;
    const px = (v) => Math.round(v);

    const frames = [];
    for (let i = 0; i <= HOPS; i++) {
      const p = i / HOPS;
      const e = p * p; // 缓入：越接近购物车越快
      const arc = Math.sin(Math.PI * e) * 26; // 抛物线拱起
      const x = px(sx + (ex - sx) * e);
      const y = px(sy + (ey - sy) * e - arc);
      const s = 1 - 0.4 * e;
      const rot = -6 * Math.sin(Math.PI * p);
      frames.push({
        transform: `translate3d(${x}px, ${y}px, 0) scale(${s.toFixed(3)}) rotate(${rot.toFixed(2)}deg)`,
        offset: p,
        // 帧间线性插值 → 顺滑弧线（早期版本用 steps(1,end) 逐帧停留，看起来像掉帧）
        easing: "linear",
      });
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.remove();
      try {
        // 落点脉冲：平滑的弹性缩放（不再按步进跳）
        cart.animate(
          [
            { transform: "scale(1)" },
            { transform: "scale(1.32) rotate(-5deg)", offset: 0.35 },
            { transform: "scale(0.94) rotate(2deg)", offset: 0.7 },
            { transform: "scale(1) rotate(0deg)" },
          ],
          { duration: 320, easing: "ease-out" }
        );
      } catch (_) {}
    };

    if (typeof el.animate === "function") {
      const anim = el.animate(frames, { duration: DURATION, delay: 0, fill: "forwards", easing: "linear" });
      if (anim && anim.finished && typeof anim.finished.then === "function") {
        anim.finished.then(finish).catch(finish);
      } else {
        setTimeout(finish, DURATION);
      }
    } else {
      // 极旧浏览器：直接落位后移除
      el.style.transform = frames[frames.length - 1].transform;
      setTimeout(finish, 120);
    }
    // 兜底：任何情况下不让飞块留在页面上
    setTimeout(finish, DURATION + 400);
  } catch (_) {}
}
