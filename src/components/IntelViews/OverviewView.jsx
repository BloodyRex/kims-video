import React, { useState } from "react";
import { useJsonData } from "../../hooks/useJsonData";
import { SectionHeader } from "../Cards";
import { FavGroup, FavGrid, FavStyleCard } from "../FavGroup";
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

function OverviewView({ locale, onViewDetail }) {
  const { data, loading, error, retry } = useJsonData("/api/overview.json");
  const { data: digestData } = useJsonData("/api/digest.json");
  // Collapsible groups (same design as MyDataPanel "我收藏的卡片" / FavGroup): expanded by default.
  const [openGroups, setOpenGroups] = useState({ picks: true, coming: true });

  if (loading) return <LoadingSpinner locale={locale} />;
  if (error) return <DataError locale={locale} onRetry={retry} />;
  const zhLocale = locale === "zh";

  const editorMovies = data?.editorsPicks || [];
  const hotTv = data?.weeklyHotTv || [];
  const comingMovies = data?.comingSoon || [];
  const comingTv = data?.comingSoonTv || [];

  const countdownLabel = (days) => {
    if (typeof days !== "number") return undefined;
    if (days === 0) return zhLocale ? "今天" : "TODAY";
    if (days === 1) return zhLocale ? "明天" : "1D";
    return zhLocale ? `${Math.min(days, 99)} 天后` : `${Math.min(days, 99)}D`;
  };
  const toggle = (key) => setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  const countText = (n) => (zhLocale ? `共 ${n} 部` : `${n} TITLES`);
  const yearOf = (x) => x.year || (x.releaseDate || "").slice(0, 4) || "";
  const titleOf = (x) => (zhLocale ? x.title : (x.titleEn || x.title));

  return (
    <div className="space-y-6">
      {(digestData?.headline || digestData?.topTrends?.length > 0) && (
        <section>
          <SectionHeader label={locale === "zh" ? "☎ 每日摘要" : "☎ Daily Digest"} color="#ff00ff" />
          <div className="bg-black border-4 border-[#ffff00] p-5 shadow-[6px_6px_0_0_rgba(0,255,255,0.3)]">
            {digestData.headline ? (
              <>
                <h3 className="text-base font-black text-[#ffff00] mb-2">{locale === "en" ? (digestData.headlineEn || digestData.headline) : digestData.headline}</h3>
                <p className="text-sm text-gray-200 leading-relaxed">{locale === "en" ? (digestData.summaryEn || digestData.summary) : digestData.summary}</p>
              </>
            ) : (
              <p className="text-sm text-gray-400 leading-relaxed mb-2">
                {locale === "zh" ? "AI 总结生成中，先看看今日热点：" : "AI summary is being generated — top trends today:"}
              </p>
            )}
            {digestData.topTrends?.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {digestData.topTrends.map((tr, i) => (
                  <span key={i} className="text-[10px] px-2 py-0.5 bg-[#ff00ff] text-black font-black">#{locale === "en" ? (tr.titleEn || tr.title) : tr.title}</span>
                ))}
              </div>
            )}
            <p className="text-[10px] text-gray-500 mt-2 pixel-font">
              {locale === "zh" ? "数据更新于 " : "Data updated "}{digestData.date || data?.updated || ""}
            </p>
          </div>
        </section>
      )}

      {/* 今日精选 — collapsible FavoriteCard-style group (default expanded) */}
      {(editorMovies.length > 0 || hotTv.length > 0) && (
        <section>
          <FavGroup
            title={zhLocale ? "★ 今日精选" : "★ Today's Picks"}
            countText={countText(editorMovies.length + hotTv.length)}
            open={openGroups.picks}
            onToggle={() => toggle("picks")}
          >
            <FavGrid>
              {editorMovies.map((p, i) => (
                <FavStyleCard
                  key={`m-${p.tmdbId}-${i}`}
                  title={titleOf(p)}
                  subtitle={yearOf(p)}
                  cover={p.poster || ""}
                  badge={zhLocale ? "电影" : "MOVIE"}
                  badgeColor="#ff00ff"
                  favoriteItem={p}
                  favoriteType="movie"
                  onClick={() => onViewDetail(p, "movie")}
                />
              ))}
              {hotTv.map((s, i) => (
                <FavStyleCard
                  key={`tv-${s.tmdbId}-${i}`}
                  title={titleOf(s)}
                  subtitle={yearOf(s)}
                  cover={s.poster || ""}
                  badge={zhLocale ? "剧集" : "TV"}
                  badgeColor="#00ffff"
                  favoriteItem={s}
                  favoriteType="tv"
                  onClick={() => onViewDetail(s, "tv")}
                />
              ))}
            </FavGrid>
          </FavGroup>
        </section>
      )}

      {/* 即将上映 — same collapsible FavoriteCard-style group */}
      {(comingMovies.length > 0 || comingTv.length > 0) && (
        <section>
          <FavGroup
            title={zhLocale ? "▶ 即将上映" : "▶ Coming Soon"}
            countText={countText(comingMovies.length + comingTv.length)}
            open={openGroups.coming}
            onToggle={() => toggle("coming")}
          >
            <FavGrid>
              {comingMovies.map((m, i) => (
                <FavStyleCard
                  key={`cm-${m.tmdbId}-${i}`}
                  title={titleOf(m)}
                  subtitle={yearOf(m)}
                  cover={m.poster || ""}
                  badge={zhLocale ? "电影" : "MOVIE"}
                  badgeColor="#ff00ff"
                  corner={countdownLabel(m.daysUntil)}
                  cornerColor="#ff00ff"
                  favoriteItem={m}
                  favoriteType="movie"
                  onClick={() => onViewDetail(m, "movie")}
                />
              ))}
              {comingTv.map((s, i) => (
                <FavStyleCard
                  key={`ct-${s.tmdbId}-${i}`}
                  title={titleOf(s)}
                  subtitle={yearOf(s)}
                  cover={s.poster || ""}
                  badge={zhLocale ? "剧集" : "TV"}
                  badgeColor="#00ffff"
                  corner={countdownLabel(s.daysUntil)}
                  cornerColor="#00ffff"
                  favoriteItem={s}
                  favoriteType="tv"
                  onClick={() => onViewDetail(s, "tv")}
                />
              ))}
            </FavGrid>
          </FavGroup>
        </section>
      )}
    </div>
  );
}

export default OverviewView;
