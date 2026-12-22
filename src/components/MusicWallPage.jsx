import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { setCanonical } from "../services/seo";
import { WallStyleCard } from "./Cards";
import DetailOverlay from "./DetailOverlay";
import SubscribeSection from "./SubscribeSection";
import InstallAppButton from "./InstallAppButton";
import SiteFooter from "./SiteFooter";
import { MusicSpecialDetailOverlay, MusicWorkDetailView } from "./MusicWallDetailView";
import { useMusicWallData } from "../hooks/useMusicWallData";
import { WORK_TYPE_LABEL, WORK_TYPE_IDS, MUSIC_WALL_CATEGORIES } from "../../config/music-wall.config.js";
import { applyAdminState, buildMusicWallView, todayStr, assignWorkCategories, isSpecialWork, categoryLabel } from "../utils/musicWall";

const PAGE_SIZE = 24;
const CORE_CATEGORY_IDS = ["trending", "editor", "hidden", "world"];
const TABS = [
  { id: "trending", icon: "🔥", zh: "热门趋势", en: "Trending Now" },
  { id: "editor", icon: "⭐", zh: "编辑推荐", en: "Editor's Pick" },
  { id: "hidden", icon: "💎", zh: "隐藏宝石", en: "Hidden Gem" },
  { id: "world", icon: "🌍", zh: "环球音乐", en: "Around the World" },
  { id: "special", icon: "✦", zh: "特别企划", en: "Special Projects" },
  { id: "archive", icon: "▦", zh: "历史档案", en: "Archive" },
];
const TYPE_COLORS = {
  album: "#ffff00", ep: "#00ffff", single: "#ff00ff", soundtrack: "#ff8800",
  live: "#00ff88", collab: "#8888ff", concept: "#ff4488", other: "#cccccc",
};

function buildPages(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set([1, total, current - 1, current, current + 1]);
  return [...set].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
}

function MusicWallPage() {
  const { locale, toggleLocale } = useLocale();
  const zh = locale === "zh";
  const { base, sourcesDoc, adminState, loading, error, reload } = useMusicWallData();
  const [archiveType, setArchiveType] = useState("all");
  const [archiveCategory, setArchiveCategory] = useState("all");
  const [archiveQuery, setArchiveQuery] = useState("");
  const [tab, setTab] = useState("trending");
  const [page, setPage] = useState(1);
  const [selectedWork, setSelectedWork] = useState(null);
  const [selectedSpecial, setSelectedSpecial] = useState(null);

  useEffect(() => {
    document.title = zh ? "音乐墙 | Music Wall | Kim's Video" : "Music Wall | Kim's Video";
    setCanonical("https://bloodyrex.xyz/music-wall/");
  }, [zh]);

  useEffect(() => { setPage(1); }, [tab, archiveType, archiveCategory, archiveQuery]);

  const derived = useMemo(() => {
    if (!base) return null;
    const merged = applyAdminState(base, adminState);
    const today = todayStr();
    const view = buildMusicWallView({
      works: merged.works,
      specials: merged.specials,
      preferences: merged.preferences,
      today,
    });
    return { merged, view };
  }, [base, adminState]);

  const archiveFiltered = useMemo(() => {
    if (!derived) return [];
    const q = archiveQuery.trim().toLowerCase();
    return derived.view.archive.filter((w) => {
      if (archiveType !== "all" && (w.workType || "other") !== archiveType) return false;
      if (archiveCategory !== "all") {
        if (archiveCategory === "special") {
          if (!isSpecialWork(w)) return false;
        } else {
          const cats = Array.isArray(w.categories) && w.categories.length ? w.categories : assignWorkCategories(w);
          if (!cats.includes(archiveCategory)) return false;
        }
      }
      if (q) {
        const cats = Array.isArray(w.categories) && w.categories.length ? w.categories : assignWorkCategories(w);
        const hay = [
          w.title, w.artist,
          ...(w.autoTags || []), ...(w.tagsEn || []), ...(w.manualTags || []), ...(w.sourceTags || []),
          ...(w.sources || []).map((s) => `${s.sourceName || ""} ${s.sourceCategory || ""} ${s.articleTitle || ""}`),
          ...cats.flatMap((c) => [categoryLabel(c, "zh"), categoryLabel(c, "en")]),
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [derived, archiveType, archiveCategory, archiveQuery]);

  const pagedList = tab === "archive" ? archiveFiltered : null;
  const totalPages = pagedList ? Math.max(1, Math.ceil(pagedList.length / PAGE_SIZE)) : 1;
  const safePage = Math.min(page, totalPages);
  const pageItems = pagedList ? pagedList.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE) : null;

  const renderWorkCard = (w, prefix = "") => {
    const t = WORK_TYPE_LABEL[w.workType] || WORK_TYPE_LABEL.other;
    const date = w.releaseDate || w.firstSeen || "";
    const genres = [...(w.autoTags || []), ...(w.manualTags || [])];
    return (
      <WallStyleCard
        key={`${prefix}${w.id}`}
        item={{
          ...w,
          poster: w.cover || "",
          cover: w.cover || "",
          genre: genres.slice(0, 2),
          releaseDate: date,
          year: date.slice(0, 4),
          rating: 0,
        }}
        locale={locale}
        subBadge={zh ? t.zh : t.en}
        subBadgeColor={TYPE_COLORS[w.workType] || TYPE_COLORS.other}
        onClick={() => setSelectedWork(w)}
      />
    );
  };

  const renderSpecialCard = (a, i) => (
    <WallStyleCard
      key={`sp-${a.id || i}`}
      item={{
        title: a.title,
        artist: a.sourceName || a.source,
        cover: a.image || "",
        poster: a.image || "",
        genre: a.autoTags || [],
        releaseDate: (a.publishedAt || "").slice(0, 10),
        year: (a.publishedAt || "").slice(0, 4),
      }}
      locale={locale}
      subBadge={zh ? "专题" : "FEATURE"}
      subBadgeColor="#ff00ff"
      onClick={() => setSelectedSpecial(a)}
    />
  );

  const grid = (nodes) => (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3 max-sm:gap-2">{nodes}</div>
  );

  const pagination = () => totalPages > 1 && (
    <div className="max-w-4xl mx-auto px-4 pt-8 pb-4 flex items-center justify-center gap-1.5 flex-wrap">
      <button onClick={() => setPage(Math.max(1, safePage - 1))} disabled={safePage <= 1}
        className="px-3 py-1.5 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] bg-white text-black hover:bg-gray-100 disabled:opacity-30">
        {zh ? "← 上一页" : "← PREV"}
      </button>
      {buildPages(safePage, totalPages).map((p, i, arr) => (
        <React.Fragment key={p}>
          {i > 0 && p - arr[i - 1] > 1 && <span className="text-gray-500 text-xs font-black px-0.5">…</span>}
          <button onClick={() => setPage(p)}
            className={`w-8 h-8 text-xs font-black pixel-font border-2 border-black shadow-[2px_2px_0_0_#000] ${p === safePage ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
            {p}
          </button>
        </React.Fragment>
      ))}
      <button onClick={() => setPage(Math.min(totalPages, safePage + 1))} disabled={safePage >= totalPages}
        className="px-3 py-1.5 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] bg-white text-black hover:bg-gray-100 disabled:opacity-30">
        {zh ? "下一页 →" : "NEXT →"}
      </button>
    </div>
  );

  return (
    <div className={`min-h-screen graffiti-bg text-black pb-32 locale-${locale}`}>
      <header className="relative z-10 flex flex-col items-center py-4 mb-10 bg-black border-b-8 border-[#ff00ff] shadow-[0_8px_0_0_rgba(0,255,255,1)]">
        <Link to="/" className="flex items-center justify-center hover:opacity-80 transition-opacity">
          <div className="bg-[#ffff00] p-2 border-4 border-black mr-4 transform -rotate-6">
            <span className="text-black transform rotate-90"><Icons.Play /></span>
          </div>
          <h1 className="text-base sm:text-2xl font-black text-white pixel-font uppercase tracking-widest drop-shadow-[4px_4px_0_#ff00ff] max-sm:whitespace-normal sm:whitespace-nowrap break-words leading-tight">
            KIM'S <span className="text-[#00ffff]">VIDEO</span>
          </h1>
        </Link>
      </header>

      <section className="max-w-4xl mx-auto px-2 max-sm:px-3 sm:px-4 pt-2 pb-4 text-center">
        <h2 className="text-xl sm:text-2xl font-black text-white drop-shadow-[3px_3px_0_#ff00ff] pixel-font" style={{ wordSpacing: "-0.28em" }}>
          {zh ? "🎵 音乐墙" : "🎵 MUSIC WALL"}
        </h2>
        <p className="text-gray-200 text-sm sm:text-base font-bold italic mt-2">Discover music worth your attention.</p>
        <p className="text-gray-400 text-[11px] sm:text-xs max-w-xl mx-auto leading-relaxed mt-1">
          {zh ? "每天从 Bandcamp Daily、Pitchfork、The Quietus 与 Stereogum 发现值得关注的新作与专题。" : "Daily discoveries from Bandcamp Daily, Pitchfork, The Quietus and Stereogum."}
        </p>
        <div className="inline-flex flex-wrap justify-center mt-4 border-2 border-black shadow-[3px_3px_0_0_#000] bg-white">
          {TABS.map((t, i) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase transition-colors ${i > 0 ? "border-l-2 border-black" : ""} ${tab === t.id ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
              {t.icon} {zh ? t.zh : t.en}
            </button>
          ))}
        </div>
      </section>

      {/* Pinned Daily Picks — fixed 6 works per day, same position on every tab (mirrors WallPage) */}
      {derived && derived.view.dailyPicks.length > 0 && (
        <section className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-5">
          <div className="flex items-center gap-2 mb-2">
            <h3 className="inline-block px-4 py-1.5 text-xs sm:text-sm font-black pixel-font uppercase tracking-widest bg-black text-[#ffff00] border-2 border-[#ffff00] shadow-[4px_4px_0_0_#ff00ff]">
              ★ {zh ? "今日音乐精选" : "Today's Music Picks"}
            </h3>
            <span className="ml-auto text-[10px] sm:text-xs text-gray-300 font-bold pixel-font">
              {zh ? `共 ${derived.view.dailyPicks.length} 部` : `${derived.view.dailyPicks.length} PICKS`}
            </span>
          </div>
          {grid(derived.view.dailyPicks.map((w) => renderWorkCard(w, "pick-")))}
        </section>
      )}

      {error ? (
        <div className="max-w-4xl mx-auto px-4 py-16 text-center">
          <p className="text-4xl mb-3">🎵</p>
          <p className="text-gray-300 text-sm font-bold mb-3">{zh ? "音乐墙数据加载失败，请稍后重试。" : "Failed to load Music Wall data. Please retry."}</p>
          <button onClick={reload} className="inline-block px-6 py-2 text-xs font-black bg-[#ffff00] border-4 border-black pixel-font uppercase shadow-[4px_4px_0_0_#000] hover:translate-y-1 transition-all">
            {zh ? "重试" : "RETRY"}
          </button>
        </div>
      ) : loading || !derived ? (
        <div className="max-w-4xl mx-auto px-4 py-16 text-center">
          <p className="text-gray-400 text-xs font-bold pixel-font">{zh ? "正在加载音乐墙..." : "Loading Music Wall..."}</p>
        </div>
      ) : (
        <>
          {CORE_CATEGORY_IDS.includes(tab) && (() => {
            const t = TABS.find((x) => x.id === tab);
            const list = derived.view.categoryLists[tab] || [];
            return (
              <section className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-6">
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <h3 className="inline-block px-4 py-1.5 text-xs sm:text-sm font-black pixel-font uppercase tracking-widest bg-black text-[#ffff00] border-2 border-[#ffff00] shadow-[4px_4px_0_0_#ff00ff]">
                    {t.icon} {zh ? t.zh : t.en}
                  </h3>
                  <span className="ml-auto text-[10px] sm:text-xs text-gray-300 font-bold pixel-font">
                    {zh ? `共 ${list.length} 部` : `${list.length} WORKS`}
                  </span>
                </div>
                {list.length ? grid(list.map((w) => renderWorkCard(w, `${tab}-`))) : (
                  <p className="text-gray-400 text-xs text-center py-8">{zh ? "本栏目暂无作品" : "No works in this category yet"}</p>
                )}
              </section>
            );
          })()}

          {tab === "special" && (
            <section className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-6">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <h3 className="inline-block px-4 py-1.5 text-xs sm:text-sm font-black pixel-font uppercase tracking-widest bg-black text-[#ff00ff] border-2 border-[#ff00ff] shadow-[4px_4px_0_0_#ff00ff]">
                  ✦ {zh ? "特别企划" : "Special Projects"}
                </h3>
                <span className="ml-auto text-[10px] sm:text-xs text-gray-300 font-bold pixel-font">
                  {zh ? `共 ${derived.view.specialProjects.length} 项` : `${derived.view.specialProjects.length} ITEMS`}
                </span>
              </div>
              {derived.view.specialProjects.length ? grid(derived.view.specialProjects.map((item, i) =>
                item.kind === "work" ? renderWorkCard(item.data, "spw-") : renderSpecialCard(item.data, i)
              )) : (
                <p className="text-gray-400 text-xs text-center py-8">{zh ? "暂无专题" : "No special projects yet"}</p>
              )}
            </section>
          )}

          {tab === "archive" && (
            <section className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="inline-block px-4 py-1.5 text-xs sm:text-sm font-black pixel-font uppercase tracking-widest bg-black text-[#ffff00] border-2 border-[#ffff00] shadow-[4px_4px_0_0_#ff00ff]">
                  ▤ {zh ? "历史档案" : "Archive"}
                </h3>
                <span className="ml-auto text-[10px] sm:text-xs text-gray-300 font-bold pixel-font">{zh ? `共 ${archiveFiltered.length} 部` : `${archiveFiltered.length} WORKS`}</span>
              </div>

              {/* Archive filters — same interaction/visual language as the movie wall search + chips */}
              <div className="border-2 border-black bg-black/60 p-2.5 mb-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <input
                      type="text"
                      value={archiveQuery}
                      onChange={(e) => setArchiveQuery(e.target.value)}
                      onCompositionEnd={(e) => setArchiveQuery(e.target.value)}
                      placeholder={zh ? "搜作品 / 艺人 / 标签…" : "Search title / artist / tag…"}
                      className="w-48 sm:w-64 px-2.5 py-1 text-xs font-bold bg-white text-black border-2 border-black shadow-[2px_2px_0_0_#000] focus:border-[#ffff00] outline-none pixel-font placeholder:text-gray-400"
                    />
                    {archiveQuery && (
                      <button onClick={() => setArchiveQuery("")} aria-label={zh ? "清除搜索" : "Clear search"}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] font-black text-gray-500 hover:text-black leading-none">×</button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[9px] pixel-font text-gray-400 uppercase mr-1">{zh ? "类型" : "TYPE"}</span>
                  <button onClick={() => setArchiveType("all")}
                    className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] transition-colors ${archiveType === "all" ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
                    {zh ? "全部类型" : "ALL TYPES"}
                  </button>
                  {WORK_TYPE_IDS.map((id) => (
                    <button key={id} onClick={() => setArchiveType(id)}
                      className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] transition-colors ${archiveType === id ? "bg-[#00ffff] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
                      {zh ? (WORK_TYPE_LABEL[id]?.zh || id) : (WORK_TYPE_LABEL[id]?.en || id)}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[9px] pixel-font text-gray-400 uppercase mr-1">{zh ? "栏目" : "CATEGORY"}</span>
                  <button onClick={() => setArchiveCategory("all")}
                    className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] transition-colors ${archiveCategory === "all" ? "bg-[#ff00ff] text-white" : "bg-white text-black hover:bg-gray-100"}`}>
                    {zh ? "全部栏目" : "ALL CATEGORIES"}
                  </button>
                  {MUSIC_WALL_CATEGORIES.map((c) => (
                    <button key={c.id} onClick={() => setArchiveCategory(c.id)}
                      className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] transition-colors ${archiveCategory === c.id ? "bg-[#00ffff] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
                      {zh ? c.zh : c.en}
                    </button>
                  ))}
                  <button onClick={() => setArchiveCategory("special")}
                    className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] transition-colors ${archiveCategory === "special" ? "bg-[#ff00ff] text-white" : "bg-white text-black hover:bg-gray-100"}`}>
                    {zh ? "特别企划" : "Special Projects"}
                  </button>
                </div>
              </div>

              {pageItems.length ? grid(pageItems.map((w) => renderWorkCard(w, "arc-"))) : (
                <p className="text-gray-400 text-xs text-center py-8">{zh ? "暂无匹配作品" : "No matching works"}</p>
              )}
              {pagination()}
            </section>
          )}

          <div className="max-w-4xl mx-auto px-4 max-sm:px-3 pt-2 pb-4 text-[10px] text-gray-500 font-bold text-center">
            {zh ? "数据更新：" : "Data updated: "}{base.updated || "—"} · {zh ? "每日自动采集；人工修改保存在管理后台，不会被自动更新覆盖。" : "Auto-collected daily; manual admin changes live separately and are never overwritten."}
          </div>
        </>
      )}

      <SubscribeSection locale={locale} />

      <div className="fixed bottom-[116px] sm:bottom-[120px] right-3 sm:right-4 z-40 flex flex-col gap-2">
        <InstallAppButton locale={locale} />
        <button onClick={toggleLocale}
          className="w-7 h-7 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors font-black text-[10px] sm:text-xs shadow-[2px_2px_0_0_#000]">
          {zh ? "En" : "中"}
        </button>
      </div>

      <SiteFooter locale={locale} />

      {selectedWork && (
        <DetailOverlay onClose={() => setSelectedWork(null)}>
          <MusicWorkDetailView work={selectedWork} preferences={derived?.merged?.preferences} locale={locale} onClose={() => setSelectedWork(null)} />
        </DetailOverlay>
      )}
      {selectedSpecial && (
        <MusicSpecialDetailOverlay article={selectedSpecial} locale={locale} onClose={() => setSelectedSpecial(null)} />
      )}
    </div>
  );
}

export default MusicWallPage;
