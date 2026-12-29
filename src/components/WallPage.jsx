import React, { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { GENRE_ZH, RatingBadge, FavoriteButton, makeEntry } from "./Cards";
import { setCanonical } from "../services/seo";
import { usePeopleSearch } from "../hooks/usePeopleSearch";
import { useCommunityWallData } from "../hooks/useCommunityWallData";
import { DailyPickCard } from "./DiscoverComponents/DailyPickCard";
import { UserResultCard } from "./DiscoverComponents/UserResultCard";
import { PosterModal } from "./DiscoverComponents/PosterModal";
import WallDetailView from "./WallDetailView";
import DetailOverlay from "./DetailOverlay";
import SiteFooter from "./SiteFooter";
import SubscribeSection from "./SubscribeSection";

const LANG_BUTTON_STYLE = {
  fontFamily: "'Press Start 2P', 'Courier New', Courier, monospace",
};

// Common genre tags — everything else falls into the "其他 / OTHER" bucket
const COMMON_GENRES = [
  "Action", "Sci-Fi", "Comedy", "Romance",
  "Horror", "Drama", "Animation", "Thriller", "Documentary",
];

// Normalize genre to zh for filtering — wall.json mixes en (pipeline) and zh (community) genre values
const normGenre = (g) => GENRE_ZH[g] || g;
const COMMON_ZH = COMMON_GENRES.map(normGenre);

// TV wall genre chips — current TV data only carries these eight valid genres;
// null/empty values fall into "其他". Kept separate from the movie list because
// Mystery/Crime/Family/Western are the TV wall's main genres.
const TV_COMMON_GENRES = [
  "Drama", "Mystery", "Crime", "Comedy",
  "Animation", "Family", "Documentary", "Western",
];
const TV_COMMON_ZH = TV_COMMON_GENRES.map(normGenre);
const cleanTvGenres = (genres) =>
  (Array.isArray(genres) ? genres : []).filter((g) => g && g !== "null");

const PAGE_SIZE = 24;

const genreLabel = (g, locale) => (locale === "zh" ? GENRE_ZH[g] || g : g);

// Beijing date (YYYY-MM-DD) + midnight timestamp for day-diff math
function todayInfo() {
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  return { todayStr, todayTs: Date.parse(todayStr + "T00:00:00Z") };
}

function thirtyDaysAgoStr() {
  return new Date(Date.now() - 30 * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

function buildPages(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set([1, total, current - 1, current, current + 1]);
  return [...set].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
}

// ── Wall Card ──
function WallCard({ movie, locale, todayStr, todayTs, onOpen, festivalBadge }) {
  const released = !movie.releaseDate || movie.releaseDate <= todayStr;
  const days = movie.releaseDate
    ? Math.ceil((Date.parse(movie.releaseDate + "T00:00:00Z") - todayTs) / 86400000)
    : 0;
  const zh = locale === "zh";

  return (
    <div onClick={() => onOpen && onOpen(movie)}
      className="bg-white border-2 border-black shadow-[4px_4px_0_0_rgba(0,0,0,1)] hover:-translate-y-1 hover:shadow-[6px_6px_0_0_#ff00ff] transition-all group cursor-pointer">
      <div className="relative overflow-hidden border-b-2 border-black">
        {movie.poster ? (
          <img
            src={movie.poster}
            alt={movie.title}
            className="w-full aspect-[2/3] object-cover group-hover:scale-105 transition-transform duration-300"
            loading="lazy"
          />
        ) : (
          <div className="w-full aspect-[2/3] bg-gray-800 flex items-center justify-center text-gray-500">
            <Icons.Film className="w-8 h-8" />
          </div>
        )}
        {/* Status badge — Rex 2026-08-25: smaller (8px) so it doesn't crowd the poster */}
        <span
          className={`absolute top-1.5 left-1.5 px-1 py-0.5 text-[8px] font-black border border-black leading-none ${
            released ? "bg-black text-[#00ff00]" : "bg-[#ffff00] text-black"
          }`}
        >
          {released
            ? (zh ? "已上线" : "OUT")
            : (zh ? `${days}天后上映` : `IN ${days}D`)}
        </span>
        {/* Rating badge */}
        <RatingBadge score={movie.rating} />
        {/* 电影节归属角标——只在「精选单元」筛选下出现（Rex 2026-12-29） */}
        {festivalBadge && (
          <span
            className="absolute top-1.5 right-1.5 px-1 py-0.5 text-[8px] font-black border border-black leading-none bg-[#ff00ff] text-white max-w-[70%] truncate"
            title={festivalBadge}
          >
            {festivalBadge}
          </span>
        )}
        {/* Favorite — bottom-LEFT so it never covers the rating badge */}
        <div className="absolute bottom-1.5 left-1.5 z-20">
          <FavoriteButton entry={makeEntry(movie, "movie")} size="w-4 h-4" />
        </div>
      </div>
      <div className="p-2 max-sm:p-1.5">
        <h3 className="text-xs font-black truncate leading-tight" title={movie.title}>
          {movie.title}
        </h3>
        {movie.titleEn && (
          <p className="text-[9px] text-gray-500 font-bold truncate">{movie.titleEn}</p>
        )}
        <div className="flex items-center justify-between mt-1 gap-1">
          <span className="text-[9px] text-gray-600 font-bold truncate">
            {movie.releaseDate || movie.year || ""}
          </span>
          {movie.genre.length > 0 && (
            <span className="text-[8px] px-1 bg-black text-white font-bold flex-shrink-0">
              {genreLabel(movie.genre[0], locale)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ── TV Wall Card (per-season) ──
function TvWallCard({ show, locale, todayStr, todayTs, onOpen }) {
  const zh = locale === "zh";
  // Upcoming (未上映) comes from intelligence tv.json — shown with a live
  // countdown BEFORE release, then flashing back to normal S/E once aired.
  // (2026-09-02 Rex: countdown same as the movie wall card.)
  const days = show.releaseDate
    ? Math.ceil((Date.parse(show.releaseDate + "T00:00:00Z") - todayTs) / 86400000)
    : 0;
  const isPreAiring = days > 0; // still to premiere → countdown
  const active = !!(show.latestAirDate && show.latestAirDate >= thirtyDaysAgoStr());
  // Pre-aired shows get the UPCOMING treatment; aired shows collapse to the
  // normal 追更中/AIRING vs 待回归/HIATUS states (S/E restored).
  const statusDot = isPreAiring
    ? { cls: "bg-[#ff00ff]", label: zh ? "即将上映" : "UPCOMING" }
    : active
      ? { cls: "bg-[#00ff00]", label: zh ? "追更中" : "AIRING" }
      : { cls: "bg-[#ffff00]", label: zh ? "待回归" : "HIATUS" };
  return (
    <div onClick={() => onOpen && onOpen(show)}
      className="bg-white border-2 border-black shadow-[4px_4px_0_0_rgba(0,0,0,1)] hover:-translate-y-1 hover:shadow-[6px_6px_0_0_#00ffff] transition-all group cursor-pointer">
      <div className="relative overflow-hidden border-b-2 border-black bg-black">
        {show.poster ? (
          <img src={show.poster} alt={show.title}
            className="w-full aspect-[2/3] object-cover group-hover:scale-105 transition-transform duration-300"
            loading="lazy" />
        ) : (
          <div className="w-full aspect-[2/3] flex items-center justify-center text-gray-500">
            <Icons.Tv className="w-8 h-8" />
          </div>
        )}
        {/* Top-left corner: pre-airing shows the countdown INSTEAD of a season
            badge (no misleading S1); once aired it's the S{season}E{episode} badge. */}
        {isPreAiring ? (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[8px] font-black border-2 border-black leading-none bg-[#ff00ff] text-white">
            {zh ? `${days}天后上映` : `IN ${days}D`}
          </span>
        ) : (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9px] font-black border-2 border-black leading-none bg-[#00ffff] text-black">
            S{show.season}{show.episode ? `E${show.episode}` : ""}
          </span>
        )}
        {/* Activity dot + label — top-right */}
        <span className="absolute top-1.5 right-1.5 flex items-center gap-1 px-1 py-0.5 text-[8px] font-black bg-black/80 border border-gray-700 leading-none">
          <span className={`w-1.5 h-1.5 rounded-full ${statusDot.cls}`} />
          <span className="text-white">{statusDot.label}</span>
        </span>
        {/* Rating badge */}
        <RatingBadge score={show.rating} />
        {/* Favorite — bottom-LEFT so it never covers the rating badge */}
        <div className="absolute bottom-1.5 left-1.5 z-20">
          <FavoriteButton entry={makeEntry(show, "tv")} size="w-4 h-4" />
        </div>
      </div>
      <div className="p-2 max-sm:p-1.5">
        <h3 className="text-xs font-black truncate leading-tight" title={show.title}>{show.title}</h3>
        {/* Season already shown in the top-left S badge (per-season wall signature);
            below shows the English title, matching the movie wall card — no dup */}
        {show.titleEn && (
          <p className="text-[9px] text-gray-500 font-bold truncate">{show.titleEn}</p>
        )}
        <div className="flex items-center justify-between mt-1 gap-1">
          <span className="text-[9px] text-gray-600 font-bold truncate">
            {isPreAiring ? show.releaseDate : (show.latestAirDate || "")}
          </span>
          {show.genre.length > 0 && (
            <span className="text-[8px] px-1 bg-black text-white font-bold flex-shrink-0">
              {genreLabel(show.genre[0], locale)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main WallPage ──
const WallPage = () => {
  const { t, locale } = useLocale();
  // Triple mode (2026-12-22): /wall = 🎬 movie wall (default), /wall?type=tv = 📺 TV wall,
  // /wall?type=community = 👥 community wall (merged from the retired Discover page).
  // URL is the source of truth so refresh/back/forward/shared links keep the tab.
  const [searchParams, setSearchParams] = useSearchParams();
  const typeParam = searchParams.get("type");
  const wallType = typeParam === "tv" ? "tv" : typeParam === "community" ? "community" : "movie";
  const [tvData, setTvData] = useState(null);
  const [tvUpcoming, setTvUpcoming] = useState([]); // 即将上映 TV from intelligence tv.json
  const [data, setData] = useState(null);
  // Intelligence overview picks — 电影墙 pinned row uses editorsPicks (今日电影精选),
  // 剧集墙 uses weeklyHotTv (今日剧集精选); both stay in sync with the overview tab.
  const [overviewPicks, setOverviewPicks] = useState({ movies: [], tv: [] });
  const [loadError, setLoadError] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all"); // all | released | upcoming
  // Hidden source filter (no UI yet — see filtered() comment). Kept for future "用户推荐" section.
  const [sourceFilter, setSourceFilter] = useState("all"); // all | rec | pipeline
  // 精选单元（电影节）二级筛选 + 电影节归属映射（2026-12-29：改为按 festival-films 的
  // tmdbId 集匹配，补齐先前因 source 被记成 rec 而漏掉的 89 部；同批数据带电影节归属，
  // 可再按电影节分组并在卡片上标出电影节名）。
  const [festivalFilter, setFestivalFilter] = useState("all"); // all | festivalId
  const [festivalInfo, setFestivalInfo] = useState(null); // { byTmdb: {tmdbId: festivalId}, names: {id:{zh,en}} }
  const [genreFilter, setGenreFilter] = useState("all"); // all | <genre> | other
  const [searchQuery, setSearchQuery] = useState(""); // title / director / cast search
  const people = usePeopleSearch(searchQuery);
  const { dailyPicks, userResults, loadingResults, userPosterMap, handleLike } = useCommunityWallData();
  const [modalThumbnail, setModalThumbnail] = useState(null);
  const [page, setPage] = useState(1);
  const [detailItem, setDetailItem] = useState(null); // open WallDetailView when set

  const switchWall = (next) => {
    // Clear synchronously with the URL change so the new wall never paints with
    // the previous wall's search/filter state for a frame.
    setStatusFilter("all");
    setGenreFilter("all");
    setSourceFilter("all");
    setFestivalFilter("all");
    setSearchQuery("");
    setPage(1);
    setDetailItem(null);
    setModalThumbnail(null);
    setSearchParams(next === "tv" ? { type: "tv" } : next === "community" ? { type: "community" } : {}, { replace: true });
  };

  // Reset per-wall UI state whenever the wall changes (switch button, browser
  // back/forward, or a shared ?type=... link). Keeps per-tab filters/search from
  // leaking into another wall and clears any open detail overlay.
  useEffect(() => {
    setStatusFilter("all");
    setGenreFilter("all");
    setSourceFilter("all");
    setFestivalFilter("all");
    setSearchQuery("");
    setPage(1);
    setDetailItem(null);
    setModalThumbnail(null);
  }, [wallType]);

  const { todayStr, todayTs } = useMemo(todayInfo, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/wall.json")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => { cancelled = true; };
  }, []);

  // 精选单元：按需拉 festival-films.json（266 部）与 festivals.json（电影节名称），
  // 懒加载——只有用户点开「精选单元」才请求。
  useEffect(() => {
    if (sourceFilter !== "festival" || festivalInfo) return;
    let cancelled = false;
    Promise.all([
      fetch("/api/festival-films.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/festivals.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([ff, fs]) => {
      if (cancelled) return;
      const byTmdb = {};
      for (const f of ff?.films || []) {
        if (f && f.tmdbId != null && f.festival) byTmdb[String(f.tmdbId)] = f.festival;
      }
      const names = {};
      for (const f of fs?.festivals || []) {
        const id = f.festivalId || String(f.slug || "").replace(/-\d{4}$/, "");
        names[id] = { zh: f.name?.zh || f.zh || id, en: f.name?.en || f.en || id };
      }
      setFestivalInfo({ byTmdb, names });
    });
    return () => { cancelled = true; };
  }, [sourceFilter, festivalInfo]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/overview.json")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => {
        if (cancelled) return;
        setOverviewPicks({
          movies: Array.isArray(d?.editorsPicks) ? d.editorsPicks : [],
          tv: Array.isArray(d?.weeklyHotTv) ? d.weeklyHotTv : [],
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // TV wall dataset — lazy: only fetched when the user switches to 📺 mode
  useEffect(() => {
    if (wallType !== "tv" || tvData) return;
    let cancelled = false;
    fetch("/api/tvwall.json")
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => { if (!cancelled) setTvData(d); })
      .catch(() => { if (!cancelled) setLoadError(true); });
    // 即将上映 TV (same source as the intelligence 即将播出 tab) — for the
    // upcoming filter tier (2026-09-02 Rex).
    fetch("/api/tv.json")
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => { if (!cancelled) setTvUpcoming(d.upcoming || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [wallType]);

  // Community wall dataset — arrives via useCommunityWallData; nothing extra to fetch here.
  useEffect(() => {
    if (wallType === "community") {
      document.title = locale === "zh" ? "社区墙 | Community Wall | Kim's Video" : "Community Wall | Kim's Video";
      setCanonical("https://bloodyrex.xyz/wall/?type=community");
      return;
    }
    document.title = locale === "zh"
      ? (wallType === "tv" ? "剧集墙 | TV Wall | Kim's Video" : "影视墙 | Movie Wall | Kim's Video")
      : (wallType === "tv" ? "TV Wall | Kim's Video" : "Movie Wall | Kim's Video");
    setCanonical(wallType === "tv" ? "https://bloodyrex.xyz/wall/?type=tv" : "https://bloodyrex.xyz/wall/");
  }, [locale, wallType]);

  // TV wall items: latestAirDate is the axis. Status = 追更中(30d activity) /
  // 待回归(older). A show with a future latestAirDate is NOT active yet.
  const isFuture = (s) => {
    const d = s.releaseDate || s.seriesFirstAirDate || "";
    return !!d && d > todayStr;
  };
  const isActive = (s) =>
    !!s.latestAirDate && s.latestAirDate <= todayStr && s.latestAirDate >= thirtyDaysAgoStr();

  // 2026-12-08: merge tv.json.upcoming + tvwall.json.shows into one card per
  // tmdbId:season. The same series can appear in both sources (e.g. the 2026
  // Harry Potter series), which previously produced duplicate React keys,
  // duplicate cards, and an orphaned TV card left inside the movie grid after
  // switching walls. Upcoming wins (Rex: "以即将上映状态为优先").
  const tvAll = useMemo(() => {
    const keyOf = (s) => `${s.tmdbId ?? s.id ?? s.title}:S${s.season ?? "?"}`;
    const seen = new Set();
    const out = [];
    for (const s of (tvUpcoming || [])) {
      const k = keyOf(s);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({
        ...s,
        genre: cleanTvGenres(s.genre),
        releaseDate: s.releaseDate || s.latestAirDate || s.seriesFirstAirDate || "",
      });
    }
    for (const s of (tvData ? tvData.shows || [] : [])) {
      const k = keyOf(s);
      if (seen.has(k)) continue;
      seen.add(k);
      const firstSignal = s.seriesFirstAirDate || s.releaseDate || "";
      const entry = { ...s, genre: cleanTvGenres(s.genre) };
      out.push(firstSignal && firstSignal > todayStr ? { ...entry, releaseDate: firstSignal } : entry);
    }
    return out;
  }, [tvData, tvUpcoming, todayStr]);

  const tvFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, "");
    const matches = (s) =>
      !q ||
      (s.title || "").toLowerCase().includes(q) ||
      (s.titleEn || "").toLowerCase().includes(q) ||
      people.hasMatch(s.tmdbId, "tv", [s.title, s.titleEn]);
    const genreOk = (s) => {
      if (genreFilter === "all") return true;
      const gs = (s.genre || []).map(normGenre);
      if (genreFilter === "other") return !gs.some((g) => TV_COMMON_ZH.includes(g));
      return gs.includes(normGenre(genreFilter));
    };
    if (statusFilter === "upcoming") return tvAll.filter((s) => matches(s) && genreOk(s) && isFuture(s));
    // ALL: upcoming first (same as movie wall — unreleased on top), then aired.
    if (statusFilter === "all") return tvAll.filter((s) => matches(s) && genreOk(s));
    // released / hiatus: only aired shows (future-dated rows are upcoming).
    return tvAll.filter((s) => {
      if (!matches(s) || !genreOk(s) || isFuture(s)) return false;
      if (statusFilter === "released" && !isActive(s)) return false; // only 追更中
      if (statusFilter === "hiatus" && isActive(s)) return false;    // only 待回归
      return true;
    });
  }, [tvAll, statusFilter, searchQuery, genreFilter, todayStr, people.hasMatch]);

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.movies.filter((m) => {
      if (statusFilter === "released" && m.releaseDate && m.releaseDate > todayStr) return false;
      if (statusFilter === "upcoming" && (!m.releaseDate || m.releaseDate <= todayStr)) return false;
      if (genreFilter === "other") {
        if (m.genre.some((g) => COMMON_ZH.includes(normGenre(g)))) return false;
      } else if (genreFilter !== "all") {
        const fz = normGenre(genreFilter);
        if (!m.genre.some((g) => normGenre(g) === fz)) return false;
      }
      // 来源筛选：rec = 社区渠道收录；festival = 精选单元（电影节）。
      // 精选单元按 festival-films.json 的 tmdbId 集匹配（266 部全量），而不是只看
      // item.source —— 有 89 部早前已由社区渠道进墙、source 保留为 rec，只看 source
      // 会漏掉它们（Rex 2026-12-29 修复）。
      if (sourceFilter === "rec") {
        if ((m.source || "pipeline") !== "rec") return false;
      } else if (sourceFilter === "festival") {
        const fid = festivalInfo?.byTmdb?.[String(m.tmdbId)] || m.festival || null;
        const isFest = !!fid || m.source === "festival";
        if (!isFest) return false;
        if (festivalFilter !== "all" && fid !== festivalFilter) return false;
      }
      // Search: case-insensitive substring match on zh title + en title.
      // React's default IME behavior drives onChange directly; strip zero-width
      // chars (ZWSP/ZWNJ/ZWJ/BOM) defensively so invisible IME residue can't
      // break matching. Pinyin intermediate states may briefly flash empty —
      // standard instant-search behavior, resolved on composition end.
      const q = searchQuery.trim().toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, "");
      if (q) {
        const hit = (m.title || "").toLowerCase().includes(q) || (m.titleEn || "").toLowerCase().includes(q);
        if (!hit && !people.hasMatch(m.tmdbId, "movie", [m.title, m.titleEn])) return false;
      }
      return true;
    });
  }, [data, statusFilter, genreFilter, sourceFilter, festivalFilter, festivalInfo, searchQuery, todayStr, people.hasMatch]);

  // 精选单元 → 各电影节条数（按固定顺序：戛纳 / 威尼斯 / 釜山 / 伦敦 / 阿姆斯特丹 / 鹿特丹 / 香港）
  const festivalChips = useMemo(() => {
    if (!data || !festivalInfo) return [];
    const ORDER = ["cannes", "venice", "biff", "bfi", "idfa", "iffr", "hkiff"];
    const counts = {};
    for (const m of data.movies) {
      const fid = festivalInfo.byTmdb[String(m.tmdbId)] || m.festival;
      if (fid) counts[fid] = (counts[fid] || 0) + 1;
    }
    return Object.keys(counts)
      .sort((a, b) => {
        const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || counts[b] - counts[a];
      })
      .map((id) => ({
        id,
        n: counts[id],
        label: (locale === "zh" ? festivalInfo.names[id]?.zh : festivalInfo.names[id]?.en)
          || festivalInfo.names[id]?.zh || festivalInfo.names[id]?.en || id,
      }));
  }, [data, festivalInfo, locale]);

  const festivalNameOf = (m) => {
    if (sourceFilter !== "festival" || !festivalInfo) return null;
    const fid = festivalInfo.byTmdb[String(m.tmdbId)] || m.festival;
    if (!fid) return null;
    const n = festivalInfo.names[fid];
    const full = (locale === "zh" ? n?.zh : n?.en) || n?.zh || n?.en || fid;
    // 卡片角标用短名（去掉「国际(纪录片)电影节」「Cine Fan」等后缀），避免角标被截断
    return locale === "zh"
      ? String(full).replace(/国际纪录片电影节|国际电影节|电影节|\s*Cine Fan|（[^）]*）/g, "").trim() || fid
      : String(full);
  };

  // Community wall results: user-submitted AI recommendation picks (merged from
  // the retired Discover page). Search supports title / director / actor via
  // text haystack + people-search TMDB matches; genre matches the 9 common genres.
  const communityFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, "");
    const fz = normGenre(genreFilter);
    return userResults.filter((r) => {
      if (genreFilter !== "all") {
        const rg = normGenre(r.genre || "剧情");
        if (genreFilter === "other") {
          if (COMMON_ZH.includes(rg)) return false;
        } else if (rg !== fz) {
          return false;
        }
      }
      if (q) {
        const recs = r.recommendations || [];
        const hay = [
          r.contributorName || "",
          ...(r.sourceMovies || []).flatMap((m) => [m.title || "", m.titleEn || ""]),
          ...recs.flatMap((rec) => [rec.title || "", rec.titleEn || ""]),
        ].join(" ").toLowerCase();
        const personHit = recs.some((rec) =>
          rec?.tmdbId != null && people.matchesAnyType(rec.tmdbId, [rec.title, rec.titleEn])
        );
        if (!hay.includes(q) && !personHit) return false;
      }
      return true;
    });
  }, [userResults, genreFilter, searchQuery, people.matchesAnyType]);

  // Reset to page 1 whenever filters change
  useEffect(() => { setPage(1); }, [statusFilter, genreFilter, sourceFilter, festivalFilter, searchQuery, wallType]);

  const activeList = wallType === "tv" ? tvFiltered : wallType === "community" ? communityFiltered : filtered;
  const totalPages = Math.max(1, Math.ceil(activeList.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = activeList.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const zh = locale === "zh";

  // Pinned daily picks — movie wall syncs overview editorsPicks (今日电影精选),
  // TV wall syncs overview weeklyHotTv (今日剧集精选); the community wall no
  // longer shows a pinned editor-picks row (Rex 2026-12-22).
  const pinnedPicks = wallType === "community"
    ? []
    : wallType === "tv"
      ? overviewPicks.tv.map((s) => ({ ...s, mediaType: "tv" }))
      : (overviewPicks.movies.length ? overviewPicks.movies : dailyPicks);
  const pinnedTitle = wallType === "tv"
    ? (zh ? "★ 今日剧集精选" : "★ Today's TV Picks")
    : (zh ? "★ 今日电影精选" : "★ Today's Movie Picks");

  // 2026-08-24: shrunk to match Discover page chips (text-[10px] sm:text-xs,
  // border-2) — Rex flagged the size mismatch between wall and discover.
  const statusBtn = (id, label) => (
    <button
      key={id}
      onClick={() => setStatusFilter(id)}
      className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${
        statusFilter === id ? "bg-[#ff00ff] text-white" : "bg-white text-black hover:bg-gray-100"
      }`}
    >
      {label}
    </button>
  );

  const genreBtn = (id, label) => (
    <button
      key={id}
      onClick={() => setGenreFilter(id)}
      className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${
        genreFilter === id ? "bg-[#ff00ff] text-white" : "bg-white text-black hover:bg-gray-100"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className={`min-h-screen graffiti-bg text-black pb-32 wall-page locale-${locale}`}>
      {/* Comet border for the "来自社区" button — ALWAYS animated (clockwise, solid head leading, fading tail).
          Active state adds the cyan fill; the comet animation keeps running. */}
      <style>{`
        @property --wall-angle {
          syntax: "<angle>";
          initial-value: 0deg;
          inherits: false;
        }
        .community-btn {
          border: 2px solid transparent;
          background:
            linear-gradient(#fff, #fff) padding-box,
            conic-gradient(from calc(var(--wall-angle) + 180deg),
              transparent 0deg, transparent 200deg,
              rgba(255, 184, 0, 0.15) 240deg, rgba(255, 184, 0, 0.15) 258deg,
              rgba(255, 184, 0, 0.5) 284deg, rgba(255, 184, 0, 0.5) 300deg,
              #ffb800 312deg, #ffb800 360deg) border-box;
          animation: wall-spin 1.6s steps(8) infinite;
        }
        .community-btn.on {
          background:
            linear-gradient(#00ffff, #00ffff) padding-box,
            conic-gradient(from calc(var(--wall-angle) + 180deg),
              transparent 0deg, transparent 200deg,
              rgba(255, 184, 0, 0.15) 240deg, rgba(255, 184, 0, 0.15) 258deg,
              rgba(255, 184, 0, 0.5) 284deg, rgba(255, 184, 0, 0.5) 300deg,
              #ffb800 312deg, #ffb800 360deg) border-box;
        }
        @keyframes wall-spin {
          to { --wall-angle: 360deg; }
        }
      `}</style>
      {/* Header — identical to the other three pages */}
      <header className="relative z-10 flex flex-col items-center py-4 mb-10 bg-black border-b-8 border-[#ff00ff] shadow-[0_8px_0_0_rgba(0,255,255,1)]">
        <Link to="/" className="flex items-center justify-center hover:opacity-80 transition-opacity">
          <div className="bg-[#ffff00] p-2 border-4 border-black mr-4 transform -rotate-6">
            <span className="text-black transform rotate-90"><Icons.Play /></span>
          </div>
          <h1 className="text-base sm:text-2xl font-black text-white pixel-font uppercase tracking-widest drop-shadow-[4px_4px_0_#ff00ff] max-sm:whitespace-normal sm:whitespace-nowrap break-words leading-tight" style={LANG_BUTTON_STYLE}>
            KIM'S <span className="text-[#00ffff]">VIDEO</span>
          </h1>
        </Link>
        <p className="text-gray-500 text-[10px] max-sm:text-[9px] pixel-font mt-1 tracking-wider">{t('tagline')}</p>
      </header>

      {/* Title + wall type switcher */}
      <section className="max-w-4xl mx-auto px-2 max-sm:px-3 sm:px-4 pt-3 pb-4 text-center relative">
        {/* Icons followed by a single ASCII space for every Chinese label (Rex
            2026-12-22: unify 电影墙 / 剧集墙 / 社区墙 and the page title). */}
        <h2 className="text-xl sm:text-2xl font-black text-white drop-shadow-[3px_3px_0_#ff00ff] pixel-font" style={{ wordSpacing: "-0.28em" }}>
          {wallType === "tv"
            ? (zh ? "📺 剧集墙" : "📺 TV WALL")
            : wallType === "community"
              ? (zh ? "👥 社区墙" : "👥 COMMUNITY WALL")
              : (zh ? "🎬 影视墙" : "🎬 MOVIE WALL")}
        </h2>
        <p className="text-gray-300 text-sm max-w-xl mx-auto leading-relaxed mt-3">
          {wallType === "tv"
            ? (zh ? "按季追踪的剧集长卷——每季一张卡，按最新播出时间排布。" : "A per-season TV chronicle, arranged by latest air date.")
            : wallType === "community"
              ? t('wall.community.desc')
              : t('wall.desc')}
        </p>
        {/* Wall switcher — 🎬 电影墙 | 📺 剧集墙 | 👥 社区墙; ?type=... keeps mode shareable. */}
        <div className="inline-flex mt-4 border-2 border-black shadow-[3px_3px_0_0_#000] bg-white">
          <button
            onClick={() => switchWall("movie")}
            style={{ wordSpacing: "-0.28em" }}
            className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase transition-colors ${wallType === "movie" ? "bg-[#ff00ff] text-white" : "bg-white text-black hover:bg-gray-100"}`}>
            {zh ? "🎬 电影墙" : "🎬 MOVIES"}
          </button>
          <button
            onClick={() => switchWall("tv")}
            style={{ wordSpacing: "-0.28em" }}
            className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-l-2 border-black transition-colors ${wallType === "tv" ? "bg-[#00ffff] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
            {zh ? "📺 剧集墙" : "📺 TV"}
          </button>
          <button
            onClick={() => switchWall("community")}
            style={{ wordSpacing: "-0.28em" }}
            className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-l-2 border-black transition-colors ${wallType === "community" ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
            {zh ? "👥 社区墙" : "👥 COMMUNITY"}
          </button>
        </div>
      </section>

      {/* Pinned row: today's 6 picks — fixed under the title/switcher for every
          wall category; movie wall = overview 今日精选 editorsPicks, TV wall =
          overview weeklyHotTv (Rex 2026-12-22). */}
      {pinnedPicks.length > 0 && (
        <section className="max-w-4xl mx-auto px-2 max-sm:px-3 sm:px-4 mb-5">
          <div className="mb-2">
            <h3 className="inline-block px-4 py-1.5 text-xs sm:text-sm font-black pixel-font uppercase tracking-widest bg-black text-[#ffff00] border-2 border-[#ffff00] shadow-[4px_4px_0_0_#ff00ff] max-sm:text-[11px]">
              {pinnedTitle}
            </h3>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 max-sm:gap-2">
            {pinnedPicks.map((p, i) => (
              <DailyPickCard key={`${p.tmdbId}-${i}`} pick={p} locale={locale} onOpen={setDetailItem} />
            ))}
          </div>
        </section>
      )}

      {wallType === "community" ? (
        <>
          {/* Community filter bar — search (title / director / actor) + genre chips.
              The old 来自社区 toggle is gone: this wall is by definition community picks. */}
          <div className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-4">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="relative">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onCompositionEnd={(e) => setSearchQuery(e.target.value)}
                  placeholder={zh ? "搜片名/导演/演员…" : "TITLE · DIRECTOR · CAST…"}
                  className="w-40 sm:w-56 px-2.5 py-1 text-xs font-bold bg-white text-black border-2 border-black shadow-[2px_2px_0_0_#000] focus:border-[#ffff00] outline-none pixel-font placeholder:text-gray-400"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    aria-label={zh ? "清除搜索" : "Clear search"}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] font-black text-gray-500 hover:text-black leading-none"
                  >×</button>
                )}
              </div>
              <span className="ml-auto text-[10px] sm:text-xs text-gray-400 font-bold pixel-font">
                {zh ? `共 ${communityFiltered.length} 份发现` : `${communityFiltered.length} FINDS`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {genreBtn("all", zh ? "全部类型" : "ALL GENRES")}
              {COMMON_GENRES.map((g) => genreBtn(g, genreLabel(g, locale)))}
              {genreBtn("other", zh ? "其他" : "OTHER")}
            </div>
          </div>

          {/* Community results grid */}
          <div className="max-w-4xl mx-auto px-4 max-sm:px-3">
            {loadingResults ? (
              <p className="text-center text-gray-500 text-xs py-8">{zh ? "加载社区推荐..." : "Loading community..."}</p>
            ) : communityFiltered.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-4xl mb-3">👥</p>
                <p className="text-gray-400 text-sm font-bold mb-2">{zh ? "暂无社区推荐" : "No community picks yet"}</p>
                <p className="text-gray-500 text-xs mb-4">{zh ? "成为第一个分享 AI 推荐结果到社区墙的人！" : "Be the first to share your AI picks to the Community Wall!"}</p>
                <Link to="/" className="inline-block px-6 py-2 text-xs font-black bg-[#ffff00] border-4 border-black pixel-font uppercase shadow-[4px_4px_0_0_#000] hover:translate-y-1 transition-all">
                  {zh ? "获取你的推荐" : "GET YOUR PICKS"}
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-sm:gap-2">
                {pageItems.map((r) => (
                  <UserResultCard
                    key={r.id}
                    result={r}
                    posterMap={userPosterMap}
                    locale={locale}
                    onLike={handleLike}
                    onOpenPoster={(url) => setModalThumbnail(url)}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      ) : loadError ? (
        <div className="max-w-4xl mx-auto px-4 py-16 text-center">
          <p className="text-4xl mb-3">🎬</p>
          <p className="text-gray-400 text-sm font-bold mb-2">{t('wall.error')}</p>
          <button
            onClick={() => { setLoadError(false); window.location.reload(); }}
            className="inline-block px-6 py-2 text-xs font-black bg-[#ffff00] border-4 border-black pixel-font uppercase shadow-[4px_4px_0_0_#000] hover:translate-y-1 transition-all"
          >
            {zh ? "重试" : "RETRY"}
          </button>
        </div>
      ) : !data ? (
        <div className="max-w-4xl mx-auto px-4 py-16 text-center">
          <p className="text-gray-500 text-xs font-bold pixel-font">{t('wall.loading')}</p>
        </div>
      ) : wallType === "tv" ? (
        <>
          {/* TV filter bar — simplified: status (追更中) + search */}
          <div className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setStatusFilter("all")}
                className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${statusFilter === "all" && !searchQuery ? "bg-[#00ffff] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
                {zh ? "全部剧集" : "ALL"}
              </button>
              <button
                onClick={() => setStatusFilter("released")}
                className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${statusFilter === "released" ? "bg-[#00ffff] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
                🟢 {zh ? "追更中" : "AIRING"}
              </button>
              <button
                onClick={() => setStatusFilter("hiatus")}
                className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${statusFilter === "hiatus" ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"}`}>
                🟡 {zh ? "待回归" : "HIATUS"}
              </button>
              <button
                onClick={() => setStatusFilter("upcoming")}
                className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${statusFilter === "upcoming" ? "bg-[#ff00ff] text-white" : "bg-white text-black hover:bg-gray-100"}`}>
                🔮 {zh ? "即将上映" : "UPCOMING"}
              </button>
              <div className="relative">
                              <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                onCompositionEnd={(e) => setSearchQuery(e.target.value)}
                                placeholder={zh ? "搜片名/导演/演员…" : "TITLE · DIRECTOR · CAST…"}
                                className="w-40 sm:w-56 px-2.5 py-1 text-xs font-bold bg-white text-black border-2 border-black shadow-[2px_2px_0_0_#000] focus:border-[#00ffff] outline-none pixel-font placeholder:text-gray-400"
                              />
                              {searchQuery && (
                                <button
                                  onClick={() => setSearchQuery("")}
                                  aria-label={zh ? "清除搜索" : "Clear search"}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] font-black text-gray-500 hover:text-black leading-none"
                                >×</button>
                              )}
                            </div>
              <span className="ml-auto text-[10px] sm:text-xs text-gray-400 font-bold pixel-font">
                {zh ? `共 ${tvFiltered.length} 季` : `${tvFiltered.length} SEASONS`}
              </span>
            </div>
            {/* TV genre row — TV-specific list (Mystery/Crime/Family/Western are
                the TV wall's main genres; the movie COMMON_GENRES list omits them).
                "其他" also catches null/empty genre values. */}
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {genreBtn("all", zh ? "全部类型" : "ALL GENRES")}
              {TV_COMMON_GENRES.map((g) => genreBtn(g, genreLabel(g, locale)))}
              {genreBtn("other", zh ? "其他" : "OTHER")}
            </div>
          </div>

          {/* TV wall grid — per-season cards, latestAirDate axis */}
          <div className="max-w-4xl mx-auto px-4 max-sm:px-3">
            {!tvData ? (
              <div className="text-center py-16">
                <p className="text-gray-500 text-xs font-bold pixel-font">{t('wall.loading')}</p>
              </div>
            ) : pageItems.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-4xl mb-3">📺</p>
                <p className="text-gray-400 text-sm font-bold">{t('wall.empty')}</p>
              </div>
            ) : (
              <div key="tv-grid" className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3 max-sm:gap-2">
                {pageItems.map((s) => (
                  <TvWallCard key={`${s.tmdbId}:S${s.season}`} show={s} locale={locale} todayStr={todayStr} todayTs={todayTs} onOpen={setDetailItem} />
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* Filter bar */}
          <div className="max-w-4xl mx-auto px-4 max-sm:px-3 mb-4">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {statusBtn("all", zh ? "全部" : "ALL")}
              {statusBtn("released", zh ? "已上线" : "OUT NOW")}
              {statusBtn("upcoming", zh ? "未上线" : "UPCOMING")}
              {/* Title search (zh + en), IME-safe */}
                            <div className="relative">
                              <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                onCompositionEnd={(e) => setSearchQuery(e.target.value)}
                                placeholder={zh ? "搜片名/导演/演员…" : "TITLE · DIRECTOR · CAST…"}
                                className="w-40 sm:w-56 px-2.5 py-1 text-xs font-bold bg-white text-black border-2 border-black shadow-[2px_2px_0_0_#000] focus:border-[#ff00ff] outline-none pixel-font placeholder:text-gray-400"
                              />
                              {searchQuery && (
                                <button
                                  onClick={() => setSearchQuery("")}
                                  aria-label={zh ? "清除搜索" : "Clear search"}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] font-black text-gray-500 hover:text-black leading-none"
                                >×</button>
                              )}
                            </div>
              <span className="ml-auto text-[10px] sm:text-xs text-gray-400 font-bold pixel-font">
                {zh ? `共 ${filtered.length} 部` : `${filtered.length} FILMS`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Source filter: films collected from user recommendations / community (source: "rec").
                  Card UI does NOT show this badge — cards keep showing only the genre tag.
                  Always-on comet border (clockwise, solid head + fading tail).
                  Rex 2026-08-25: placed before ALL GENRES, matching Discover. */}
              <button
                onClick={() => setSourceFilter(sourceFilter === "rec" ? "all" : "rec")}
                className={`community-btn px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${
                  sourceFilter === "rec" ? "on text-black" : "text-black"
                }`}
              >
                {zh ? "来自社区" : "FROM COMMUNITY"}
              </button>
              {/* Curated festival units — same toggle-source behaviour as 来自社区,
                  filters wall items with source:"festival" (2026-12-04). */}
              <button
                onClick={() => setSourceFilter(sourceFilter === "festival" ? "all" : "festival")}
                className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${
                  sourceFilter === "festival" ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"
                }`}
              >
                {zh ? "精选单元" : "CURATED UNITS"}
              </button>
              {/* 精选单元：二级按电影节分组（数据来自 festival-films.json，只在该筛选下加载） */}
              {sourceFilter === "festival" && festivalChips.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className="text-[10px] text-gray-400 font-bold pixel-font mr-1">
                    {zh ? "电影节" : "FESTIVAL"}
                  </span>
                  <button
                    onClick={() => setFestivalFilter("all")}
                    className={`px-2 py-1 text-[10px] font-black pixel-font uppercase border-2 border-black transition-all ${
                      festivalFilter === "all" ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"
                    }`}
                  >
                    {zh ? "全部" : "ALL"}
                  </button>
                  {festivalChips.map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setFestivalFilter(festivalFilter === f.id ? "all" : f.id)}
                      className={`px-2 py-1 text-[10px] font-black pixel-font uppercase border-2 border-black transition-all ${
                        festivalFilter === f.id ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"
                      }`}
                    >
                      {f.label}
                      <span className="ml-1 opacity-60">({f.n})</span>
                    </button>
                  ))}
                </div>
              )}
              {genreBtn("all", zh ? "全部类型" : "ALL GENRES")}
              {COMMON_GENRES.map((g) => genreBtn(g, genreLabel(g, locale)))}
              {genreBtn("other", zh ? "其他" : "OTHER")}
            </div>
          </div>

          {/* Wall grid */}
          <div className="max-w-4xl mx-auto px-4 max-sm:px-3">
            {pageItems.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-4xl mb-3">🎬</p>
                <p className="text-gray-400 text-sm font-bold">{t('wall.empty')}</p>
              </div>
            ) : (
              <div key="movie-grid" className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3 max-sm:gap-2">
                {pageItems.map((m) => (
                  <WallCard key={m.tmdbId} movie={m} locale={locale} todayStr={todayStr} todayTs={todayTs} onOpen={setDetailItem} festivalBadge={festivalNameOf(m)} />
                ))}
              </div>
            )}
          </div>


        </>
      )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="max-w-4xl mx-auto px-4 pt-8 pb-4 flex items-center justify-center gap-1.5 flex-wrap">
              <button
                onClick={() => setPage(Math.max(1, safePage - 1))}
                disabled={safePage <= 1}
                className="px-3 py-1.5 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all disabled:opacity-30 disabled:active:translate-y-0 disabled:active:shadow-[2px_2px_0_0_#000] bg-white text-black hover:bg-gray-100"
              >
                {zh ? "← 上一页" : "← PREV"}
              </button>
              {buildPages(safePage, totalPages).map((p, i, arr) => (
                <React.Fragment key={p}>
                  {i > 0 && p - arr[i - 1] > 1 && (
                    <span className="text-gray-500 text-xs font-black px-0.5">…</span>
                  )}
                  <button
                    onClick={() => setPage(p)}
                    className={`w-8 h-8 text-xs font-black pixel-font border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${
                      p === safePage ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"
                    }`}
                  >
                    {p}
                  </button>
                </React.Fragment>
              ))}
              <button
                onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                disabled={safePage >= totalPages}
                className="px-3 py-1.5 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all disabled:opacity-30 disabled:active:translate-y-0 disabled:active:shadow-[2px_2px_0_0_#000] bg-white text-black hover:bg-gray-100"
              >
                {zh ? "下一页 →" : "NEXT →"}
              </button>
            </div>
          )}


      {/* Community wall CTA — same AI recommendation entry as the retired Discover page */}
      {wallType === "community" && (
        <div className="max-w-4xl mx-auto px-4 max-sm:px-3 pt-8 pb-4 text-center">
          <Link to="/search" className="inline-block px-8 py-3 text-sm font-black pixel-font uppercase text-white bg-black border-4 border-[#ffff00] shadow-[6px_6px_0_0_#ff00ff] hover:translate-y-1 hover:shadow-[3px_3px_0_0_#ff00ff] transition-all">
            {zh ? "← 获取属于你的 AI 推荐" : "← GET YOUR OWN AI PICKS"}
          </Link>
        </div>
      )}

      <SubscribeSection locale={locale} />

      {/* Lang floating button — same as Discover/Intelligence */}
      <SiteFooter />

      {/* Detail overlay — full-screen above the wall (site-wide standard, 2026-08-24).
          Closing restores scroll/filter state with zero refetch. */}
      {detailItem && (
        <DetailOverlay onClose={() => setDetailItem(null)}>
          <WallDetailView item={detailItem} locale={locale} onClose={() => setDetailItem(null)} />
        </DetailOverlay>
      )}
      {modalThumbnail && <PosterModal thumbnail={modalThumbnail} onClose={() => setModalThumbnail(null)} />}
    </div>
  );
};

export default WallPage;
