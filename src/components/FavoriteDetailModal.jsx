import React, { lazy, Suspense, useEffect, useState } from "react";
import { IntelDetailModal } from "./Cards";
import { favoriteKind } from "../utils/favoriteGroups";
import { normKeyPart, musicText } from "../utils/musicWall";

/**
 * 收藏卡片详情弹层（2026-12-30）。
 *
 * 背景（Rex）：收藏里的音乐作品之前统一走 IntelDetailModal，但收藏条目只是「保存那
 * 一刻的快照」（标题 / 艺人 / 封面 / links），没有来源、推荐语、分类、平台直达等
 * 真实数据 → 点开后详情几乎是空的（只有一行「暂无介绍」）。
 * 现在音乐类收藏先去 /api/music-wall.json 里按「链接 → 艺人+标题 → 中文译名 → 标题」
 * 找回原作品，用音乐墙同款 MusWorkDetailView 渲染（含来源记录、平台直达、30 秒试听）。
 * 找不到（作品已下架 / 改名）才退回快照版 IntelDetailModal，保证永远不会白屏。
 *
 * 懒加载：MusicWallDetailView 只在用户真的点开音乐收藏时才下载，不占首屏包。
 */
const MusicWorkDetailView = lazy(() =>
  import("./MusicWallDetailView").then((m) => ({ default: m.MusicWorkDetailView }))
);

let musicDocPromise = null;
function loadMusicDoc() {
  if (!musicDocPromise) {
    musicDocPromise = fetch("/api/music-wall.json")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => {
        musicDocPromise = null;
        return null;
      });
  }
  return musicDocPromise;
}

function linkUrlsOf(obj) {
  const out = new Set();
  for (const v of Object.values(obj || {})) {
    if (!v) continue;
    if (typeof v === "string") {
      if (/^https?:\/\//i.test(v)) out.add(v);
    } else if (typeof v === "object" && typeof v.url === "string") {
      out.add(v.url);
    } else if (typeof v === "object") {
      // storefronts: { cn: {url}, tw: {url}, ... }
      for (const inner of Object.values(v)) {
        if (inner && typeof inner === "object" && typeof inner.url === "string") out.add(inner.url);
      }
    }
  }
  return out;
}

/** 在音乐墙数据里找回收藏对应的作品（导出便于单测）。 */
export function findMusicWork(doc, fav) {
  const works = Array.isArray(doc?.works) ? doc.works : [];
  if (!works.length || !fav) return null;

  // 1) 平台直链完全一致（最可靠）
  const favUrls = linkUrlsOf(fav.links);
  if (favUrls.size) {
    const byUrl = works.find((w) => {
      for (const u of linkUrlsOf(w.links)) if (favUrls.has(u)) return true;
      return false;
    });
    if (byUrl) return byUrl;
  }

  const title = normKeyPart(fav.titleEn || fav.title || "");
  if (!title) return null;
  const artist = normKeyPart(fav.artist || "");
  const zhMap = doc.zhMap || null;
  const titleMatches = (w) => {
    if (normKeyPart(w.title || "") === title) return true;
    const translated = normKeyPart(musicText(zhMap, w.title || "", "zh"));
    return !!translated && translated === title;
  };
  const withArtist = works.filter((w) => titleMatches(w) && (!artist || normKeyPart(w.artist || "") === artist));
  if (withArtist.length === 1) return withArtist[0];
  if (withArtist.length > 1 && fav.year) {
    const y = String(fav.year);
    const hit = withArtist.find((w) => String(w.year || (w.releaseDate || "").slice(0, 4)) === y);
    if (hit) return hit;
  }
  // 2) 艺人名对不上（改名 / 多艺人写法）→ 标题唯一命中
  if (artist) {
    const byTitle = works.filter(titleMatches);
    if (byTitle.length === 1) return byTitle[0];
    if (byTitle.length > 1 && fav.year) {
      const y = String(fav.year);
      const hit = byTitle.find((w) => String(w.year || (w.releaseDate || "").slice(0, 4)) === y);
      if (hit) return hit;
    }
  }
  return withArtist[0] || null;
}

function LoadingBox({ locale, onClose }) {
  const zh = locale === "zh";
  return (
    <div className="bg-black border-4 border-[#ff00ff] px-4 sm:px-6 py-4 flex items-center justify-between shadow-[6px_6px_0_0_#ff00ff]">
      <span className="font-black pixel-font text-[#ffff00] text-xs">
        {zh ? "加载专辑详情…" : "Loading album…"}
      </span>
      <button
        onClick={onClose}
        aria-label={zh ? "关闭详情" : "Close details"}
        className="w-9 h-9 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center font-black text-sm sm:text-xs hover:bg-black hover:text-[#ff00ff] transition-colors pixel-font flex-shrink-0"
      >
        X
      </button>
    </div>
  );
}

function MusicFavoriteDetail({ fav, locale, onClose }) {
  const [state, setState] = useState({ loading: true, doc: null, work: null });

  useEffect(() => {
    let alive = true;
    setState({ loading: true, doc: null, work: null });
    loadMusicDoc().then((doc) => {
      if (!alive) return;
      setState({ loading: false, doc, work: doc ? findMusicWork(doc, fav) : null });
    });
    return () => { alive = false; };
  }, [fav]);

  if (state.loading) return <LoadingBox locale={locale} onClose={onClose} />;

  if (state.work) {
    return (
      <Suspense fallback={<LoadingBox locale={locale} onClose={onClose} />}>
        <MusicWorkDetailView
          work={state.work}
          preferences={state.doc?.preferences || {}}
          locale={locale}
          zhMap={state.doc?.zhMap || null}
          onClose={onClose}
        />
      </Suspense>
    );
  }

  // 作品已不在音乐墙数据里（下架 / 改名 / 长尾）→ 退回收藏快照详情（至少封面、艺人、平台按钮还在）
  return (
    <div className="bg-black border-8 border-[#ff00ff] shadow-[12px_12px_0_0_#00ffff]">
      <IntelDetailModal item={fav} type={fav.type || "album"} locale={locale} onClose={onClose} />
    </div>
  );
}

/**
 * 收藏卡片详情：音乐 → 音乐墙同款详情；其余 → 原有 IntelDetailModal。
 * @param {object} props
 * @param {string} [props.zClass] 浮层层级（购物车内 z-[60]，首页面板 z-50）
 */
export default function FavoriteDetailModal({ fav, locale, onClose, zClass = "z-50" }) {
  const isMusic = favoriteKind(fav) === "music";
  return (
    <div
      className={`fixed inset-0 ${zClass} bg-black/90 flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto`}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      {isMusic ? (
        <div className="w-full max-w-4xl my-4 sm:my-6">
          <MusicFavoriteDetail fav={fav} locale={locale} onClose={onClose} />
        </div>
      ) : (
        <div className="w-full max-w-4xl bg-black border-8 border-[#ff00ff] shadow-[12px_12px_0_0_#00ffff] my-6">
          <IntelDetailModal item={fav} type={fav.type || "movie"} locale={locale} onClose={onClose} />
        </div>
      )}
    </div>
  );
}
