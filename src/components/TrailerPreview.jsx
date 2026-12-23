import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icons } from "./Icons";
import { useTrailerInfo } from "../hooks/useTrailer";
import useBackClose from "../hooks/useBackClose";

const BTN = "flex items-center justify-center border-4 border-black transition-colors flex-shrink-0 shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none";

function TrailerPlayerModal({ trailer, title, locale, onClose }) {
  const zh = locale === "zh";
  useBackClose(true, onClose);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const site = String(trailer?.site || "YouTube").toLowerCase();
  const key = trailer?.key || "";
  // Mobile embedded players are far more sensitive to YouTube's anti-bot
  // gate. Use the privacy-enhanced nocookie host, declare the embedding origin
  // and playsinline, and let the user start playback manually (no autoplay).
  const isMobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  const origin = typeof window !== "undefined" ? window.location.origin : "https://bloodyrex.xyz";
  const ytParams = new URLSearchParams({
    autoplay: isMobile ? "0" : "1",
    playsinline: "1",
    rel: "0",
    origin,
  });
  const embedSrc = site === "vimeo"
    ? `https://player.vimeo.com/video/${encodeURIComponent(key)}?autoplay=${isMobile ? "0" : "1"}&playsinline=1`
    : `${isMobile ? "https://www.youtube-nocookie.com" : "https://www.youtube.com"}/embed/${encodeURIComponent(key)}?${ytParams.toString()}`;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-3 sm:p-6 overflow-y-auto"
      role="dialog" aria-modal="true" aria-label={zh ? "预告片试看" : "Trailer preview"}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <div className="w-full max-w-3xl bg-black border-4 border-[#ff00ff] shadow-[8px_8px_0_0_#00ffff]">
        <div className="flex items-center justify-between gap-2 bg-black border-b-4 border-[#ff00ff] px-4 py-2.5">
          <span className="text-[11px] sm:text-xs font-black pixel-font text-[#ff00ff] uppercase truncate">
            {zh ? "预告片试看" : "TRAILER PREVIEW"} · {title}
          </span>
          <button type="button" onClick={onClose} aria-label={zh ? "关闭预告片" : "Close trailer"}
            className="w-9 h-9 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black font-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors flex-shrink-0">
            X
          </button>
        </div>
        <div className="bg-black">
          <div className="relative w-full" style={{ aspectRatio: "16 / 9" }}>
            <iframe
              key={`${site}:${key}:${isMobile ? "m" : "d"}`}
              src={embedSrc}
              title={trailer?.name || title || "Trailer"}
              className="absolute inset-0 w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              loading="eager"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        </div>
        {isMobile && (
          <p className="px-4 py-2.5 text-[10px] sm:text-[11px] text-gray-400 font-bold leading-relaxed border-t-2 border-[#ff00ff]/60">
            {zh
              ? "若内嵌播放仍提示登录验证，请关闭本窗口，使用详情页的 YouTube 或哔哩哔哩按钮打开。"
              : "If playback still asks you to sign in, close this window and use the YouTube or Bilibili button on the detail page."}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}

/**
 * Music-preview-style yellow trailer button for movie / TV detail action rows.
 * Opens an in-page 16:9 player (TMDB official YouTube/Vimeo); the YouTube and
 * Bilibili buttons live once on the detail action row (no duplicates here).
 * Disabled/grey when no official trailer exists.
 */
export default function TrailerPreviewButton({ item, locale = "zh", mediaType = "movie" }) {
  const zh = locale === "zh";
  const tmdbId = item?.tmdbId;
  const type = mediaType === "tv" || item?.mediaType === "tv" ? "tv" : "movie";
  const { trailer, loading } = useTrailerInfo(tmdbId, type);
  const [open, setOpen] = useState(false);
  const title = zh ? (item?.title || item?.titleEn || "") : (item?.titleEn || item?.title || "");
  const available = Boolean(trailer?.key && (!trailer.site || ["YouTube", "Vimeo"].includes(trailer.site)));
  const disabledTitle = loading
    ? (zh ? "正在查找官方预告片…" : "Looking up the official trailer…")
    : (available ? (zh ? "试看官方预告片" : "Watch the official trailer") : (zh ? "暂未找到官方预告片" : "No official trailer found yet"));

  return (
    <>
      <button
        type="button"
        disabled={!available}
        onClick={() => { if (available) setOpen(true); }}
        title={disabledTitle}
        aria-label={zh ? "预告片试看" : "Trailer preview"}
        className={`${BTN} h-10 px-3 gap-1.5 font-black text-xs sm:text-sm ${available
          ? "bg-[#ffff00] text-black hover:bg-[#ffff99]"
          : "bg-gray-100 text-gray-500 opacity-35 cursor-not-allowed shadow-none"}`}
      >
        {loading && !available
          ? <Icons.Loader2 className="w-4 h-4 animate-spin" />
          : <Icons.Play className="w-4 h-4" />}
        <span className="whitespace-nowrap">{zh ? "预告片" : "Trailer"}</span>
      </button>
      {open && available && (
        <TrailerPlayerModal
          trailer={trailer}
          title={title}
          locale={locale}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
