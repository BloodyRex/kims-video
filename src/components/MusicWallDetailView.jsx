import React from "react";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { WORK_TYPE_LABEL } from "../../config/music-wall.config.js";
import { scoreWork, assignWorkCategories, categoryLabel, isSpecialWork } from "../utils/musicWall";
import PlatformLink from "./PlatformLink";
import SafeCover from "./SafeCover";
import useBackClose from "../hooks/useBackClose";

function Cover({ work, locale }) {
  const zh = locale === "zh";
  const title = work.title || work.artist || "";
  return (
    <SafeCover
      src={work.cover || work.poster || ""}
      alt={title}
      icon="music"
      label={title}
      className="w-full aspect-square object-cover border-4 border-black"
    />
  );
}

export function MusicWorkDetailView({ work, preferences, locale, onClose }) {
  const zh = locale === "zh";
  const typeInfo = WORK_TYPE_LABEL[work.workType] || WORK_TYPE_LABEL.other;
  const score = scoreWork(work, preferences || {});
  const sources = work.sources || [];
  // Categories are mutually exclusive & recomputed from signals (ignore stale stored lists);
  // special works belong to 特别企划 instead of the four discovery categories.
  const specialWork = isSpecialWork(work);
  const cats = specialWork ? [] : assignWorkCategories(work);
  const catText = specialWork
    ? (zh ? "特别企划" : "Special Projects")
    : (cats.map((c) => categoryLabel(c, locale)).join(" · ") || categoryLabel("hidden", locale));
  const autoTags = zh ? (work.autoTags || []) : (work.tagsEn?.length ? work.tagsEn : (work.autoTags || []));
  const manualTags = work.manualTags || [];
  const summary = zh
    ? (work.highlight || work.summary || sources[0]?.excerpt || "")
    : (work.highlightEn || work.summaryEn || work.highlight || work.summary || sources[0]?.excerpt || "");
  const typeLabel = zh ? typeInfo.zh : typeInfo.en;
  const searchQuery = `${work.artist || ""} ${work.title || ""}`.trim();

  return (
    <div>
      {/* Bar — same as Intelligence detail modal; sticky for long mobile views */}
      <div className="sticky top-0 z-30 flex items-center justify-between bg-black border-4 border-[#ff00ff] px-4 sm:px-6 py-3 mb-6 shadow-[6px_6px_0_0_#ff00ff]">
        <span className="font-black pixel-font text-[#ff00ff] text-xs sm:text-sm flex-shrink-0">
          {zh ? "专辑详情" : "ALBUM DETAILS"}
        </span>
        <button
          onClick={onClose}
          aria-label={zh ? "关闭详情" : "Close details"}
          className="w-9 h-9 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center font-black text-sm sm:text-xs hover:bg-black hover:text-[#ff00ff] transition-colors pixel-font flex-shrink-0">
          X
        </button>
      </div>

      <div className="bg-white border-8 max-sm:border-4 border-black p-6 max-sm:p-4 md:p-8 shadow-[16px_16px_0_0_#ffff00] max-sm:shadow-[8px_8px_0_0_#ffff00]">
        {/* Cover + info row — mirrors Intelligence music card/detail format */}
        <div className="flex flex-col md:flex-row gap-6 max-sm:gap-4 mb-4">
          <div className="w-full md:w-48 flex-shrink-0">
            <Cover work={work} locale={locale} />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-baseline gap-3 mb-4 bg-black p-3 border-2 border-[#00ffff]">
              <h2 className="text-2xl sm:text-3xl font-black text-white break-words">{work.title}</h2>
              {work.artist && <span className="text-gray-400 italic font-bold text-sm">{work.artist}</span>}
              <span className="bg-[#ff00ff] text-white px-2 py-1 font-black pixel-font text-xs border-2 border-white ml-auto leading-none">
                {work.year || (work.releaseDate || "").slice(0, 4) || ""} | {typeLabel}
              </span>
            </div>

            <div className="bg-black border-2 border-[#ffff00] p-3 mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#ffff00] font-black pixel-font">
                {catText}
              </span>
              {work.pinned && <span className="bg-[#ff00ff] text-white px-2 py-0.5 font-black text-[10px] border border-white leading-none">{zh ? "管理员置顶" : "PINNED"}</span>}
              {work.featured && <span className="bg-[#ffff00] text-black px-2 py-0.5 font-black text-[10px] border border-black leading-none">{zh ? "重点推荐" : "FEATURED"}</span>}
              {sources.length > 1 && <span className="bg-[#00ffff] text-black px-2 py-0.5 font-black text-[10px] border border-black leading-none">{zh ? `${sources.length} 个来源` : `${sources.length} SOURCES`}</span>}
            </div>

            {autoTags.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {autoTags.map((tg, i) => (
                  <span key={i} className="bg-black text-white px-2 py-1 font-black text-xs border-2 border-gray-600 pixel-font leading-none">{tg}</span>
                ))}
              </div>
            )}
            {manualTags.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {manualTags.map((tg, i) => (
                  <span key={i} className="bg-[#ff00ff] text-black px-2 py-1 font-black text-xs border-2 border-black pixel-font leading-none">#{tg}</span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-500 font-bold mb-3">
              <span>{zh ? "发行日期：" : "Release: "}{work.releaseDate || (zh ? "来源未提供" : "Not provided")}</span>
              <span>{zh ? "首次收录：" : "First seen: "}{work.firstSeen || "—"}</span>
              <span>{zh ? "作品类型：" : "Type: "}{typeLabel}</span>
              <span>{zh ? "推荐权重：" : "Weight: "}{score.score}{score.reasons.length ? ` · ${score.reasons.join(", ")}` : ""}</span>
            </div>

            {/* Action buttons — platform links with mobile app hand-off + web fallback */}
            <div className="flex flex-wrap items-center gap-2">
              <PlatformLink service="spotify" query={searchQuery}
                className="flex items-center justify-center w-10 h-10 bg-white border-4 border-black hover:bg-gray-100 transition-colors flex-shrink-0 shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none" title="Open in Spotify">
                <Icons.Spotify className="w-full h-full" />
              </PlatformLink>
              <PlatformLink service="appleMusic" query={searchQuery}
                className="flex items-center justify-center w-10 h-10 bg-white border-4 border-black hover:bg-gray-100 transition-colors flex-shrink-0 overflow-hidden shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none" title="Open in Apple Music">
                <Icons.AppleMusic className="w-full h-full" />
              </PlatformLink>
              <PlatformLink service="netease" query={searchQuery}
                className="flex items-center justify-center w-10 h-10 bg-[#C20C0C] border-4 border-black hover:bg-[#a00a0a] transition-colors flex-shrink-0 overflow-hidden shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none" title="Open in NetEase Cloud Music">
                <Icons.NeteaseCloudMusic className="w-full h-full" />
              </PlatformLink>
              <PlatformLink service="bandcamp" query={searchQuery}
                className="flex items-center justify-center w-10 h-10 bg-[#1DA0C3] border-4 border-black hover:bg-[#1788a8] transition-colors flex-shrink-0 overflow-hidden shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none" title="Open in Bandcamp">
                <Icons.Bandcamp className="w-full h-full" />
              </PlatformLink>
            </div>
          </div>
        </div>

        {/* Summary / editorial highlight — same gray box as Intelligence modal */}
        <div className="bg-[#f0f0f0] border-4 border-black p-4 mb-4">
          <p className="text-black font-bold leading-relaxed text-sm sm:text-base">
            {summary || (zh ? "暂无介绍" : "No synopsis available")}
          </p>
        </div>

        {work.manualNote && (
          <p className="text-[11px] text-gray-700 font-bold bg-[#ffff99] border-2 border-black p-2 mb-4">{zh ? "人工备注：" : "Manual note: "}{work.manualNote}</p>
        )}

        {/* Retained Music Wall content: source records */}
        <div className="space-y-3 pt-2 border-t-4 border-black">
          <h3 className="text-sm font-black uppercase bg-black text-[#00ffff] inline-block px-3 py-1 border-2 border-black">
            {zh ? `推荐来源记录（${sources.length}）` : `SOURCE RECORDS (${sources.length})`}
          </h3>
          {sources.map((s, i) => (
            <div key={`${s.source}-${s.url}-${i}`} className="border-2 border-black bg-[#f7f7f7] p-3">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-[10px] font-black px-1.5 py-0.5 bg-black text-white">{s.sourceName || s.source}</span>
                <span className="text-[9px] font-black px-1.5 py-0.5 bg-[#ffff00] text-black border border-black">{s.sourceCategory || "—"}</span>
                <span className="text-[10px] text-gray-500 font-bold">{s.publishedAt ? s.publishedAt.slice(0, 10) : ""}{s.author ? ` · ${s.author}` : ""}</span>
              </div>
              {s.articleTitle && (s.url ? (
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-xs font-black text-black hover:text-[#ff00ff] underline break-words">
                  {s.articleTitle} ↗
                </a>
              ) : (
                <span className="text-xs font-black text-black">{s.articleTitle}</span>
              ))}
              {s.excerpt && <p className="text-[11px] text-gray-600 leading-relaxed mt-1">{s.excerpt}</p>}
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-center gap-4 pt-6 pb-8 pb-safe">
        <button
          onClick={onClose}
          className="flex items-center text-white bg-black border-4 border-[#00ffff] px-6 py-3 uppercase font-bold hover:bg-[#00ffff] hover:text-black transition-colors pixel-font text-sm shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none">
          {zh ? "← 返回音乐墙" : "← BACK TO MUSIC WALL"}
        </button>
      </div>
    </div>
  );
}

export function MusicSpecialDetailOverlay({ article, locale, onClose }) {
  const zh = locale === "zh";
  useBackClose(true, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col bg-white border-4 border-black shadow-[8px_8px_0_0_#00ffff]" onClick={(e) => e.stopPropagation()}>
        {/* Persistent header bar: close button stays visible while the article scrolls */}
        <div className="flex items-center justify-between gap-2 bg-black border-b-4 border-[#ff00ff] px-4 py-2 flex-shrink-0">
          <span className="text-[10px] font-black pixel-font text-[#ff00ff] uppercase truncate">
            {zh ? "专题 / 来源记录" : "SPECIAL / FEATURE"}
          </span>
          <button onClick={onClose} aria-label={zh ? "关闭专题" : "Close feature"}
            className="w-9 h-9 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-white font-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors flex-shrink-0">×</button>
        </div>
        <div className="p-5 max-sm:p-4 overflow-y-auto">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="text-[10px] font-black px-2 py-1 bg-black text-white">📰 {zh ? "专题 / 来源记录" : "SPECIAL / FEATURE"}</span>
            <span className="text-[10px] font-black px-2 py-1 bg-[#ffff00] text-black border border-black">{article.sourceName || article.source}</span>
            {article.sourceCategory && <span className="text-[10px] font-black px-2 py-1 bg-[#00ffff] text-black border border-black">{article.sourceCategory}</span>}
          </div>
          <h2 className="text-xl sm:text-2xl font-black leading-tight mb-2 break-words">{article.title}</h2>
          <p className="text-[10px] text-gray-500 font-bold mb-3">
            {article.publishedAt ? article.publishedAt.slice(0, 10) : ""}{article.author ? ` · ${article.author}` : ""}
          </p>
          {article.image && (
            <img src={article.image} alt={article.title} className="w-full max-h-64 object-cover border-2 border-black mb-3" loading="lazy" />
          )}
          {article.excerpt && <p className="text-sm text-gray-700 leading-relaxed mb-4">{article.excerpt}</p>}
          {article.url && (
            <a href={article.url} target="_blank" rel="noopener noreferrer"
              className="inline-block px-4 py-2 bg-black text-white border-4 border-[#ffff00] font-black text-xs pixel-font uppercase shadow-[4px_4px_0_0_#000] hover:bg-[#ffff00] hover:text-black transition-colors">
              {zh ? "阅读原文 ↗" : "READ AT SOURCE ↗"}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export default MusicWorkDetailView;
