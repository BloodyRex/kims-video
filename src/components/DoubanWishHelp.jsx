import React from "react";
import { useLocale } from "../i18n";

/**
 * 豆瓣「想看」导入 · 步骤指引弹框（2026-12-31）
 * 入口：首页「转移数据」弹框内「豆瓣想看导入」方框右上角的 ? 按钮（样式沿用 AI 推荐页的问号按钮）。
 * 内容：仅网页端如何获取豆瓣想看页链接（豆瓣 App 内无法复制链接），以及链接读取失败时的降级做法。
 */
export default function DoubanWishHelp({ onClose }) {
  const { t, tArray } = useLocale();
  const steps = tArray("douban.help.steps");

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={t("douban.help.title")}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto bg-[#111] border-4 border-[#ff00ff] shadow-[12px_12px_0_0_#ffff00]">
        <div className="flex items-center justify-between gap-3 bg-[#ff00ff] border-b-4 border-black px-4 py-2.5 sticky top-0 z-10">
          <h3 className="text-sm sm:text-base font-black pixel-font uppercase tracking-wider text-white break-words">
            {t("douban.help.title")}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("panel.close")}
            className="shrink-0 w-7 h-7 bg-black text-white border-2 border-black font-black leading-none hover:bg-[#ffff00] hover:text-black transition-colors"
          >
            ✕
          </button>
        </div>

        <div className="p-4 sm:p-5">
          <ol className="space-y-3">
            {steps.map((step, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className="shrink-0 w-6 h-6 bg-[#ffff00] text-black border-2 border-black font-black text-xs flex items-center justify-center pixel-font">
                  {i + 1}
                </span>
                <p className="text-xs sm:text-sm font-bold text-gray-100 leading-relaxed break-words">{step}</p>
              </li>
            ))}
          </ol>

          <div className="mt-4 border-l-4 border-[#00ffff] bg-black p-3">
            <p className="text-[10px] sm:text-xs font-mono text-[#00ffff] break-all">{t("douban.help.sample")}</p>
          </div>

          <p className="mt-3 text-[11px] sm:text-xs text-gray-300 font-medium leading-relaxed">
            {t("douban.help.tip")}
          </p>

          <button
            type="button"
            onClick={onClose}
            className="mt-5 w-full border-4 border-black bg-[#00ffff] text-black py-2.5 font-black pixel-font uppercase tracking-wider text-xs shadow-[4px_4px_0_0_#ff00ff] hover:translate-y-0.5 hover:shadow-[2px_2px_0_0_#ff00ff] active:translate-y-1 active:shadow-none transition-all"
          >
            {t("douban.help.got_it")}
          </button>
        </div>
      </div>
    </div>
  );
}
