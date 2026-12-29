#!/usr/bin/env node
/**
 * Intelligence Daily Data Pipeline
 * Calls Cloudflare Worker endpoints, saves JSON to public/api/
 */

import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { INTELLIGENCE_CONFIG } from "../config/intelligence.config.js";
import {
  applyWeeklyContinuity,
  loadWeeklyLock,
  saveWeeklyLock,
  WEEKLY_SCOPE,
  itemKey,
} from "./weekly-continuity.js";
import {
  isTvRecommendable,
  isOldMovie,
} from "../config/old-work-policy.js";
import { applyOldWorkPolicy } from "./old-work-filter.js";
import { collectIntelRss } from "./intel-rss-pipeline.mjs";
import { applyRssWorksToFeed, normalizeIntelSections } from "./intel-rss-lib.mjs";
import { weekBounds } from "../config/week-policy.js";
import { backfillTvFromComing } from "./intel-tv-backfill.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const API_DIR = join(__dirname, "..", "public", "api");

const beijingDate = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });

const hasChineseText = (text) => /\u4e00-\u9fff/.test(text || "");

const WORKER_BASE = process.env.WORKER_BASE_URL || "https://api.bloodyrex.xyz";

async function fetchJSON(endpoint, options) {
  const url = `${WORKER_BASE}${endpoint}`;
  const res = await fetch(url, options);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${endpoint}: ${res.status} — ${body.slice(0, 200)}`);
  }
  return res.json();
}

// ── NEW RULE: For China mainland/HK/TW movies，ONLY Chinese title required ──
/**
 * Detect if movie is from China mainland / Hong Kong / Taiwan
 * Based on TMDB originCountry codes or title keywords
 */
function isChineseRegionMovie(item) {
  const origin = Array.isArray(item.originCountry) ? item.originCountry : [];

  // Direct country match: CN, HKG,TWN
  if (origin.includes('CN') || origin.includes('HKG') || origin.includes('TWN')) {
    return true;
  }

  // Title keywords indicating Chinese region release
  const zhRegionKeywords = ['内地上映', '中国大陆', '中国香港', '中国台湾', 
                            'HK 上映 ', 'TVB', 'Hong Kong', 'Taiwan film'];
  if (zhRegionKeywords.some(kw => item.title && item.title.includes(kw))) {
    return true;
  }

  return false;
}

// Universal Chinese content filter
// fileName context: movies.json → all movie items; tv.json → all TV items;
// coming.json → items carry mediaType. Used to en-exempt TV (mirror Worker).
function filterChineseContent(data, fileName = "") {
  if (!data || typeof data !== "object") return;
  const hasChinese = (text) => /[一 - 鿿]/.test(text || "");
  for (const key of Object.keys(data)) {
    const val = data[key];
    if (!Array.isArray(val) || val.length === 0) continue;
    const sample = val[0];
    if (!sample || typeof sample !== "object") continue;
    // Only filter arrays where items have a title/name (content items)
    if (!("title" in sample || "name" in sample)) continue;
    // Digest topTrends are small tags (title only, no summary/overview) — never
    // content-filter them, or every digest ships with empty trend tags
    if (key === "topTrends") continue;
    // TV ongoing: old-work policy (2026-12-22). Old series must have aired a
    // recent episode (latestAirDate within the window); missing latestAirDate
    // is NO LONGER a free pass — stale shows with detail gaps used to leak in.
    if (key === "ongoing") {
      const ref = data.updated || beijingDate();
      data[key] = val.filter(item => isTvRecommendable(item, ref));
      continue;
    }
    
    // Upcoming/next*/overview scored sections: scoring-based selection in the
    // Worker (pop floor + zh bonus) already decided what belongs here — do NOT
    // re-apply a hard Chinese filter, or hot non-zh titles (which qualify on
    // popularity alone) get killed a second time.
    // 2026-08-24 P1-2: overview.comingSoon joined this list — it IS
    // movies.upcoming's scored set, but the unlisted hard gate emptied the
    // overview 即将上映 movie row to 0/6 (live data). Same for weeklyHotTv.
    if (key === "upcoming" || key === "next7Days" || key === "next30Days"
      || key === "comingSoon" || key === "weeklyHotTv") {
      continue;
    }

    data[key] = val.filter(item => {
      const hasChinese = (text) => typeof text === "string" && /[\u4e00-\u9fff]/.test(text);

      // Festival-resolved cards are pre-curated + zh-translated → always keep.
      if (item.source === "festival") return true;

      // Editorial RSS discoveries keep their original English title/overview
      // when TMDB has no Chinese translation (Rex 2026-12-23) → never zh-filter.
      if (Array.isArray(item.rssSources) && item.rssSources.length) return true;

      // ── MIXED DUAL SOURCE: TVTVAZE fallback to TMDB for international shows ──
      if (item.source === 'tvmaze') {
        // TVMAZE 来源剧集：仅要求有英文标题即可（无中文名/简介）
        return Boolean(item.title || item.name) && 
               Boolean(item.rating ?? item.summary); // ⏸️容错：有评分或简介即可
      }

      // China mainland / HK/TW movies, ONLY title with Chinese needed  
      if (isChineseRegionMovie(item)) {
        return hasChinese(item.title || item.name);  // ✅ NO summary check required
      }

      // Other regions (international): keep original strict TMDB filter (keep zh bonus)
      return hasChinese(item.title || item.name) &&
             hasChinese(item.summary || item.overview);
    });
  }
}

// ── Festival → main merge (2026-12-04) ──────────────────────────────────────
// Festival programme JSON carries no TMDB ids nor award fields, so "notable"
// films are picked by curated prestige sections (competition / galas / special —
// where award contenders premiere) and resolved to TMDB through the intel
// worker's /intelligence/festival-resolve endpoint (it holds the TMDB token).
// Resolved films are written to festival-films.json and injected as first-class
// zh-complete cards into BOTH the movie wall and the Intelligence movie feed —
// the pipeline-side realization of the "award-film cnFilter/bypass" rule.
const FESTIVAL_NOTABLE_SECTIONS = {
  cannes: ["In Competition — Feature films", "Un Certain Regard", "Cannes Premiere", "Special Screenings"],
  venice: ["Venezia 83 Competition", "Orizzonti", "Giornate degli Autori", "Settimana internazionale della critica"],
  biff:   ["Competition", "Gala Presentation", "Open Cinema", "Icons"],
  bfi:    ["Galas", "Special Presentations", "LFFAWARDS", "Debate"],
  iffr:   ["Tiger Competition", "Big Screen Competition"],
  idfa:   ["International Competition", "Envision Competition"],
  hkiff:  ["Special Presentation"],
};
const FESTIVAL_DIR = join(__dirname, "..", "data", "festivals");
// Kept at the api ROOT (not under festivals/) — the festival verify gate treats
// every public/api/festivals/*.json as an edition detail file and would flag
// these as unauthorized strays. Root files are outside that scan.
const FESTIVAL_FILMS_PATH = join(API_DIR, "festival-films.json");
// Cache lives under public/api so the daily workflow's `git add public/api/`
// persists it — re-runs then only resolve NEW titles instead of re-querying.
const FESTIVAL_MAP_PATH = join(API_DIR, "festival-tmdb-map.json");

// Resolve notable festival films → TMDB (via worker), cached in tmdb-map.json so
// re-runs only resolve NEW titles. Writes festival-films.json and returns array.
async function buildFestivalFilms() {
  const editionsDir = join(FESTIVAL_DIR, "editions");
  if (!existsSync(editionsDir)) return [];
  let map = {};
  try { map = JSON.parse(readFileSync(FESTIVAL_MAP_PATH, "utf8")); } catch {}
  const resolveBudget = Number(process.env.FESTIVAL_RESOLVE_BUDGET) || 200;
  const translateBudget = Number(process.env.FESTIVAL_TRANSLATE_BUDGET) || 60;
  // 已缓存条目里还没中文名的，每天重查一批（TMDB 以后补上官方中文译名时要跟上，
  // 见 Rex 2026-12-29）。隔 ZH_RECHECK_DAYS 天才再查一次，避免同一批天天重跑。
  const refreshBudget = Number(process.env.FESTIVAL_REFRESH_BUDGET) || 40;
  const ZH_RECHECK_DAYS = 7;
  const today = beijingDate();
  const daysSince = (d) => (d ? Math.floor((Date.parse(today) - Date.parse(d)) / 86400000) : 999);
  let resolvedNew = 0, translateNew = 0, refreshedZh = 0;
  const byId = new Map(); // dedup across festivals by TMDB id
  for (const f of readdirSync(editionsDir)) {
    if (!f.endsWith(".json")) continue;
    let j; try { j = JSON.parse(readFileSync(join(editionsDir, f), "utf8")); } catch { continue; }
    const festId = j.festivalId || f.replace(/-2026\.json$/, "");
    const sections = FESTIVAL_NOTABLE_SECTIONS[festId];
    if (!sections) continue;
    const year = (j.edition && (j.edition.year || j.edition.number)) || 2026;
    for (const film of j.films || []) {
      if (!film || !film.title || !sections.includes(film.sectionName)) continue;
      const key = `${film.title}|${year}`.toLowerCase();
      let entry = map[key];
      if (!entry && resolvedNew < resolveBudget) {
        const q = new URLSearchParams({ title: film.title, year: String(year) });
        if (film.director) q.set("director", film.director);
        try {
          const r = await fetch(`${WORKER_BASE}/intelligence/festival-resolve?${q}`);
          if (r.ok) {
            const d = await r.json();
            // Only trust a REAL resolve answer (has a boolean `found`). A missing
            // endpoint returns the health fallback → don't cache, retry next run.
            if (d && typeof d.found === "boolean") entry = d.found && d.tmdbId ? d : { notFound: true };
          }
        } catch {}
        if (entry) { map[key] = entry; if (!entry.notFound) resolvedNew++; }
      } else if (
        entry && !entry.notFound && entry.tmdbId &&
        !hasChineseText(entry.title) &&
        daysSince(entry.zhChecked) >= ZH_RECHECK_DAYS &&
        refreshedZh < refreshBudget
      ) {
        // 缓存里还是外语名：重查一次 TMDB（周频），拿到官方中文名就替换并打标记，
        // 后续流水线会把新名字带进 festival-films.json / movies.json / wall.json，
        // 前端启动时的 favoriteSync 再把用户已保存的收藏卡片一起改名。
        const q = new URLSearchParams({ title: film.title, year: String(year) });
        if (film.director) q.set("director", film.director);
        refreshedZh++;
        try {
          const r = await fetch(`${WORKER_BASE}/intelligence/festival-resolve?${q}`);
          if (r.ok) {
            const d = await r.json();
            if (d && typeof d.found === "boolean") {
              if (d.found && d.tmdbId && hasChineseText(d.title)) {
                entry = { ...d, zhChecked: today };
                map[key] = entry;
                console.log(`festival zh title: ${film.title} → ${d.title}`);
              } else {
                entry = { ...entry, zhChecked: today };
                map[key] = entry;
              }
            }
          }
        } catch {}
      }
      if (!entry || entry.notFound || !entry.tmdbId) continue;
      if (byId.has(entry.tmdbId)) continue;
      byId.set(entry.tmdbId, { ...entry, festival: festId, section: film.sectionName });
    }
  }
  const films = [...byId.values()];
  // Translate missing zh summaries — site rule is Chinese title + Chinese summary.
  for (const m of films) {
    if (hasChineseText(m.summary)) continue;
    if (translateNew >= translateBudget) break;
    try {
      const r = await fetch(`${WORKER_BASE}/intelligence/translate-overview`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tmdbId: m.tmdbId }),
      });
      if (r.ok) { const c = (await r.json()).content || {}; if (c.translated) { m.summary = c.translated; translateNew++; } }
    } catch {}
  }
  mkdirSync(dirname(FESTIVAL_FILMS_PATH), { recursive: true });
  writeFileSync(FESTIVAL_MAP_PATH, JSON.stringify(map), "utf8");
  writeFileSync(FESTIVAL_FILMS_PATH, JSON.stringify({ updated: beijingDate(), count: films.length, films }, null, 2), "utf8");
  console.log(`OK festival-films — ${films.length} resolved (+${resolvedNew} new, ${refreshedZh} zh rechecked), ${translateNew} translated`);
  return films;
}

// Shape a resolved festival film into an Intelligence movie card.
function festivalToMovieCard(m) {
  const card = {
    tmdbId: m.tmdbId,
    title: m.title || "",
    titleEn: m.titleEn || "",
    originalLanguage: "",
    originCountry: [],
    year: m.year || (m.releaseDate || "").slice(0, 4),
    releaseDate: m.releaseDate || "",
    poster: m.poster || "",
    rating: m.rating || 0,
    genre: Array.isArray(m.genre) ? m.genre : [],
    summary: m.summary || "",
    source: "festival",
    festival: m.festival || "",
    section: m.section || "",
  };
  // Old festival titles are classic/revival screenings in the current edition
  // → mark reRelease so they are kept and carry an explicit 重映 label.
  if (isOldMovie(card, beijingDate())) {
    card.reRelease = true;
    if (card.releaseDate) card.originalReleaseDate = card.releaseDate;
  }
  return card;
}

// Merge resolved festival films into the static movies.json feed (Intelligence
// page). Recent (≤90d) → nowPlaying grid; future → upcoming; and the FULL slate
// goes into a `festival` bucket so ALL festival films are searchable on the
// Intelligence page (SearchView aggregates it) without mislabeling the 热映 grid.
function injectFestivalIntoMovies(films) {
  if (!Array.isArray(films) || !films.length) return;
  const moviesPath = join(API_DIR, "movies.json");
  let data; try { data = JSON.parse(readFileSync(moviesPath, "utf8")); } catch { return; }
  const today = beijingDate();
  const ninetyAgo = new Date(Date.now() - 90 * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  const have = new Set();
  for (const k of ["releasedThisWeek", "upcoming", "nowPlaying"]) for (const it of (data[k] || [])) have.add(String(it.tmdbId));
  const addWeek = [], addPlaying = [], addUpcoming = [], festivalCards = [];
  const wk = weekBounds(today);
  for (const m of films) {
    const card = festivalToMovieCard(m);
    if (!card.summary) continue;            // needs zh summary to be a usable card
    festivalCards.push(card);               // full slate → searchable bucket
    if (have.has(String(m.tmdbId))) continue;
    if (card.releaseDate && wk && card.releaseDate > wk.weekEnd) addUpcoming.push(card);
    else if (card.releaseDate && wk && card.releaseDate >= wk.weekStart) addWeek.push(card);
    else if (!card.releaseDate || card.releaseDate >= ninetyAgo) addPlaying.push(card);
  }
  data.releasedThisWeek = [...(data.releasedThisWeek || []), ...addWeek];
  data.nowPlaying = [...(data.nowPlaying || []), ...addPlaying];
  data.upcoming = [...(data.upcoming || []), ...addUpcoming];
  data.festival = festivalCards;            // ignored by MoviesView, read by SearchView
  writeFileSync(moviesPath, JSON.stringify(data, null, 2), "utf8");
  console.log(`OK movies.json — +${addWeek.length} festival releasedThisWeek, +${addPlaying.length} festival nowPlaying, +${addUpcoming.length} upcoming, ${festivalCards.length} festival searchable`);
}

async function main() {
  if (!existsSync(API_DIR)) mkdirSync(API_DIR, { recursive: true });

  const tasks = [
    // Overview LAST: it reuses now_playing/upcoming/on_the_air data that movies/tv
    // fetch first — running it after them hits their withCache entries (TTL 1h),
    // dropping its subrequest count from ~55 (over the 50 limit → 500) to ~14.
    { endpoint: "/intelligence/movies", file: "movies.json" },
    { endpoint: "/intelligence/tv", file: "tv.json" },
    // coming.json is NO LONGER fetched from the Worker (2026-08-23): it re-ran an
    // independent selection whose TV picks diverged from tv.json.upcoming (7 of 8
    // titles mismatched, live data 2026-08-22). Built locally below by merging the
    // two files above — single source of truth, zero extra Worker subrequests.
    { endpoint: "/intelligence/weekly", file: "weekly.json" },
    { endpoint: "/intelligence/hidden-gems", file: "hidden-gems.json" },
    { endpoint: "/intelligence/digest", file: "digest.json" },
    { endpoint: "/intelligence/overview", file: "overview.json" },
  ];

  // Endpoints whose multi-resource reads can be silently truncated by the
  // per-invocation API budget on a cold cache → worth extra attempts (see loop below).
  const COLD_CACHE_RETRY_ENDPOINTS = { "/intelligence/overview": true, "/intelligence/tv": true };

  let anyChange = false;
  let failCount = 0;

  // ── Weekly continuity state (每周累计 / 周初锁定 / 周内只增不减 / 周一重置) ──
  // Rex 2026-09-30. Scope + rationale: scripts/weekly-continuity.js.
  const weeklyCfg = INTELLIGENCE_CONFIG.weeklyContinuity || {};
  const weeklyEnabled = weeklyCfg.enabled !== false && process.env.WEEKLY_CONTINUITY !== "0";
  const weeklyCap = Number(weeklyCfg.cap) > 0 ? Number(weeklyCfg.cap) : 25;
  const weeklyCaps = weeklyCfg.caps && typeof weeklyCfg.caps === "object" ? weeklyCfg.caps : null;
  let weeklyState = loadWeeklyLock(API_DIR);
  // Pre-merge copies of movies/tv: hidden-gems / discover-daily are OUT of scope and
  // must keep curating from TODAY's selection, not from the week's accumulated set.
  const freshSnapshots = {};
  if (!weeklyEnabled) console.log("· weekly-lock — 已停用（config weeklyContinuity.enabled=false），按每日规则运行");

  // ── Editorial RSS sources (movie + TV) — collect & resolve BEFORE movies/tv
  // sections are filtered / old-work-gated / weekly-locked, so RSS discoveries
  // flow through the exact same pipeline and weekly-continuity rules. ──
  let rssIntel = null;
  try {
    rssIntel = await collectIntelRss({ today: beijingDate(), apiDir: API_DIR, workerBase: WORKER_BASE, log: console.log });
    if (rssIntel?.changed) anyChange = true;
  } catch (e) {
    console.warn(`⚠ RSS pipeline failed (existing rss-intel.json kept): ${e.message}`);
    console.log(`::warning title=RSS pipeline failed::${String(e.message || "").replace(/\s+/g, " ").slice(0, 180)}`);
    try {
      rssIntel = { state: JSON.parse(readFileSync(join(API_DIR, "rss-intel.json"), "utf8")), changed: false };
    } catch { rssIntel = null; }
  }

  for (const task of tasks) {
    const filePath = join(API_DIR, task.file);
    // Yesterday's published file, read BEFORE the fetch: the cold-cache validators
    // below compare against it to decide whether a response is trustworthy or a
    // budget-truncated one worth retrying.
    let oldData = null;
    if (existsSync(filePath)) {
      try {
        oldData = JSON.parse(readFileSync(filePath, "utf8"));
      } catch {}
    }
    // Sanitize yesterday's file too: guards/weekly-lock/previous-carry must not
    // resurrect stale old works that today's policy no longer allows.
    if (oldData) {
      const oldPolicy = applyOldWorkPolicy(oldData, task.file, oldData.updated || beijingDate());
      if (oldPolicy.removed || oldPolicy.tagged) {
        console.log(`· old-work policy (previous ${task.file}) — 移除 ${oldPolicy.removed} 条失效老作品，标记 ${oldPolicy.tagged} 条`);
      }
    }
    try {
      let data;
      // Hidden gems: POST this run's movies/tv intelligence so the Worker curates
      // from TODAY's data (CDN static files are still yesterday's at this point)
      if (task.endpoint === "/intelligence/hidden-gems") {
        // POST THIS RUN's data — prefer the in-memory fresh snapshot taken BEFORE the
        // weekly-continuity merge (hidden-gems / discover-daily are out of scope).
        const moviesToday = freshSnapshots["movies.json"]
          || JSON.parse(readFileSync(join(API_DIR, "movies.json"), "utf8"));
        const tvToday = freshSnapshots["tv.json"]
          || JSON.parse(readFileSync(join(API_DIR, "tv.json"), "utf8"));
        data = await fetchJSON(task.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ movies: moviesToday, tv: tvToday }),
        });
      } else {
        // ── Cold-cache retry (2026-10-02) ──────────────────────────────────────
        // Two endpoints read many upstream resources at once and rebuild their Cache
        // API entries on the first hit after every deploy / cache expiry. On a COLD
        // cache the invocation's API budget runs out mid-flight and the response is
        // silently WORSE, in an endpoint-specific way:
        //   · /intelligence/overview — handler degrades per group and names the
        //     failed groups in `degraded` (it used to 500 outright: deployment-day
        //     visitors got an error page).
        //   · /intelligence/tv — no error at all, just a partially ablated `ongoing`
        //     (13 → 3 on 2026-10-02, same family as the 09-02 15 → 5 ablation).
        // Retrying is the right recovery because the resources that DID load are now
        // warm: the budget reaches further on attempt 2 and normally completes. The
        // validators below decide "retry" per endpoint; every other endpoint keeps
        // the original single-shot behaviour.
        const attempts = COLD_CACHE_RETRY_ENDPOINTS[task.endpoint] ? 3 : 1;
        const coldCacheReason = (d) => {
          if (task.endpoint === "/intelligence/overview") {
            const deg = Array.isArray(d?.degraded) ? d.degraded : [];
            return deg.length ? `degraded sections: ${deg.join(", ")}` : null;
          }
          if (task.file === "tv.json") {
            // Cold-cache budget truncation can hit any TV section, not just
            // ongoing. On the same natural week, treat empty/>50% shrinkage as
            // suspect for upcoming / premieresThisWeek too (2026-12-24).
            const prevWk = weekBounds(oldData?.updated || beijingDate())?.weekStart;
            const freshWk = weekBounds(d?.updated || beijingDate())?.weekStart;
            const sameWk = prevWk && prevWk === freshWk;
            const prev = Array.isArray(oldData?.ongoing) ? oldData.ongoing.length : 0;
            const fresh = Array.isArray(d?.ongoing) ? d.ongoing.length : 0;
            if (prev > 0 && fresh === 0) return `ongoing came back EMPTY (yesterday ${prev})`;
            if (prev >= 4 && fresh < prev * 0.5) return `ongoing shrank ${prev} → ${fresh} (>50%)`;
            if (sameWk) {
              for (const key of ["upcoming", "premieresThisWeek"]) {
                const pv = Array.isArray(oldData?.[key]) ? oldData[key].length : 0;
                const fv = Array.isArray(d?.[key]) ? d[key].length : 0;
                if (pv > 0 && fv === 0) return `${key} came back EMPTY (yesterday ${pv})`;
                if (pv >= 4 && fv < pv * 0.5) return `${key} shrank ${pv} → ${fv} (>50%)`;
              }
            }
          }
          return null;
        };
        let lastErr = null;
        for (let attempt = 1; attempt <= attempts; attempt++) {
          try {
            data = await fetchJSON(task.endpoint);
            const why = coldCacheReason(data);
            if (!why) { lastErr = null; break; }
            lastErr = new Error(why);
          } catch (e) {
            lastErr = e;
          }
          if (attempt < attempts) {
            console.warn(`⚠ ${task.file}: ${lastErr.message} — attempt ${attempt}/${attempts}（冷缓存预算，2s 后重试；已成功分组已进缓存）`);
            await new Promise(r => setTimeout(r, 2000));
          }
        }
        if (lastErr) {
          // overview: a half-empty overview is worse than yesterday's full one → let
          // the catch below keep YESTERDAY'S file.
          // tv: the guard further down already knows how to splice yesterday's
          // `ongoing` into today's otherwise-fresh file (upcoming / premieres must
          // still publish), so only a HARD failure (no payload at all) bails out.
          if (task.endpoint === "/intelligence/overview" || !data) throw lastErr;
          console.warn(`⚠ ${task.file}: ${lastErr.message} — ${attempts} 次尝试后仍疑似冷缓存截断，交由下方守卫处理`);
        }
      }

      // Merge active editorial RSS discoveries into today's fresh movies/tv
      // payload (before filter / old-work policy / weekly continuity locks).
      if (rssIntel?.state?.works?.length && (task.file === "movies.json" || task.file === "tv.json")) {
        const rs = applyRssWorksToFeed(data, task.file, rssIntel.state.works, data.updated || beijingDate(), rssIntel.state.activeSourceIds);
        if (rs.added || rs.merged) {
          console.log(`· RSS → ${task.file}: +${rs.added} cards, ${rs.merged} merged with existing${Object.keys(rs.byBucket).length ? ` (${Object.entries(rs.byBucket).map(([k, n]) => `${k}:${n}`).join(", ")})` : ""}`);
        }
      }

      // Universal filter: all content items must have Chinese title + summary
      filterChineseContent(data, task.file);

      // Old-work policy (2026-12-22): drop stale old movies/series, stamp flags.
      const freshPolicy = applyOldWorkPolicy(data, task.file, data.updated || beijingDate());
      if (freshPolicy.removed || freshPolicy.tagged) {
        console.log(`· old-work policy (${task.file}) — 移除 ${freshPolicy.removed} 条失效老作品，标记 ${freshPolicy.tagged} 条重映/老剧新更`);
      }

      // ── Sanity guard (2026-08-24): a poisoned edge-cache entry once served
      // on_the_air=[] for hours, so tv.json landed with ongoing=0 and the
      // 热播中 section went blank site-wide. If a section that is NEVER
      // legitimately empty comes back empty, keep yesterday's file instead of
      // publishing the hole. (withCache no longer caches [] — this is the
      // belt-and-braces layer for data already in flight.)
      const neverEmptySections = { "tv.json": ["ongoing"] };
      const guarded = neverEmptySections[task.file] || [];
      for (const key of guarded) {
        if (Array.isArray(data[key]) && data[key].length === 0 && Array.isArray(oldData?.[key]) && oldData[key].length > 0) {
          console.warn(`⚠ GUARD ${task.file}: "${key}" came back EMPTY from the Worker (suspect poisoned/edge cache) — keeping yesterday's ${oldData[key].length} items`);
          data[key] = oldData[key];
        }
      }
      // ── Shrinkage guard (2026-09-02): a COLD-cache Worker call can trip the
      // 50-subrequest budget and truncate ongoing (shipped 15 → 5 on 09-02, with
      // holes in S/E). Unlike a hard 0, this is a partial ablation that slipped
      // through the empty-guard above and got cemented into git/CDN all day.
      // When ongoing shrinks by >50% vs yesterday (yesterday healthy >= 4 — lowered
      // 2026-12-22 because the old-work gate can legitimately keep fewer shows),
      // keep yesterday's fuller set — better a slightly-stale full list than a
      // half-empty one.
      if (task.file === "tv.json" && Array.isArray(oldData?.ongoing) && oldData.ongoing.length >= 4) {
        const fresh = Array.isArray(data.ongoing) ? data.ongoing.length : 0;
        if (fresh < oldData.ongoing.length * 0.5) {
          console.warn(`⚠ GUARD ${task.file}: ongoing shrank ${oldData.ongoing.length} → ${fresh} (>50%, suspect cold-cache budget truncation) — keeping yesterday's ${oldData.ongoing.length} items`);
          data.ongoing = oldData.ongoing;
        }
      }
      // ── Guard for TV upcoming / premieresThisWeek (2026-12-24) ──
      // Same-week cold-cache truncation can empty or halve these sections too.
      // Keep yesterday's fuller set for the rest of the same natural week;
      // Monday (new week) re-selection is allowed to reset legitimately.
      if (task.file === "tv.json" && oldData) {
        const prevWk = weekBounds(oldData.updated || data.updated || beijingDate())?.weekStart;
        const freshWk = weekBounds(data.updated || beijingDate())?.weekStart;
        if (prevWk && prevWk === freshWk) {
          for (const key of ["upcoming", "premieresThisWeek"]) {
            const prev = Array.isArray(oldData[key]) ? oldData[key] : [];
            const fresh = Array.isArray(data[key]) ? data[key] : [];
            if (prev.length && fresh.length === 0) {
              console.warn(`⚠ GUARD ${task.file}: ${key} came back EMPTY (yesterday ${prev.length}, same week) — keeping yesterday's items`);
              data[key] = prev;
            } else if (prev.length >= 4 && fresh.length < prev.length * 0.5) {
              console.warn(`⚠ GUARD ${task.file}: ${key} shrank ${prev.length} → ${fresh.length} (>50%, same week) — keeping yesterday's items`);
              data[key] = prev;
            }
          }
        }
      }

      // ── Fresh snapshot for out-of-scope consumers (hidden-gems POST) ──
      if (WEEKLY_SCOPE[task.file]) freshSnapshots[task.file] = { ...data };

      // ── Weekly continuity merge (only the in-scope, date-windowed sections) ──
      if (WEEKLY_SCOPE[task.file]) {
        const res = await applyWeeklyContinuity({
          file: task.file,
          fresh: data,
          previous: oldData,
          state: weeklyState,
          today: data.updated || beijingDate(),
          cap: weeklyCap,
          caps: weeklyCaps,
          enabled: weeklyEnabled,
        });
        weeklyState = res.state;
        data = res.data;
        // Post-merge old-work guard: a carried/locked item must not bypass the
        // policy. Prune stale ids from the lock so tomorrow cannot carry them.
        const mergedPolicy = applyOldWorkPolicy(data, task.file, data.updated || beijingDate());
        if (mergedPolicy.removed || mergedPolicy.tagged) {
          console.log(`· old-work policy (${task.file}, post-weekly) — 移除 ${mergedPolicy.removed} 条失效老作品，标记 ${mergedPolicy.tagged} 条`);
        }
        for (const section of WEEKLY_SCOPE[task.file] || []) {
          const lockKey = `${task.file}.${section}`;
          const lockedIds = weeklyState?.sections?.[lockKey];
          if (!Array.isArray(lockedIds)) continue;
          const alive = new Set((data[section] || []).map(itemKey).filter(Boolean));
          const kept = lockedIds.filter(k => alive.has(k));
          if (kept.length !== lockedIds.length) {
            weeklyState.sections[lockKey] = kept;
            anyChange = true;
            console.log(`· weekly-lock — ${lockKey}: 清理 ${lockedIds.length - kept.length} 条失效/老作品锁定项`);
          }
        }
        if (res.changed) anyChange = true;
        for (const r of res.report) {
          if (r.disabled) { console.log(`· weekly-lock — ${r.section}: 已停用（按每日规则）`); continue; }
          if (r.emptyFallback) { console.log(`· weekly-lock — ${r.section}: 今日数据为空 → 沿用本周锁定 ${r.carried} 条${r.dead ? `（剔除失效 ${r.dead}）` : ""}`); continue; }
          console.log(
            `· weekly-lock — ${r.section}: 锁存 ${r.lockedBefore} + 锁定沿用 ${r.carried} + 今日新增 ${r.keptNew}/${r.newToday}`
            + ` → ${r.total}/${r.cap}`
            + (r.dropped ? `（满额舍弃 ${r.dropped}）` : "")
            + (r.dead ? `（剔除失效 ${r.dead}）` : "")
          );
        }
      }

      // Check if data actually changed
      writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
      const changed = !oldData || JSON.stringify(oldData.stats || oldData) !== JSON.stringify(data.stats || data);
      if (changed) anyChange = true;

      console.log(`OK ${task.file} — ${changed ? "NEW DATA" : "unchanged"}`);
    } catch (e) {
      console.error(`FAIL ${task.file}: ${e.message}`);
      console.log(`::warning title=pipeline task failed::${task.file} — ${String(e.message || "").replace(/\s+/g, " ").slice(0, 180)}（本次保留昨日文件，其余数据继续提交）`);
      failCount++;
      // Don't set exit code — non-critical endpoint failure shouldn't block commit
    }
  }

  // ── Final feed uniqueness / category guard (RSS integration 2026-12-23) ──
  // One TMDB work per file across all three categories; RSS-covered cards move
  // to their TMDB-date bucket and rank first by editorial score. Runs before
  // coming.json is derived and before wall builders read movies/tv.
  try {
    for (const file of ["movies.json", "tv.json"]) {
      const fpath = join(API_DIR, file);
      if (!existsSync(fpath)) continue;
      const d = JSON.parse(readFileSync(fpath, "utf8"));
      const before = JSON.stringify(["releasedThisWeek", "upcoming", "nowPlaying", "premieresThisWeek", "ongoing"].reduce((o, k) => { if (Array.isArray(d[k])) o[k] = d[k].map((x) => x.tmdbId); return o; }, {}));
      const norm = normalizeIntelSections(d, file, d.updated || beijingDate());
      if (norm.dropped || norm.moved) {
        writeFileSync(fpath, JSON.stringify(d, null, 2), "utf8");
        anyChange = true;
        console.log(`· unique guard ${file}: dropped ${norm.dropped} duplicate(s), moved ${norm.moved} to TMDB-date bucket`);
        // Keep weekly-lock ids in sync with the final buckets (remove stale /
        // moved-out ids, and lock newly moved-in items of in-scope sections).
        for (const sec of (WEEKLY_SCOPE[file] || [])) {
          const lockKey = `${file}.${sec}`;
          const locked = weeklyState?.sections?.[lockKey];
          if (!Array.isArray(locked)) continue;
          const aliveList = (d[sec] || []).map(itemKey).filter(Boolean);
          const alive = new Set(aliveList);
          const kept = locked.filter((k) => alive.has(k));
          const keptSet = new Set(kept);
          const missing = aliveList.filter((k) => !keptSet.has(k));
          if (kept.length !== locked.length || missing.length) {
            weeklyState.sections[lockKey] = [...kept, ...missing];
          }
        }
      }
    }
  } catch (e) {
    console.warn(`⚠ unique guard failed: ${e.message}`);
  }

  // ── Coming Soon: built locally from TODAY's movies.json + tv.json (2026-08-23) ──
  // Replaces the old /intelligence/coming Worker call whose independent re-selection
  // produced TV lists that contradicted tv.json.upcoming. Now: single source of
  // truth — movies.upcoming ⊆ next30 always, TV side = tv.upcoming verbatim.
  // mediaType tags are REQUIRED: the wall builder below filters
  // coming.next7/next30 by `mediaType === "movie"`, and the Search view maps
  // `_type` off it too.
  //
  // 2026-11-06 治本：排片日历纳入每周累计（WEEKLY_SCOPE["coming.json"]）。
  // 之前的锯齿（周三有、周四空）源于三条日更链路的供给波动：
  //   ① tv.json.upcoming 依赖 discover 未来 90 天 + TVMAZE +7/+14 采样，无热度下限兜底；
  //   ② daysUntil<=3 的剧被 imminent 规则挪进 premieresThisWeek，upcoming 被抽空；
  //   ③ 每日邮件只读 tv.json.upcoming（单源），一次抓空就是整块空白。
  // 现在 coming.json 本身周内只增不减，且邮件以它为主源。
  // 到期处理：已上映/已开播（releaseDate < 今天）的条目当日剔除——倒计时到 0 就不该
  // 再挂在排片表上，这是"锁定条目不淘汰"唯一允许的例外。
  try {
    const moviesData = JSON.parse(readFileSync(join(API_DIR, "movies.json"), "utf8"));
    const tvData = JSON.parse(readFileSync(join(API_DIR, "tv.json"), "utf8"));
    const todayStr = beijingDate();
    const daysOf = (item) => {
      // Recompute ALWAYS from releaseDate: a carried (locked) item still holds the
      // daysUntil it had on the day it was locked — showing that stale number is
      // exactly how the calendar used to drift. daysUntil is a display value, not
      // an input.
      const d = item.releaseDate || "";
      if (!d) return typeof item.daysUntil === "number" ? item.daysUntil : 999;
      return Math.ceil((new Date(`${d}T00:00:00+08:00`) - new Date(`${todayStr}T00:00:00+08:00`)) / 86400000);
    };
    // Natural week boundary: future-dated items in releasedThisWeek /
    // premieresThisWeek (later this week) also belong on the coming calendar,
    // not only `upcoming` (which starts after Sunday).
    const seenComing = new Set();
    const allItems = [
      ...(moviesData.releasedThisWeek || []).map(i => ({ ...i, mediaType: "movie", daysUntil: daysOf(i) })),
      ...(moviesData.upcoming || []).map(i => ({ ...i, mediaType: "movie", daysUntil: daysOf(i) })),
      ...(tvData.premieresThisWeek || []).map(i => ({ ...i, mediaType: "tv", daysUntil: daysOf(i) })),
      // explicit mediaType: tv.json.upcoming only carries it on source=tvmaze
      // entries — TMDB-sourced shows would fall through the wall/search filters
      ...(tvData.upcoming || []).map(i => ({ ...i, mediaType: "tv", daysUntil: daysOf(i) })),
    ].filter(i => {
      if (!i || i.tmdbId == null) return false;
      if (i.daysUntil === null || i.daysUntil < 0 || i.daysUntil > 999) return false;
      const k = `${i.mediaType}:${i.tmdbId}`;
      if (seenComing.has(k)) return false;
      seenComing.add(k);
      return true;
    });
    let comingData = {
      updated: todayStr,
      next7Days: allItems.filter(i => i.daysUntil <= 7),
      next30Days: allItems.filter(i => i.daysUntil <= 30),
    };
    const comingPath = join(API_DIR, "coming.json");
    let oldComing = null;
    if (existsSync(comingPath)) { try { oldComing = JSON.parse(readFileSync(comingPath, "utf8")); } catch {} }
    if (oldComing) applyOldWorkPolicy(oldComing, "coming.json", oldComing.updated || todayStr);
    // Old-work policy on the locally built calendar (upcoming dates are usually
    // new works, but a stale/old entry must not slip through the merge).
    applyOldWorkPolicy(comingData, "coming.json", todayStr);

    // ── Weekly continuity for the release calendar (只锁 next30Days) ──
    if (weeklyEnabled) {
      try {
        const res = await applyWeeklyContinuity({
          file: "coming.json",
          fresh: comingData,
          previous: oldComing,
          state: weeklyState,
          today: todayStr,
          cap: weeklyCap,
          caps: weeklyCaps,
          enabled: true,
        });
        weeklyState = res.state;
        comingData = res.data;
        applyOldWorkPolicy(comingData, "coming.json", todayStr);
        if (res.changed) anyChange = true;
        for (const r of res.report) {
          if (r.emptyFallback) { console.log(`· weekly-lock — ${r.section}: 今日数据为空 → 沿用本周锁定 ${r.carried} 条`); continue; }
          console.log(
            `· weekly-lock — ${r.section}: 锁存 ${r.lockedBefore} + 锁定沿用 ${r.carried} + 今日新增 ${r.keptNew}/${r.newToday}`
            + ` → ${r.total}/${r.cap}` + (r.dropped ? `（满额舍弃 ${r.dropped}）` : "") + (r.dead ? `（剔除失效 ${r.dead}）` : "")
          );
        }
      } catch (e) {
        console.warn(`⚠ weekly-lock (coming) failed: ${e.message}`);
      }
    }

    // ── Post-merge housekeeping (weekly lock 之外的两步清洗) ──
    // 1) 到期剔除：锁存条目一旦上映/开播就从排片表移除（倒计时归零），并把 id 同步
    //    从锁里删掉，避免它明天又被"沿用"回来。这是锁定规则唯一的例外。
    // 2) next7Days 直接由 next30Days 派生 —— 单一事实源，两个数组不可能互相矛盾。
    const today0 = new Date(`${todayStr}T00:00:00+08:00`).getTime();
    const stillUpcoming = (i) => {
      const d = i.releaseDate || "";
      if (!d) return true; // 没有日期就无从上映，保留
      return new Date(`${d}T00:00:00+08:00`).getTime() > today0;
    };
    const lockedKey = "coming.json.next30Days";
    const beforeLen = (comingData.next30Days || []).length;
    comingData.next30Days = (comingData.next30Days || [])
      .filter(stillUpcoming)
      .map(i => ({ ...i, daysUntil: daysOf(i) }))
      .filter(i => i.daysUntil >= 0)
      .sort((a, b) => a.daysUntil - b.daysUntil);
    comingData.next7Days = comingData.next30Days.filter(i => i.daysUntil <= 7);
    const removedExpired = beforeLen - comingData.next30Days.length;
    if (removedExpired > 0) {
      console.log(`· coming.json — ${removedExpired} 条已上映/已开播，移出排片日历`);
      if (Array.isArray(weeklyState?.sections?.[lockedKey])) {
        const alive = new Set(comingData.next30Days.map(i => itemKey(i)).filter(Boolean));
        weeklyState.sections[lockedKey] = weeklyState.sections[lockedKey].filter(k => alive.has(k));
      }
    }

    writeFileSync(comingPath, JSON.stringify(comingData, null, 2), "utf8");
    const comingChanged = !oldComing || JSON.stringify(oldComing.next7Days || []) !== JSON.stringify(comingData.next7Days)
      || JSON.stringify(oldComing.next30Days || []) !== JSON.stringify(comingData.next30Days);
    if (comingChanged) anyChange = true;
    const tvIn30 = comingData.next30Days.filter(i => i.mediaType === "tv").length;
    console.log(`OK coming.json — local merge: ${comingData.next7Days.length} in 7d / ${comingData.next30Days.length} in 30d（剧集 ${tvIn30}）(${comingChanged ? "NEW DATA" : "unchanged"})`);

    // ── coming.json (weekly-locked) → tv.json backfill (2026-12-24) ──
    // If today's TV Worker call was cold-cache truncated, the weekly-locked
    // coming calendar still holds the week's upcoming/premiere shows. Backfill
    // missing TV cards into tv.json.upcoming (date after Sunday) or
    // premieresThisWeek (this natural week), and keep the premiere lock ids in
    // sync so tomorrow's run carries them too.
    try {
      const tvPath = join(API_DIR, "tv.json");
      if (existsSync(tvPath)) {
        const tvNow = JSON.parse(readFileSync(tvPath, "utf8"));
        const added = backfillTvFromComing(tvNow, comingData.next30Days || [], todayStr);
        if (added.addedPremieres || added.addedUpcoming) {
          writeFileSync(tvPath, JSON.stringify(tvNow, null, 2), "utf8");
          anyChange = true;
          if (weeklyEnabled && weeklyState?.sections && added.premiereIds.length) {
            const lk = "tv.json.premieresThisWeek";
            if (!Array.isArray(weeklyState.sections[lk])) weeklyState.sections[lk] = [];
            for (const id of added.premiereIds) {
              if (!weeklyState.sections[lk].includes(id)) weeklyState.sections[lk].push(id);
            }
          }
          console.log(`· coming → tv.json backfill: +${added.addedUpcoming} upcoming, +${added.addedPremieres} premieresThisWeek (from weekly-locked coming.json)`);
        }
      }
    } catch (e) {
      console.warn(`⚠ coming → tv.json backfill failed: ${e.message}`);
    }

    // ── discover-daily.json: daily editor's picks (fixed 6) for the Community Wall ──
    // The 社区墙 tab on WallPage shows the same fixed-6 daily picks as Intelligence 总览.
    // Read from the JUST-WRITTEN overview.json (the fetch-loop's `data` variable is
    // out of scope here — that bug silently skipped this file on 2026-08-23).
    // Community Wall / Intelligence read discover-daily.json; falls back to overview client-side if missing.
    const ovDaily = JSON.parse(readFileSync(join(API_DIR, "overview.json"), "utf8"));
    if (ovDaily?.editorsPicks?.length) {
      writeFileSync(
        join(API_DIR, "discover-daily.json"),
        JSON.stringify({ updated: beijingDate(), picks: ovDaily.editorsPicks }, null, 2),
        "utf8"
      );
      console.log(`OK discover-daily.json — ${ovDaily.editorsPicks.length} daily picks`);
    }
  } catch (e) {
    console.error(`FAIL coming.json (local build): ${e.message}`);
    failCount++; // movies/tv missing is serious — counts toward the all-fail retry signal
  }

  // ── Wall: cumulative movie wall (persistent, grows daily) ──
  async function buildWall() {
    const wallPath = join(API_DIR, "wall.json");
    let wall = [];
    if (existsSync(wallPath)) {
      try {
        wall = JSON.parse(readFileSync(wallPath, "utf8")).movies || [];
      } catch {}
    }
    const seen = new Set(wall.map((m) => String(m.tmdbId)));
    const today = beijingDate();
    const sources = [];
    let upgraded = 0;
    let added = 0;                 // declared up here so the festival merge below can count into it
    const delta = []; // today's new additions → wall-delta.json (daily email section)

    // Cleanup: remove previously-collected TV shows (wall is movies-only).
    // Blacklist ids probed 2026-08-18 (movie 404 + tv 200); re-checked each run.
    const WALL_TV_BLACKLIST = new Set([
      154887, 121913, 99618, 106840, 82596, 105961, 97645, 96102, 92925,
      91569, 64010, 61593, 114765, 3729, 4589, 4586, 16069, 1424353,
    ]);
    const preLen = wall.length;
    wall = wall.filter((m) => !WALL_TV_BLACKLIST.has(Number(m.tmdbId)));
    if (wall.length !== preLen) {
      console.log(`OK wall.json — removed ${preLen - wall.length} TV shows (movies-only rule)`);
    }

    // ── Festival films FIRST (2026-12-04) so the wall card keeps source:"festival".
    // The movies.json loop below would otherwise add the same ids without a label
    // (they're injected into movies.json.nowPlaying for the Intelligence page).
    try {
      const ff = JSON.parse(readFileSync(FESTIVAL_FILMS_PATH, "utf8")).films || [];
      const wallById = new Map(wall.map((x) => [String(x.tmdbId), x]));
      let fAdded = 0;
      let fPatched = 0;
      for (const m of ff) {
        if (!m || m.tmdbId == null) continue;
        const id = String(m.tmdbId);
        if (seen.has(id)) {
          // 已在墙内（早前由社区渠道等收录，source 保留原值）：回填电影节归属，
          // 并在信息源补上中文名后升级标题 / 简介（Rex 2026-12-29）。
          const cur = wallById.get(id);
          if (cur) {
            let dirty = false;
            if (m.festival && cur.festival !== m.festival) { cur.festival = m.festival; dirty = true; }
            if (m.section && cur.section !== m.section) { cur.section = m.section; dirty = true; }
            if (hasChineseText(m.title) && !hasChineseText(cur.title || "")) {
              cur.title = m.title;
              if (m.titleEn) cur.titleEn = m.titleEn;
              dirty = true;
            }
            if (m.summary && !cur.summary) { cur.summary = m.summary; dirty = true; }
            if (dirty) fPatched++;
          }
          continue;
        }
        seen.add(id);
        const entry = {
          tmdbId: m.tmdbId,
          mediaType: "movie",
          title: m.title || "",
          titleEn: m.titleEn || "",
          year: m.year || (m.releaseDate || "").slice(0, 4),
          releaseDate: m.releaseDate || "",
          poster: m.poster || "",
          rating: m.rating || 0,
          genre: Array.isArray(m.genre) ? m.genre : [],
          summary: m.summary || "",
          source: "festival",
          festival: m.festival || "",
          section: m.section || "",
          firstSeen: today,
        };
        wall.push(entry);
        wallById.set(id, entry);
        delta.push(entry);
        added++;
        fAdded++;
      }
      if (fAdded || fPatched) console.log(`OK wall.json — +${fAdded} festival films, ${fPatched} festival fields patched`);
    } catch {}

    for (const file of ["movies.json", "coming.json"]) {
      let data;
      try {
        data = JSON.parse(readFileSync(join(API_DIR, file), "utf8"));
      } catch {
        continue; // endpoint failed this run — keep existing wall intact
      }
      if (file === "movies.json") {
        for (const key of ["releasedToday", "releasedThisWeek", "upcoming", "nowPlaying"]) {
          if (Array.isArray(data[key])) sources.push(...data[key]);
        }
      } else {
        for (const key of ["next7Days", "next30Days"]) {
          if (Array.isArray(data[key])) {
            sources.push(...data[key].filter((it) => it.mediaType === "movie"));
          }
        }
      }
    }
    for (const it of sources) {
      if (!it || it.tmdbId == null) continue;
      // Wall is MOVIES ONLY — drop anything that isn't a film
      if (it.mediaType && it.mediaType !== "movie") continue;
      const id = String(it.tmdbId);
      if (seen.has(id)) {
        // Upgrade to Chinese title when a later snapshot has one (keep firstSeen)
        if (!hasChineseText(wall.find((m) => String(m.tmdbId) === id).title) && hasChineseText(it.title)) {
          const idx = wall.findIndex((m) => String(m.tmdbId) === id);
          wall[idx] = {
            tmdbId: it.tmdbId,
            mediaType: "movie",
            title: it.title || it.name || "",
            titleEn: it.titleEn || "",
            year: it.year || "",
            releaseDate: it.releaseDate || "",
            poster: it.poster || "",
            rating: it.rating || 0,
            genre: Array.isArray(it.genre) ? it.genre : [],
            firstSeen: wall[idx].firstSeen,
          };
          upgraded++;
        }
        continue;
      }
      seen.add(id);
      const entry = {
        tmdbId: it.tmdbId,
        mediaType: "movie",
        title: it.title || it.name || "",
        titleEn: it.titleEn || "",
        year: it.year || "",
        releaseDate: it.releaseDate || "",
        poster: it.poster || "",
        rating: it.rating || 0,
        genre: Array.isArray(it.genre) ? it.genre : [],
        firstSeen: today,
      };
      wall.push(entry);
      delta.push(entry);
      added++;
    }

    // Merge user-recommended films (collected from ResultsPage via /wall/collect → KV wallRec:*)
    // Wall rule: MOVIES ONLY. TV shows are excluded here — they belong to a future 剧集墙.
    // (WALL_TV_BLACKLIST declared above; probed via TMDB movie 404 + tv 200 on 2026-08-18)
    // Paged via ?cursor=: /wall/recs serves ONE KV page per request (a Worker invocation is
    // capped at 1000 API requests; 2026-10-02: 1281 wallRec keys → 500 after ~130s with the
    // tail unreadable). Failures are LOUD now — this merge silently no-op'd for 28 days.
    try {
      let recCursor = "";
      let recPages = 0;
      let recSeen = 0;
      let recFailed = 0;
      let recError = "";
      do {
        const recsUrl = `${WORKER_BASE}/wall/recs?limit=800${recCursor ? `&cursor=${encodeURIComponent(recCursor)}` : ""}`;
        const recsRes = await fetch(recsUrl);
        if (!recsRes.ok) {
          const body = await recsRes.text().catch(() => "");
          recError = `HTTP ${recsRes.status}${body ? ` — ${body.slice(0, 180)}` : ""}`;
          break;
        }
        const recsData = await recsRes.json();
        recSeen += (recsData.items || []).length;
        recFailed += recsData.failed || 0;
        for (const r of recsData.items || []) {
          if (!r?.tmdbId) continue;
          if (WALL_TV_BLACKLIST.has(Number(r.tmdbId))) continue; // TV → skip, not a film
          const id = String(r.tmdbId);
          if (seen.has(id)) continue;
          seen.add(id);
          const recEntry = {
            tmdbId: r.tmdbId,
            mediaType: r.mediaType || "movie",
            title: r.title || "",
            titleEn: r.titleEn || "",
            year: r.year || "",
            releaseDate: r.releaseDate || "",
            poster: r.poster || "",
            rating: r.rating || 0,
            genre: Array.isArray(r.genre) ? r.genre : [],
            source: r.source || "rec",
            firstSeen: r.firstSeen || today,
          };
          wall.push(recEntry);
          delta.push(recEntry);
          added++;
        }
        recCursor = recsData.nextCursor || "";
        recPages++;
      } while (recCursor && recPages < 20);
      if (recError) {
        console.log(`::warning title=wall/recs merge failed::${recError}`);
        console.warn(`⚠ wall.json 未并入用户推荐 — /wall/recs ${recError}`);
      } else {
        if (recFailed) {
          console.log(`::warning title=wall/recs partial::${recFailed} 条条目读取失败（KV 单次调用预算）`);
          console.warn(`⚠ /wall/recs: ${recFailed} 条读取失败`);
        }
        console.log(`OK wall/recs — ${recSeen} items in ${recPages} page(s)${recFailed ? `, ${recFailed} failed` : ""}`);
      }
    } catch (e) {
      console.log(`::warning title=wall/recs merge error::${String(e.message).slice(0, 200)}`);
      console.warn("wall-recs merge failed:", e.message);
    }

    // Always re-sort + rewrite: sort must apply even on no-new-item runs
    // (2026-08-18: date-less rec items were sinking to the bottom on the
    // first run after the fix, but only when new items triggered a write).
    // Date-descending; entries WITHOUT a releaseDate (e.g. user-recommended
    // rec items that never got a TMDB date) sort by firstSeen instead, after
    // dated items — not via "" localeCompare which sinks them below 1902 films.
    wall.sort((a, b) => {
      const da = a.releaseDate || "";
      const db = b.releaseDate || "";
      if (!da && !db) return String(b.firstSeen || "").localeCompare(String(a.firstSeen || ""));
      if (!da) return 1; // a has no date → a after b
      if (!db) return -1; // b has no date → b after a
      return String(db).localeCompare(String(da));
    });
    if (added > 0 || upgraded > 0) {
      writeFileSync(
        wallPath,
        JSON.stringify({ updated: today, count: wall.length, movies: wall }, null, 2),
        "utf8"
      );
      anyChange = true;
      console.log(`OK wall.json — +${added} new, ${upgraded} title-upgraded, ${wall.length} total`);
    } else {
      // No new items, but write anyway so the (fixed) sort order reaches the site
      writeFileSync(
        wallPath,
        JSON.stringify({ updated: today, count: wall.length, movies: wall }, null, 2),
        "utf8"
      );
      anyChange = true;
      console.log(`OK wall.json — re-sorted (${wall.length} total)`);
    }

    // Wall delta: today's new additions — consumed by the daily email
    // ("🏛️ 影视墙今日新增" section). Written every run so the file stays fresh.
    writeFileSync(
      join(API_DIR, "wall-delta.json"),
      JSON.stringify({ updated: today, count: delta.length, movies: delta }, null, 2),
      "utf8"
    );
    if (delta.length > 0) anyChange = true;
    console.log(`OK wall-delta.json — ${delta.length} new today`);
  }

  // ── Festival → main merge (2026-12-04): resolve notable festival films via the
  // worker, inject into the movie feed (Intelligence page) + wall. Runs right
  // before buildWall so the wall picks them up with source:"festival". ──
  const festivalFilms = await buildFestivalFilms();
  injectFestivalIntoMovies(festivalFilms);

  await buildWall();

  // ── TV Wall: per-season cumulative wall (2026-08-24, Rex approved) ──
  // Mirrors buildWall's delta/dedup machinery but keyed on `tmdbId:S{season}`
  // (one card PER SEASON), laid out by latestAirDate (recent activity) instead
  // of series premiere date. Shows premiering before 2010 are excluded unless
  // they arrive via user/community channels (source rec/community).
  async function buildTvWall() {
    const tvWallPath = join(API_DIR, "tvwall.json");
    let tvwall = [];
    try {
      tvwall = JSON.parse(readFileSync(tvWallPath, "utf8")).shows || [];
    } catch {}
    const seen = new Set(tvwall.map((m) => `${m.tmdbId}:S${m.season ?? "?"}`));
    const today = beijingDate();
    const delta = [];
    let added = 0;
    let upgradedEps = 0;

    // Sources: today's tv.json (premieres/ongoing) + weekly.json trending TV.
    // upcoming entries only qualify once AIRED (daysUntil <= 0 / no daysUntil
    // with an aired date) — un-aired shows belong to 即将播出, not the wall.
    const sources = [];
    const pushAll = (list, tag) => { for (const it of list || []) sources.push({ it, tag }); };
    try {
      const tvData = JSON.parse(readFileSync(join(API_DIR, "tv.json"), "utf8"));
      pushAll(tvData.premieresThisWeek, "premieres");
      pushAll(tvData.ongoing, "ongoing");
      pushAll((tvData.upcoming || []).filter((s) => typeof s.daysUntil !== "number" || s.daysUntil <= 0), "upcoming-aired");
    } catch {}
    try {
      const wk = JSON.parse(readFileSync(join(API_DIR, "weekly.json"), "utf8"));
      pushAll(wk.tv, "trending");
    } catch {}

    for (const { it, tag } of sources) {
      if (!it || it.tmdbId == null) continue;
      const season = it.season != null ? Number(it.season) : null;
      if (season == null) continue; // no season data → cannot place on a season wall yet
      // Pre-2010 rule (Rex): skip old series unless community/user-collected
      const premiereYear = Number(String(it.releaseDate || "").slice(0, 4));
      const community = tag === "rec" || tag === "community" || it.source === "rec";
      if (!community && premiereYear > 0 && premiereYear < 2010) continue;
      // 2026-12-08: unaired shows belong to tv.json.upcoming / 即将播出, not the
      // cumulative wall. The old code only filtered tvData.upcoming; weekly.json.tv
      // trending could still inject future premieres (e.g. the 2026 Harry Potter
      // series), which then duplicated the tv.json.upcoming card.
      const firstSignal = it.releaseDate || it.seriesFirstAirDate || "";
      const unaired = (firstSignal && firstSignal > today)
        || (!firstSignal && it.latestAirDate && it.latestAirDate > today);
      if (unaired && !community) continue;
      const key = `${it.tmdbId}:S${season}`;
      if (seen.has(key)) {
        // Same-season episode progress: upgrade in place, NOT a new card
        const idx = tvwall.findIndex((m) => `${m.tmdbId}:S${m.season}` === key);
        if (idx >= 0 && String(it.latestAirDate || "") > String(tvwall[idx].latestAirDate || "")) {
          tvwall[idx].episode = it.episode ?? tvwall[idx].episode;
          tvwall[idx].latestAirDate = it.latestAirDate || tvwall[idx].latestAirDate;
          upgradedEps++;
        }
        continue;
      }
      seen.add(key);
      const entry = {
        tmdbId: it.tmdbId,
        season,
        episode: it.episode ?? null,
        latestAirDate: it.latestAirDate || "",
        title: it.title || "",
        titleEn: it.titleEn || "",
        year: it.year || (it.releaseDate || "").slice(0, 4),
        seriesFirstAirDate: it.releaseDate || "",
        poster: it.poster || "",
        rating: it.rating || 0,
        genre: Array.isArray(it.genre) ? it.genre : [],
        summary: it.summary || "",
        source: community ? tag : tag.replace("-aired", ""),
        firstSeen: today,
      };
      tvwall.push(entry);
      delta.push(entry);
      added++;
    }

    // Sort by latestAirDate desc (the wall's axis = recent activity); items
    // without one sink to the end ordered by firstSeen.
    tvwall.sort((a, b) => {
      const da = a.latestAirDate || "";
      const db = b.latestAirDate || "";
      if (!da && !db) return String(b.firstSeen || "").localeCompare(String(a.firstSeen || ""));
      if (!da) return 1;
      if (!db) return -1;
      return String(db).localeCompare(String(da));
    });
    writeFileSync(
      tvWallPath,
      JSON.stringify({ updated: today, count: tvwall.length, shows: tvwall }, null, 2),
      "utf8"
    );
    anyChange = true;
    console.log(`OK tvwall.json — +${added} new seasons, ${upgradedEps} ep-upgraded, ${tvwall.length} total`);

    writeFileSync(
      join(API_DIR, "tvwall-delta.json"),
      JSON.stringify({ updated: today, count: delta.length, shows: delta }, null, 2),
      "utf8"
    );
  }

  await buildTvWall();


  // ── Wall translate: AI-translate missing zh overviews into wall.json (batch, newest-first) ──
  async function translateWall() {
    const wallPath = join(API_DIR, "wall.json");
    let wall = [];
    try {
      wall = JSON.parse(readFileSync(wallPath, "utf8")).movies || [];
    } catch {
      return;
    }
    const pending = wall
      .filter((m) => !m.summary && !m.summarySkip)
      .sort((a, b) => String(b.firstSeen || "").localeCompare(String(a.firstSeen || "")));
    if (!pending.length) {
      console.log("OK wall-translate — nothing pending");
      return;
    }
    const LIMIT = 40; // daily cap — ≈250 tokens/film, 40/day clears backlog in ~2 weeks
    const batch = pending.slice(0, LIMIT);
    let translated = 0;
    let noOverview = 0;
    let failed = 0;
    for (const m of batch) {
      try {
        const res = await fetch(`${WORKER_BASE}/intelligence/translate-overview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tmdbId: m.tmdbId }),
        });
        if (!res.ok) {
          failed++;
          continue;
        }
        const d = await res.json();
        const c = d.content || {};
        if (c.hasOverview === false) {
          m.summarySkip = true; // no EN overview on TMDB — never retry
          noOverview++;
        } else if (c.translated) {
          m.summary = c.translated;
          translated++;
        } else {
          failed++; // DeepSeek hiccup — retried on a later run
        }
      } catch {
        failed++;
      }
    }
    if (translated > 0 || noOverview > 0) {
      writeFileSync(
        wallPath,
        JSON.stringify({ updated: beijingDate(), count: wall.length, movies: wall }, null, 2),
        "utf8"
      );
      anyChange = true;
    }
    console.log(
      `OK wall-translate — +${translated} translated, ${noOverview} skipped (no EN overview), ${failed} failed, ${pending.length - batch.length} still pending`
    );
  }
  // ── Wall translate: MOVED TO LOCAL SCRIPT (scripts/translate-wall-local.js) —
  // DeepSeek via the Worker's translate-overview endpoint only (local Ollama
  // removed 2026-12-25 per Rex). CI still spends no DeepSeek tokens here; run the
  // script manually when needed. Pending entries simply stay without zh summary —
  // wall cards are unaffected. ──
  // await translateWall(); // DISABLED 2026-08-16 — see above

  // ── Persist the weekly lock (survives across runs; committed with public/api/) ──
  // 每日「今日 +N」计数在这里一次算清：Worker 侧的邮件只读 weekly-lock.json，
  // 拿不到昨天的文件，也不该为这件事多发子请求。delta = 本次各栏已锁条数 − 上次
  // 同周写盘时留下的 prevCounts；同一周内两者的差就是「今天新增」。
  try {
    if (!weeklyState || typeof weeklyState !== "object") throw new Error("weekly state unavailable");
    const totals = {};
    for (const [k, ids] of Object.entries(weeklyState?.sections || {})) {
      totals[k] = Array.isArray(ids) ? ids.length : 0;
    }
    const prevSnap = weeklyState?.prevCounts && weeklyState.prevCounts.weekStart === weeklyState.weekStart
      ? weeklyState.prevCounts : null;
    const bySection = {};
    for (const [k, n] of Object.entries(totals)) {
      // 新的一周没有可比快照 —— 不编造「较上次 +N」，直接不出增量。
      if (!prevSnap) { bySection[k] = 0; continue; }
      const before = typeof prevSnap.totals?.[k] === "number" ? prevSnap.totals[k] : 0;
      bySection[k] = Math.max(0, n - before);
    }
    weeklyState.delta = {
      date: beijingDate(),
      bySection,
      total: Object.values(bySection).reduce((a, b) => a + b, 0),
    };
    weeklyState.prevCounts = { weekStart: weeklyState.weekStart, date: beijingDate(), totals };
    if (saveWeeklyLock(API_DIR, weeklyState)) anyChange = true;
  } catch (e) {
    console.error(`FAIL weekly-lock.json: ${e.message}`);
  }

  if (!anyChange) {
    console.log("\nNo data changes detected — skipping commit.");
  } else {
    console.log("Data updated — ready for commit.");
  }

  // If ALL endpoints failed, signal retry (partial failure still commits)
  const tasksTotal = tasks.length;
  if (failCount === tasksTotal) {
    console.error(`FAIL ALL ${failCount}/${tasksTotal} endpoints failed — triggering retry`);
    process.exitCode = 1;
  }

  console.log("Pipeline done:", beijingDate());
}

main();