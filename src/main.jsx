import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./App.css";
import personalStore from "./utils/personalStore";
// PWA 安装提示尽早挂监听（beforeinstallprompt 每会话只派发一次，组件挂载前也可能触发）
import { initInstallPrompt } from "./utils/pwaInstall";
initInstallPrompt();

// 持久化存储默认对所有用户开启：启动时静默请求一次，页面上不再出现开关。
// 浏览器可能拒绝（未满足参与度启发式），失败静默降级，数据仍照常写入 IndexedDB。
import { requestPersistence } from "./utils/personalStore";
import { syncFavoritesFromFeeds } from "./utils/favoriteSync";

if ("storage" in navigator && navigator.storage && navigator.storage.persist) {
  try {
    navigator.storage.persisted().then((already) => {
      if (!already) requestPersistence().catch(() => {});
    }).catch(() => {});
  } catch (_) {}
}

const root = ReactDOM.createRoot(document.getElementById("root"));

function render() {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

// 启动时把 IndexedDB 里的推荐读进内存镜像，使 loadResultsFromCache
// 在浏览器重启 / 新标签页后也能同步命中。1.5s 兜底，绝不卡住首屏。
Promise.race([
  personalStore.warmUp().catch(() => null),
  new Promise((resolve) => setTimeout(resolve, 1500)),
]).finally(() => {
  render();
  // 收藏卡片标题与信息源对齐（每天一次，后台静默执行；见 utils/favoriteSync.js）
  Promise.resolve().then(() => syncFavoritesFromFeeds()).catch(() => {});
});

// Service Worker：让站点可安装（桌面/手机主屏、独立窗口）并缓存应用外壳。
// 仅在生产且浏览器支持 SW 时注册；失败静默降级，不影响页面。
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    const base = import.meta.env.BASE_URL || "/";
    // ?v=5 bypasses the old /sw.js HTTP cache once (Cloudflare Pages serves
    // sw.js with max-age=14400); updateViaCache:"none" keeps future updates
    // from being delayed by that cache. v3 (2026-12-17) = 去掉导航 3.5s 超时（误报离线）；
    // v4 (2026-12-30) = SW 接管 /api/*.json（SWR）与海报（cache-first），中国大陆二次访问接近瞬时；
    // v5 (2026-12-30) = 缓存读写校验 Content-Type，防止把 SPA 回退的 index.html 当成 /assets/*.js 缓存
    //                   （会整页白屏且 immutable 无法自愈），并更换缓存名清掉已中毒条目。
    navigator.serviceWorker
      .register(`${base}sw.js?v=5`, { updateViaCache: "none" })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}
