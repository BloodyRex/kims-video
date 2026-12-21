import React from "react";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { WORK_TYPE_LABEL } from "../../config/music-wall.config.js";
import { scoreWork, preferenceMatch } from "../utils/musicWall";

const TAG_COLORS = {
  auto: "bg-black text-[#00ffff] border-[#00ffff]",
  manual: "bg-[#ff00ff] text-black border-black",
  source: "bg-[#ffff00] text-black border-black",
};

function Cover({ work, locale, size = "lg" }) {
  const zh = locale === "zh";
  const title = work.title || work.artist || "";
  const cls = size === "lg" ? "w-full md:w-52 h-auto aspect-square object-cover" : "w-full aspect-square object-cover";
  if (work.cover) {
    return <img src={work.cover} alt={title} className={`${cls} border-4 border-black`} loading="lazy" />;
  }
  return (
    <div className={`${cls} border-4 border-black bg-gradient-to-br from-[#ff00ff] via-[#111] to-[#00ffff] flex flex-col items-center justify-center text-white p-3 text-center`}>
      <Icons.Music className="w-10 h-10 mb-2 opacity-80" />
      <span className="text-[11px] font-black line-clamp-3">{title}</span>
      <span className="text-[9px] text-white/70 mt-1">{zh ? "程序生成封面" : "Generated cover"}</span>
    </div>
  );
}

export function MusicWorkDetailView({ work, preferences, locale, onClose }) {
  const zh = locale === "zh";
  const typeInfo = WORK_TYPE_LABEL[work.workType] || WORK_TYPE_LABEL.other;
  const score = scoreWork(work, preferences || {});
  const pref = preferenceMatch(work, preferences || {});
  const sources = work.sources || [];
  const autoTags = work.autoTags || [];
  const manualTags = work.manualTags || [];

  return (
    <div>
      <div className="flex items-center justify-between bg-black border-4 border-[#ffff00] px-4 sm:px-6 py-3 mb-6 shadow-[6px_6px_0_0_#ffff00]">
        <span className="font-black pixel-font text-[#ffff00] text-xs sm:text-sm flex-shrink-0">
          {zh ? "音乐作品详情" : "MUSIC DETAILS"}
        </span>
        <button
          onClick={onClose}
          className="w-7 h-7 sm:w-8 sm:h-8 bg-[#ffff00] border-2 border-black text-black flex items-center justify-center font-black text-xs sm:text-sm hover:bg-black hover:text-[#ffff00] transition-colors pixel-font flex-shrink-0"
        >X</button>
      </div>

      <div className="bg-white border-8 max-sm:border-4 border-black p-6 max-sm:p-4 md:p-8 shadow-[16px_16px_0_0_#ff00ff] max-sm:shadow-[8px_8px_0_0_#ff00ff]">
        <div className="flex flex-col md:flex-row gap-6 max-sm:gap-4 mb-4">
          <div className="w-full md:w-52 flex-shrink-0">
            <Cover work={work} locale={locale} />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-baseline gap-3 mb-4 bg-black p-3 border-2 border-[#00ffff]">
              <h2 className="text-2xl sm:text-3xl font-black text-white break-words">{work.title}</h2>
              {work.artist && <span className="text-[#00ffff] font-bold">{work.artist}</span>}
              <span className="bg-[#ffff00] text-black px-2 py-1 font-black pixel-font text-xs border-2 border-white ml-auto leading-none">
                {zh ? typeInfo.zh : typeInfo.en}
              </span>
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              {work.pinned && <span className="bg-[#ff00ff] text-white px-2 py-1 font-black text-xs border-2 border-black leading-none">{zh ? "管理员置顶" : "PINNED"}</span>}
              {work.featured && <span className="bg-[#ffff00] text-black px-2 py-1 font-black text-xs border-2 border-black leading-none">{zh ? "重点推荐" : "FEATURED"}</span>}
              {sources.length > 1 && <span className="bg-[#00ffff] text-black px-2 py-1 font-black text-xs border-2 border-black leading-none">{zh ? `${sources.length} 个来源推荐` : `${sources.length} SOURCES`}</span>}
              {work.editorialPick && <span className="bg-black text-[#ffff00] px-2 py-1 font-black text-xs border-2 border-black leading-none">{zh ? "来源编辑精选" : "EDITORIAL PICK"}</span>}
              {work.review && <span className="bg-black text-white px-2 py-1 font-black text-xs border-2 border-black leading-none">{zh ? "来源评论" : "REVIEWED"}</span>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600 font-bold mb-4">
              <span>{zh ? "发行日期：" : "Release: "}{work.releaseDate || (zh ? "来源未提供" : "Not provided")}</span>
              <span>{zh ? "首次收录：" : "First seen: "}{work.firstSeen || "—"}</span>
              <span>{zh ? "作品类型：" : "Type: "}{zh ? typeInfo.zh : typeInfo.en}</span>
              <span>{zh ? "推荐权重：" : "Weight: "}{score.score}{score.reasons.length ? ` · ${score.reasons.join(", ")}` : ""}</span>
            </div>

            <div className="space-y-2 mb-4">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[9px] font-black pixel-font text-gray-500 w-20">{zh ? "自动风格" : "AUTO TAGS"}</span>
                {autoTags.length ? autoTags.map((t, i) => (
                  <span key={i} className={`text-[9px] px-1.5 py-0.5 border font-black ${TAG_COLORS.auto}`}>{t}</span>
                )) : <span className="text-[10px] text-gray-400">—</span>}
              </div>
              {manualTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[9px] font-black pixel-font text-gray-500 w-20">{zh ? "人工标签" : "MANUAL"}</span>
                  {manualTags.map((t, i) => (
                    <span key={i} className={`text-[9px] px-1.5 py-0.5 border font-black ${TAG_COLORS.manual}`}>{t}</span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[9px] font-black pixel-font text-gray-500 w-20">{zh ? "来源分类" : "SOURCE TAGS"}</span>
                {(work.sourceTags || []).slice(0, 8).map((t, i) => (
                  <span key={i} className={`text-[9px] px-1.5 py-0.5 border font-black ${TAG_COLORS.source}`}>{t}</span>
                ))}
              </div>
            </div>

            {(work.pinned || work.featured || pref.artist || pref.genres.length || pref.type || pref.themes.length) && (
              <div className="bg-[#f0f0f0] border-2 border-black p-2.5 text-[10px] text-gray-700 font-bold leading-relaxed">
                {zh ? "推荐依据：" : "Why recommended: "}
                {[
                  work.pinned ? (zh ? "管理员置顶" : "pinned") : "",
                  work.featured ? (zh ? "重点推荐" : "featured") : "",
                  pref.artist ? (zh ? "匹配偏好艺人" : "artist preference") : "",
                  pref.genres.length ? (zh ? `匹配偏好风格（${pref.genres.join("、")}）` : `genre preference (${pref.genres.join(", ")})`) : "",
                  pref.type ? (zh ? "匹配偏好类型" : "type preference") : "",
                  pref.themes.length ? (zh ? `匹配偏好主题（${pref.themes.join("、")}）` : `theme preference (${pref.themes.join(", ")})`) : "",
                ].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-3">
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
              {s.articleTitle && (
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-xs font-black text-black hover:text-[#ff00ff] underline break-words">
                  {s.articleTitle} ↗
                </a>
              )}
              {s.excerpt && <p className="text-[11px] text-gray-600 leading-relaxed mt-1">{s.excerpt}</p>}
            </div>
          ))}
          {work.manualNote && (
            <p className="text-[11px] text-gray-600 font-bold bg-[#ffff99] border-2 border-black p-2">{zh ? "人工备注：" : "Manual note: "}{work.manualNote}</p>
          )}
        </div>
      </div>

      <div className="flex justify-center gap-4 pt-6 pb-8 pb-safe">
        <button
          onClick={onClose}
          className="flex items-center text-white bg-black border-4 border-[#00ffff] px-6 py-3 uppercase font-bold hover:bg-[#00ffff] hover:text-black transition-colors pixel-font text-sm shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none"
        >
          {zh ? "← 返回音乐墙" : "← BACK TO MUSIC WALL"}
        </button>
      </div>
    </div>
  );
}

export function MusicSpecialDetailOverlay({ article, locale, onClose }) {
  const zh = locale === "zh";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border-4 border-black shadow-[8px_8px_0_0_#00ffff]" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose}
          className="absolute top-2 right-2 z-10 w-8 h-8 bg-[#ff00ff] border-2 border-black text-white font-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors">×</button>
        <div className="p-5 max-sm:p-4">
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
