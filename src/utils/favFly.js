/**
 * favFly.js — 8-bit 收藏飞入动画（Rex 2026-12-30）
 *
 * 用户点卡片上的收藏按钮（想看/喜欢）后，从按钮位置"跳"进右侧悬浮的「我的收藏」
 * （购物车）按钮：像素栅格对齐的阶梯式运动（8 段跳）+ 硬阴影方块 + 落点脉冲。
 *
 * 用 Web Animations API 生成 8 个关键帧 + `steps(1, end)`（保持到下一帧 = 一格格跳，
 * 不是连续位移）；无头/后台标签页 rAF 被节流也不会卡住（另有超时兜底移除）。
 * 任何异常静默忽略，不影响收藏本身。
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
    const HOPS = 8;

    const frames = [];
    for (let i = 0; i <= HOPS; i++) {
      const p = i / HOPS;
      const e = p * p; // 缓入：越接近购物车跳得越快
      const arc = Math.sin(Math.PI * e) * 24; // 抛物线拱起
      const x = snap(sx + (ex - sx) * e);
      const y = snap(sy + (ey - sy) * e - arc);
      const s = 1 - 0.42 * e;
      frames.push({
        transform: `translate(${x}px, ${y}px) scale(${s})`,
        offset: p,
        // 每一帧保持到下一帧（阶梯式），最后一帧正常收尾
        easing: i < HOPS ? "steps(1, end)" : "linear",
      });
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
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
