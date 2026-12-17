import { useEffect, useState } from "react";
import {
  initInstallPrompt,
  subscribeInstall,
  getInstallState,
  promptInstall,
} from "../utils/pwaInstall";

/**
 * PWA 安装按钮（2026-12-17, Rex）—— 浮动按钮组第三个成员：安装 / 语言切换 / 分享，
 * 竖排一列、尺寸与间距一致（下方两个按钮之间是 8px，这里同样 gap-2）。
 *
 * 状态在模块级单例 src/utils/pwaInstall.js 里共享（beforeinstallprompt 每会话只派发
 * 一次，放组件 state 会在 SPA 切页后丢事件）。已安装 / 独立窗口打开 / 浏览器不支持
 * （Safari、Firefox 桌面）时不渲染。
 */
export default function InstallAppButton({ locale }) {
  const [state, setState] = useState(() => {
    initInstallPrompt();
    return getInstallState();
  });

  useEffect(() => {
    initInstallPrompt();
    setState(getInstallState());
    return subscribeInstall(() => setState(getInstallState()));
  }, []);

  if (!state.available) return null;

  const label = locale === "en" ? "Install app" : "安装应用";

  return (
    <button
      onClick={() => { promptInstall(); }}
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
