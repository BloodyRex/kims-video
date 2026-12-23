import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icons } from "./Icons";
import { useTrailerInfo } from "../hooks/useTrailer";
import useBackClose from "../hooks/useBackClose";

const BTN = "flex items-center justify-center border-4 border-black transition-colors flex-shrink-0 shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none";

function TrailerPlayerModal({ trailer, title, searchTitle, locale, onClose }) {
  const zh = locale === "zh";
  useBackClose(true, onClose);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const site = String(trailer?.site || "YouTube").toLowerCase();
  const key = trailer?.key || "";
  const embedSrc = site === "vimeo"
    ? `https://player.vimeo.com/video/${encodeURIComponent(key)}?autoplay=1`
    : `https://www.youtube.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0`;
  const externalUrl = site === "vimeo"
    ? `https://vimeo.com/${encodeURIComponent(key)}`
    : `https://www.youtube.com/watch?v=${encodeURIComponent(key)}`;
  const biliQuery = `${searchTitle || title || ""} ${zh ? "预告片" : "trailer"}`.trim();
  const biliUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(biliQuery)}`;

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
              key={`${site}:${key}`}
              src={embedSrc}
              title={trailer?.name || title || "Trailer"}
              className="absolute inset-0 w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        </div>
        <div className="p-4 flex flex-wrap items-center gap-2 bg-black">
          <a href={externalUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white text-black border-2 border-black text-[11px] font-black hover:bg-gray-100 shadow-[3px_3px_0_0_#000] active:translate-y-0.5 active:shadow-none">
            <Icons.Youtube className="w-3.5 h-3.5" />
            {zh ? "在 YouTube 打开 ↗" : "Open on YouTube ↗"}
          </a>
          <a href={biliUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#00ffff] text-black border-2 border-black text-[11px] font-black hover:bg-[#66ffff] shadow-[3px_3px_0_0_#000] active:translate-y-0.5 active:shadow-none">
            <span className="inline-flex w-3.5 h-3.5 flex-shrink-0"><Icons.Bilibili /></span>
            {zh ? "在 B 站搜索预告片 ↗" : "Search trailer on Bilibili ↗"}
          </a>
          <span className="text-[10px] text-gray-400 font-bold ml-auto">
            {zh ? "若内嵌视频无法播放，可改用右侧外链" : "If the embedded video is blocked, use the links above"}
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Music-preview-style yellow trailer button for movie / TV detail action rows.
 * Opens an in-page 16:9 player (TMDB official YouTube/Vimeo) and keeps a
 * Bilibili search fallback link. Disabled/grey when no official trailer exists.
 */
export default function TrailerPreviewButton({ item, locale = "zh", mediaType = "movie" }) {
  const zh = locale === "zh";
  const tmdbId = item?.tmdbId;
  const type = mediaType === "tv" || item?.mediaType === "tv" ? "tv" : "movie";
  const { trailer, loading } = useTrailerInfo(tmdbId, type);
  const [open, setOpen] = useState(false);
  const title = zh ? (item?.title || item?.titleEn || "") : (item?.titleEn || item?.title || "");
  const searchTitle = item?.titleEn || item?.title || "";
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
          searchTitle={searchTitle}
          locale={locale}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
