import { useEffect, useState } from "react";

/**
 * PWA 安装按钮（2026-12-17, Rex）—— 放在语言切换按钮上方，样式与语言切换/分享按钮一致。
 *
 * 机制：Chrome/Edge 判定站点可安装时会派发 beforeinstallprompt；这里 preventDefault()
 * 存下事件，用户点按钮时调用 evt.prompt()，再读取 userChoice。装完/关闭应用窗口后不显示：
 *   - 已是独立应用窗口：display-mode: standalone（或 iOS navigator.standalone）
 *   - 安装完成：appinstalled 事件
 *   - 浏览器不支持（Safari/Firefox 桌面）或尚未派发事件 → 不渲染，避免死按钮
 * 注意 prompt() 只能调用一次，用过即清空事件，等浏览器下次再派发。
 */
export default function InstallAppButton({ locale }) {
  const [deferred, setDeferred] = useState(null);
  const [installed, setInstalled] = useState(() => {
    if (typeof window === "undefined") return true;
    return Boolean(
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      window.navigator.standalone === true
    );
  });

  useEffect(() => {
    if (installed) return;
    const onPrompt = (e) => { e.preventDefault(); setDeferred(e); };
    const onInstalled = () => { setInstalled(true); setDeferred(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    const mq = window.matchMedia?.("(display-mode: standalone)");
    const onMq = (ev) => { if (ev.matches) setInstalled(true); };
    mq?.addEventListener?.("change", onMq);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      mq?.removeEventListener?.("change", onMq);
    };
  }, [installed]);

  if (installed || !deferred) return null;

  const handleClick = async () => {
    const evt = deferred;
    setDeferred(null);
    try {
      evt.prompt();
      const choice = await evt.userChoice;
      if (choice?.outcome === "accepted") setInstalled(true);
    } catch { /* prompt 失败不影响页面 */ }
  };

  const label = locale === "en" ? "Install app" : "安装应用";

  return (
    <button
      onClick={handleClick}
      title={label}
      aria-label={label}
      className="w-7 h-7 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none"
    >
      {/* 经典「安装/下载到本机」图示：箭头 + 托盘（currentColor，跟随 hover 变色） */}
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" strokeLinejoin="miter" className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true">
        <path d="M12 3v10" />
        <path d="M7 9l5 5 5-5" />
        <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </svg>
    </button>
  );
}
