import React, { useCallback, useState } from "react";

const canCopyImage = () =>
  typeof navigator !== "undefined" && !!navigator.clipboard?.write && typeof window !== "undefined" && typeof window.ClipboardItem !== "undefined";

const canNativeFileShare = () => {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try { return navigator.canShare({ files: [new File(["x"], "test.png", { type: "image/png" })] }); } catch { return false; }
};

/**
 * 卡片图片预览弹窗（2026-12-25）：与详情卡片图片同一套动作 ——
 * 复制图片（桌面端直接粘贴进微信/QQ）· 保存图片 · 系统分享（手机）· 关闭。
 * 预览用 object-contain + max-h，整张图可见、保持原始比例。
 */
export default function CardImageModal({ image, locale = "zh", onClose }) {
  const zh = locale === "zh";
  const [toast, setToast] = useState("");
  const flash = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? "" : t)), 2400);
  }, []);
  if (!image) return null;

  const copyImage = async () => {
    if (!image.blob) return;
    if (!canCopyImage()) {
      flash(zh ? "当前浏览器不支持复制图片，请用「保存图片」" : "This browser can't copy images — use Save Image");
      return;
    }
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ "image/png": image.blob })]);
      flash(zh ? "图片已复制，可直接粘贴到微信" : "Image copied — paste into WeChat");
      return;
    } catch { /* Safari 需要 promise 形式 */ }
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ "image/png": Promise.resolve(image.blob) })]);
      flash(zh ? "图片已复制，可直接粘贴到微信" : "Image copied — paste into WeChat");
    } catch (e) {
      console.error("Copy image failed", e);
      flash(zh ? "复制图片失败，请改用「保存图片」" : "Copy failed — use Save Image instead");
    }
  };

  const shareNative = async () => {
    if (!image.blob || !canNativeFileShare()) return;
    try {
      await navigator.share({ files: [new File([image.blob], image.filename || "kims-video.png", { type: "image/png" })] });
    } catch (e) {
      if (e?.name !== "AbortError") flash(zh ? "系统分享失败，请长按图片保存" : "Share failed — long-press the image instead");
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-3 sm:p-6 overflow-y-auto" onClick={onClose}>
      <div className="w-full max-w-[460px] bg-black border-4 border-[#ff00ff] shadow-[8px_8px_0_0_#00ffff] p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 border-b-2 border-[#ff00ff] pb-2 mb-3">
          <span className="text-[11px] font-black pixel-font text-[#ff00ff] uppercase truncate">
            {zh ? "卡片图片" : "CARD IMAGE"}
          </span>
          <button onClick={onClose} aria-label={zh ? "关闭" : "Close"}
            className="w-8 h-8 bg-[#ff00ff] border-2 border-black text-black font-black flex items-center justify-center flex-shrink-0">X</button>
        </div>
        <div className="bg-[#05050a] flex justify-center items-start">
          <img
            src={image.dataUrl}
            alt={image.filename || "card image"}
            className="block max-w-full max-h-[58vh] w-auto h-auto object-contain border-2 border-[#00ffff]"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <button onClick={copyImage}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#00ffff] text-black border-2 border-black text-xs font-black hover:bg-[#66ffff] shadow-[3px_3px_0_0_#000] active:translate-y-0.5 active:shadow-none">
            {zh ? "复制图片" : "Copy Image"}
          </button>
          <a href={image.dataUrl} download={image.filename || "kims-video.png"}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#ffff00] text-black border-2 border-black text-xs font-black hover:bg-[#ffff99] shadow-[3px_3px_0_0_#000] active:translate-y-0.5 active:shadow-none">
            {zh ? "保存图片 ↗" : "Save Image ↗"}
          </a>
          {canNativeFileShare() && (
            <button onClick={shareNative}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-black text-[#ff00ff] border-2 border-[#ff00ff] text-xs font-black hover:bg-[#ff00ff] hover:text-black transition-colors">
              {zh ? "系统分享" : "Share…"}
            </button>
          )}
          <button onClick={onClose}
            className="px-4 py-2 bg-black text-[#ff00ff] border-2 border-[#ff00ff] text-xs font-black hover:bg-[#ff00ff] hover:text-black transition-colors">
            {zh ? "关闭" : "CLOSE"}
          </button>
        </div>
      </div>
      {toast && (
        <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-[95] bg-black border-2 border-[#ffff00] text-[#ffff00] px-4 py-2 text-xs font-bold shadow-[3px_3px_0_0_#000] pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
