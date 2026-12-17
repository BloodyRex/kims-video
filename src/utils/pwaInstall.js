// PWA 安装提示的单例存储（Rex 2026-12-17）
//
// 为什么需要模块级单例：beforeinstallprompt 每个会话只会派发一次（往往在首屏加载后
// 就触发），而每个页面各自挂一个 <InstallAppButton />，SPA 路由切换会卸载/重新挂载
// 组件 —— 如果事件存在组件 state 里，切到新页面后新实例拿不到事件，按钮就消失，
// 只有刷新整页才会重新触发。所以事件、已安装标记和订阅者都放在模块作用域共享。

let deferredPrompt = null;
let installed = false;
let started = false;
const listeners = new Set();

function isStandalone() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    window.navigator.standalone === true
  );
}

function emit() {
  for (const cb of listeners) { try { cb(); } catch { /* ignore */ } }
}

/** 幂等：在应用启动时调用一次（组件挂载时也会兜底调用）。 */
export function initInstallPrompt() {
  if (started || typeof window === "undefined") return;
  started = true;
  installed = isStandalone();
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferredPrompt = null;
    emit();
  });
  try {
    const mq = window.matchMedia("(display-mode: standalone)");
    mq?.addEventListener?.("change", (ev) => {
      if (ev.matches) { installed = true; deferredPrompt = null; emit(); }
    });
  } catch { /* ignore */ }
}

export function subscribeInstall(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getInstallState() {
  return { available: !installed && !!deferredPrompt, installed };
}

/** 触发浏览器安装弹窗；prompt() 只能用一次，用过即清空。 */
export async function promptInstall() {
  const evt = deferredPrompt;
  if (!evt) return null;
  deferredPrompt = null;
  emit();
  try {
    evt.prompt();
    const choice = await evt.userChoice;
    if (choice?.outcome === "accepted") { installed = true; emit(); }
    return choice;
  } catch {
    return null;
  }
}
