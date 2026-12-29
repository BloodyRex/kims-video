import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useJsonData } from "../../hooks/useJsonData";
import { SectionHeader, WallStyleCard } from "../Cards";
import { useLocale } from "../../i18n";

function LoadingSpinner({ locale }) {
  return (
    <div className="flex items-center justify-center py-16">
      <span className="text-gray-500 text-xs pixel-font">{locale === "zh" ? "数据加载中..." : "Loading..."}</span>
    </div>
  );
}

function DataError({ locale, onRetry }) {
  return (
    <div className="text-center py-8">
      <p className="text-red-400 text-xs pixel-font mb-4">
        {locale === "zh" ? "数据加载失败，请稍后重试" : "Failed to load data. Please retry."}
      </p>
      <button
        onClick={onRetry}
        className="inline-block px-6 py-2 text-xs font-black bg-[#ffff00] border-4 border-black pixel-font uppercase shadow-[4px_4px_0_0_#000] hover:translate-y-1 transition-all"
      >
        {locale === "zh" ? "重试" : "RETRY"}
      </button>
    </div>
  );
}

/**
 * Intelligence → 电影节精选 (between 剧集 and 搜索).
 * Content: festival films collected for Intelligence, grouped by festival source.
 * Buttons: every festival currently recorded on the /festivals page
 * (/api/festivals.json → festivals[]), using festivalId to match films from
 * /api/festival-films.json (TMDB-matched) and /api/movies.json festival list.
 */
function FestivalPicksView({ locale, onViewDetail }) {
  const zh = locale === "zh";
  const { data: festivalsData, loading: fLoading, error: fError, retry: fRetry } = useJsonData("/api/festivals.json");
  const { data: filmDoc, loading: ffLoading, error: ffError, retry: ffRetry } = useJsonData("/api/festival-films.json");
  const { data: movies, loading: mvLoading, error: mvError, retry: mvRetry } = useJsonData("/api/movies.json");
  const [festivalId, setFestivalId] = useState(null);

  const festivals = useMemo(() => {
    const list = Array.isArray(festivalsData?.festivals) ? festivalsData.festivals : [];
    return list.map((f) => {
      const id = f.festivalId || String(f.slug || "").replace(/-\d{4}$/, "");
      return {
        id,
        slug: f.slug,
        zh: f.name?.zh || f.zh || f.slug || id,
        en: f.name?.en || f.en || f.slug || id,
        year: f.year,
      };
    });
  }, [festivalsData]);

  // Per-festival TMDB-matched film list: merge both public datasets, dedup by festival + tmdbId.
  const films = useMemo(() => {
    const map = new Map();
    for (const f of filmDoc?.films || []) {
      if (!f || f.tmdbId == null || f.found === false || !f.festival) continue;
      map.set(`${f.festival}|${f.tmdbId}`, { ...f });
    }
    for (const m of movies?.festival || []) {
      if (!m || m.tmdbId == null || !m.festival) continue;
      const k = `${m.festival}|${m.tmdbId}`;
      const prev = map.get(k);
      map.set(k, prev
        ? { ...prev, ...m, director: m.director || prev.director || "" }
        : { ...m, director: m.director || "" });
    }
    return [...map.values()];
  }, [filmDoc, movies]);

  const counts = useMemo(() => {
    const out = {};
    for (const f of films) out[f.festival] = (out[f.festival] || 0) + 1;
    return out;
  }, [films]);

  useEffect(() => {
    if (festivals.length && !festivals.some((f) => f.id === festivalId)) {
      const firstWithFilms = festivals.find((f) => (counts[f.id] || 0) > 0);
      setFestivalId((firstWithFilms || festivals[0]).id);
    }
  }, [festivals, counts, festivalId]);

  // 没有收录到精选影片的电影节（未配置 notable sections，计数恒为 0）排到最后并置灰，
  // 避免用户先点到空页（Rex 2026-12-29）。
  const orderedFestivals = useMemo(() => {
    const withFilms = [];
    const empty = [];
    for (const f of festivals) ((counts[f.id] || 0) > 0 ? withFilms : empty).push(f);
    return [...withFilms, ...empty];
  }, [festivals, counts]);

  const loading = fLoading || ffLoading || mvLoading;
  const error = fError && ffError && mvError;
  if (loading && !festivalsData) return <LoadingSpinner locale={locale} />;
  if (error) return <DataError locale={locale} onRetry={() => { fRetry(); ffRetry(); mvRetry(); }} />;

  const activeFestival = festivals.find((f) => f.id === festivalId) || festivals[0] || null;
  const current = activeFestival ? films.filter((f) => f.festival === activeFestival.id) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SectionHeader
          label={zh ? "🎞 电影节精选" : "🎞 Festival Picks"}
          count={current.length}
          color="#ff00ff"
          className="mb-0"
        />
        <Link
          to="/festivals"
          className="ml-auto inline-block px-3 py-1.5 text-[10px] font-black pixel-font uppercase bg-white text-black border-2 border-black shadow-[2px_2px_0_0_#000] hover:bg-[#ffff00] transition-colors"
        >
          {zh ? "电影节 →" : "FESTIVALS →"}
        </Link>
      </div>

      {/* One button per festival recorded on the /festivals page — single
          horizontally scrollable row on mobile, wrapped grid on desktop */}
      <div className="nav-scroll-x flex flex-nowrap sm:flex-wrap items-center gap-1.5 sm:gap-2 overflow-x-auto sm:overflow-visible pr-4 sm:pr-0 pb-1 sm:pb-0">
        {orderedFestivals.map((f) => {
          const active = activeFestival && activeFestival.id === f.id;
          const n = counts[f.id] || 0;
          const none = n === 0;
          return (
            <button
              key={`${f.id}-${f.slug}`}
              onClick={() => setFestivalId(f.id)}
              className={`flex-shrink-0 whitespace-nowrap px-3 py-1.5 text-[10px] font-black pixel-font uppercase border-2 border-black transition-colors ${
                active ? "bg-black text-white" : none ? "bg-gray-100 text-gray-400 hover:bg-gray-100" : "bg-white text-black hover:bg-gray-100"
              }`}
              title={none ? (zh ? "该电影节片单暂未收录精选影片（未做 TMDB 匹配）" : "No picks collected for this festival yet") : undefined}
            >
              {zh ? f.zh : f.en}
              <span className="ml-1 opacity-60">({n})</span>
            </button>
          );
        })}
      </div>

      {activeFestival && (
        <p className="text-[11px] text-gray-500 font-bold">
          {zh
            ? `${activeFestival.zh}${activeFestival.year ? ` ${activeFestival.year}` : ""} · 精选影片 ${current.length} 部`
            : `${activeFestival.en}${activeFestival.year ? ` ${activeFestival.year}` : ""} · ${current.length} picks`}
        </p>
      )}

      {current.length === 0 ? (
        <div className="text-center py-10 bg-black/5 border-2 border-dashed border-gray-400">
          <p className="text-3xl mb-2">🎞</p>
          <p className="text-gray-500 text-xs font-bold mb-3">
            {zh
              ? "该电影节暂未收录已匹配的精选影片，可前往电影节页面查看完整片单。"
              : "No matched picks collected for this festival yet — see the festival page for the full lineup."}
          </p>
          <Link
            to="/festivals"
            className="inline-block px-4 py-2 text-[10px] font-black pixel-font uppercase bg-[#ffff00] border-2 border-black shadow-[2px_2px_0_0_#000] hover:translate-y-0.5 transition-all"
          >
            {zh ? "查看电影节页面 →" : "VIEW FESTIVALS →"}
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3 max-sm:gap-2">
          {current.map((m) => (
            <WallStyleCard
              key={`${activeFestival.id}-${m.tmdbId}`}
              item={m}
              locale={locale}
              subBadge={zh ? "电影" : "MOVIE"}
              subBadgeColor="#ffff00"
              metaLine={m.director || m.section || undefined}
              onClick={(item) => onViewDetail(item, "movie")}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default FestivalPicksView;
