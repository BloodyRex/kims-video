import React from "react";
import { Icons } from "../Icons";
import { StarRating, TrailerButtons, makeEntry } from "../Cards";
import DetailFavButtons from "../DetailFavButtons";
import { posterUrl } from "../../utils/poster";
import { useOverlayLock } from "../../hooks/useOverlayLock";
import SourceRecords from "../SourceRecords";
import { posterUrl } from "../../utils/poster";
import { detailShareAttrs } from "../../utils/detailShare";
import TrailerPreviewButton from "../TrailerPreview";

export function PairDetailOverlay({ pair, posterMap, metaMap, locale, onClose }) {
  const recPoster = posterMap[pair.recommend.tmdbId];
  const meta = metaMap[pair.recommend.tmdbId] || {};
  const zh = locale === "zh";
  const recTitle = zh ? pair.recommend.title : (pair.recommend.titleEn || pair.recommend.title);
  const srcTitle = zh ? pair.source.title : (pair.source.titleEn || pair.source.title);
  const genres = meta.genres || [];
  useOverlayLock(onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto" onClick={onClose}>
      <div
        {...detailShareAttrs({
          locale, title: pair.recommend.title, titleEn: pair.recommend.titleEn, year: pair.recommend.year,
          typeLabel: zh ? "电影" : "MOVIE",
          summary: zh ? pair.reason : pair.reasonEn,
          rating: meta.rating, genres: genres,
          image: posterUrl(recPoster || ""),
        })}
        className="relative w-full max-w-md max-h-[90vh] overflow-y-auto bg-white border-4 border-black shadow-[8px_8px_0_0_rgba(0,255,255,1)]"
        onClick={e => e.stopPropagation()}
      >
        <button onClick={onClose} aria-label={zh ? "关闭详情" : "Close details"}
          className="sticky top-0 float-right z-20 m-2 w-9 h-9 bg-[#ff00ff] border-2 border-black text-white font-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors">×</button>
        <div className="bg-black text-white px-4 py-2.5 text-xs">
          <span className="font-black pixel-font uppercase text-[10px] text-[#ffff00]">
            {zh ? <>如果你喜欢《{pair.source.title}》</> : <>If you like {srcTitle}</>}
          </span>
        </div>
        <div className="flex gap-3 p-4 max-sm:p-3">
          {recPoster ? (
            <img src={posterUrl(recPoster)} alt={recTitle} className="w-24 h-36 object-cover border-2 border-black flex-shrink-0" />
          ) : (
            <div className="w-24 h-36 bg-gray-800 border-2 border-black flex items-center justify-center text-gray-500"><Icons.Film /></div>
          )}
          <div className="flex-1 min-w-0 flex flex-col">
            <h3 className="text-base font-black leading-tight">{recTitle}</h3>
            {(meta.rating || 0) > 0 && <div className="mt-1"><StarRating score={meta.rating} max={10} /></div>}
            {genres.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {genres.slice(0, 4).map((g, i) => (
                  <span key={i} className="text-[8px] px-1 bg-black text-white font-bold">{genreLabel(g, locale)}</span>
                ))}
              </div>
            )}
            <p className="text-xs text-gray-600 leading-relaxed mt-2 flex-1">{zh ? pair.reason : pair.reasonEn}</p>
            {/* Wall-style row: trailer preview + YouTube + Bilibili + IMDb + TMDB */}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <TrailerPreviewButton item={pair.recommend} locale={locale} mediaType="movie" />
              <TrailerButtons item={pair.recommend} locale={locale} size="lg" forceType="movie" />
              <a href={`https://www.imdb.com/find?q=${encodeURIComponent(((pair.recommend.titleEn || pair.recommend.title) + " " + (pair.recommend.year || "")).trim())}`}
                target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-center w-10 h-10 bg-[#F5C518] border-4 border-black hover:bg-[#dbaa00] transition-colors flex-shrink-0 overflow-hidden shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none" title="Open in IMDb">
                <Icons.Imdb className="w-full h-full" />
              </a>
              <a href={`https://www.themoviedb.org/movie/${pair.recommend.tmdbId}`} target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-center w-10 h-10 bg-[#0d253f] border-4 border-black hover:bg-[#163a5f] transition-colors flex-shrink-0 overflow-hidden shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none" title={zh ? "在 TMDB 查看" : "View on TMDB"}>
                <Icons.Tmdb className="w-full h-full p-1" />
              </a>
            </div>
            {Array.isArray(pair.recommend.rssSources) && pair.recommend.rssSources.length > 0 && (
              <div className="mt-3"><SourceRecords sources={pair.recommend.rssSources} locale={locale} /></div>
            )}
          </div>
        </div>
        {/* 想看 / 喜欢 —— 独立空白面板 */}
        <div className="p-4 max-sm:p-3 pt-0">
          <DetailFavButtons entry={makeEntry(pair.recommend, "movie")} locale={locale} />
        </div>
      </div>
    </div>
  );
}

export function genreLabel(g, locale) {
  return locale === "zh" ? g : g; // Will use actual GENRE_ZH from Cards
}