/**
 * Music Wall — shared pure logic (frontend + tests, no DOM/Node APIs).
 * Transparent, rule-based recommendation weights; no merged media scores.
 */
import {
  SOURCE_BY_ID,
  WORK_TYPE_LABEL,
  MUSIC_THEME_KEYWORDS,
  DEFAULT_MUSIC_WALL_ADMIN_STATE,
  MUSIC_WALL_CATEGORIES,
  CATEGORY_IDS,
  CATEGORY_BY_ID,
  MUSIC_WALL_DISPLAY,
} from "../../config/music-wall.config.js";
import { toSimplified } from "./zhVariants.js";

export function normText(s) {
  return toSimplified(
    String(s || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()
  );
}

export function normKeyPart(s) {
  return normText(s).replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, "");
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Stable work id from normalized artist + title (cross-source dedup key). */
export function makeWorkId(artist, title) {
  const key = `${normKeyPart(artist)}|${normKeyPart(title)}`;
  return "mw-" + fnv1a(key).toString(36);
}

export function workKey(artist, title) {
  return `${normKeyPart(artist)}|${normKeyPart(title)}`;
}

export function workAddedDate(work) {
  return String(work?.addedAt || work?.firstSeen || work?.releaseDate || "").slice(0, 10);
}

const WORLD_CJK_RE = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
// Apple Music chart entries from these storefronts are regional (CJK) charts.
const APPLE_REGION_CHART_RE = /Most-Played Albums\s*·\s*(CN|TW|HK|JP)(?:\s|#|$)/i;
const WORLD_TAG_RE = /\b(world|global|latin|afro|reggae|dub|gamelan|celtic|bossa|cumbia|salsa|highlife|ethio|flamenco|fado|klezmer|traditional|k-pop|j-pop|c-pop|mandopop|cantopop|k-hip hop|k-indie|j-indie|j-rock|city pop|shibuya-kei|mandarin|cantonese|taiwanese|japanese|korean|chinese)\b/i;
const WORLD_TEXT_RE = /\b(world music|latin|afro|cumbia|salsa|bossa nova|gamelan|reggae|celtic|french music|central and eastern europe|portuguese|nigerian|south african|indian classical|japanese|korean|brazilian|turkish|arabic|macedonian|mandopop|cantopop|mandarin|cantonese)\b|华语|華語|国语|國語|粤语|粵語|台语|台語|客家|原住民|日系|日语|日語|韩流|韓流|韩语|韓語/i;

/**
 * 🌍 环球音乐 signal — primarily 华语 (mainland / TW / HK) and 日韩 works,
 * plus non-CJK world/regional genres:
 *  · CJK characters (Han / Kana / Hangul) in artist or title
 *  · Apple Music most-played chart entries from CN / TW / HK / JP storefronts
 *  · Blow 吹音乐 (Taiwanese Chinese-language music magazine) releases
 *  · world / regional genre tags (Latin, Afro, K-Pop, J-Pop, Mandopop, …)
 */
export function hasWorldSignal(work) {
  if (!work || typeof work !== "object") return false;
  if (WORLD_CJK_RE.test(`${work.artist || ""} ${work.title || ""}`)) return true;
  const sources = work.sources || [];
  if (sources.some((s) => s && (
    s.source === "blow" ||
    APPLE_REGION_CHART_RE.test(`${s.sourceCategory || ""} ${(s.sourceCategories || []).join(" ")}`)
  ))) return true;
  const tags = [...(work.autoTags || []), ...(work.tagsEn || []), ...(work.sourceTags || [])].join(" ");
  if (WORLD_TAG_RE.test(tags)) return true;
  const text = `${work.title || ""} ${work.summary || ""} ${sources.map((s) => `${s.sourceCategory || ""} ${s.excerpt || ""}`).join(" ")}`;
  return WORLD_TEXT_RE.test(text);
}

/**
 * Mutually exclusive category assignment (方案 A, 2026-12-22; updated 2026-12-23):
 * priority order special → world → trending → editor → hidden.
 * Multiple qualifying signals are resolved by priority so each work belongs to
 * exactly one bucket. Special works (soundtrack/live/collab/concept or special
 * themes) live only in 特别企划, never in the four discovery categories.
 *   world:    CJK (华语/日韩) works, regional Apple charts, world/global signals
 *   trending: covered by 2+ independent sources or a non-regional Apple chart entry
 *   editor:   editorial pick / review selection / manual work
 *   hidden:   everything else
 */
export function assignWorkCategories(work) {
  if (!work || typeof work !== "object") return [];
  if (isSpecialWork(work)) return [];
  if (hasWorldSignal(work)) return ["world"];
  const sourceIds = new Set((work.sources || []).map((s) => s?.source).filter(Boolean));
  if (sourceIds.size >= 2 || sourceIds.has("applemusic")) return ["trending"];
  if (work.editorialPick || work.manual) return ["editor"];
  return ["hidden"];
}

function keywordHit(hay, kw) {
  const k = normText(kw);
  if (!k) return false;
  if (/^[a-z0-9 ]+$/.test(k)) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(hay);
  }
  return hay.includes(k);
}

/** Theme quick-filter matching for works (explicit themes first, then keyword inference). */
export function workMatchesTheme(work, themeKey) {
  const kws = MUSIC_THEME_KEYWORDS[themeKey];
  if (!kws || !work) return false;
  if (Array.isArray(work.themes) && work.themes.includes(themeKey)) return true;
  const hay = normText([
    work.title, work.artist, work.workType,
    ...(work.autoTags || []), ...(work.tagsEn || []), ...(work.manualTags || []), ...(work.sourceTags || []),
    work.summary, work.highlight,
    ...(work.sources || []).flatMap((s) => [s.sourceCategory, s.articleTitle, s.excerpt]),
  ].filter(Boolean).join(" "));
  return kws.some((k) => keywordHit(hay, k));
}

/** Theme quick-filter matching for special-topic articles. */
export function articleMatchesTheme(article, themeKey) {
  const kws = MUSIC_THEME_KEYWORDS[themeKey];
  if (!kws || !article) return false;
  if (Array.isArray(article.themes) && article.themes.includes(themeKey)) return true;
  const hay = normText([
    article.title, article.excerpt, article.sourceCategory,
    ...(article.autoTags || []), ...(article.sourceCategories || []),
  ].filter(Boolean).join(" "));
  return kws.some((k) => keywordHit(hay, k));
}

export function categoryLabel(categoryId, locale = "zh") {
  const c = CATEGORY_BY_ID[categoryId];
  if (!c) return categoryId;
  return locale === "zh" ? c.shortZh : c.shortEn;
}

export function todayStr(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

export function daysSince(dateStr, today = todayStr()) {
  if (!dateStr) return Infinity;
  const t = Date.parse(String(dateStr).slice(0, 10) + "T00:00:00Z");
  const now = Date.parse(today + "T00:00:00Z");
  if (!Number.isFinite(t) || !Number.isFinite(now)) return Infinity;
  return Math.floor((now - t) / 86400000);
}

/** Apply Admin KV overlay (preferences / overrides / source toggles) to static data. */
export function applyAdminState(base, adminState) {
  const safeAdmin = adminState && typeof adminState === "object" ? adminState : {};
  const state = {
    ...DEFAULT_MUSIC_WALL_ADMIN_STATE,
    ...safeAdmin,
    preferences: { ...DEFAULT_MUSIC_WALL_ADMIN_STATE.preferences, ...(safeAdmin.preferences || {}) },
    overrides: { ...DEFAULT_MUSIC_WALL_ADMIN_STATE.overrides, ...(safeAdmin.overrides || {}) },
    sources: { ...(safeAdmin.sources || {}) },
  };
  const enabled = (sourceId) => {
    if (sourceId === "manual") return true;
    const entry = state.sources?.[sourceId];
    return entry?.enabled !== false;
  };
  const overrides = state.overrides?.works && typeof state.overrides.works === "object" ? state.overrides.works : {};

  const applyOverride = (w) => {
    const ov = overrides[w.id] || {};
    const manualTags = Array.isArray(ov.manualTags) ? ov.manualTags.filter(Boolean) : [];
    const hidden = ov.hidden === true || ov.status === "hidden";
    return {
      ...w,
      autoTags: Array.isArray(w.autoTags) ? w.autoTags : [],
      sourceTags: Array.isArray(w.sourceTags) ? w.sourceTags : [],
      manualTags,
      themes: Array.isArray(w.themes) ? w.themes : [],
      pinned: ov.pinned === true || w.pinned === true,
      featured: ov.featured === true || ov.status === "featured" || w.featured === true,
      hidden,
      manualNote: ov.note || "",
    };
  };

  const works = [];
  const seenIds = new Set();
  for (const raw of base?.works || []) {
    if (!raw || !raw.id) continue;
    const sources = (raw.sources || []).filter((s) => s && enabled(s.source));
    if (!sources.length) continue; // source disabled
    const w = applyOverride({ ...raw, sources });
    if (w.hidden) continue;
    works.push(w);
    seenIds.add(w.id);
  }
  // Manual works live only in the KV overlay (never overwritten by auto data)
  for (const m of state.overrides?.manualWorks || []) {
    if (!m || !m.id || seenIds.has(m.id)) continue;
    const manualSource = {
      source: "manual",
      sourceName: m.sourceName || "Manual",
      sourceCategory: m.sourceCategory || "Manual entry",
      articleTitle: m.title || "",
      url: m.url || "",
      publishedAt: m.releaseDate || "",
      excerpt: m.note || "",
    };
    const w = applyOverride({
      id: m.id,
      title: m.title || "",
      artist: m.artist || "",
      workType: m.workType || "album",
      releaseDate: m.releaseDate || "",
      year: (m.releaseDate || "").slice(0, 4),
      cover: m.cover || "",
      autoTags: Array.isArray(m.genres) ? m.genres : [],
      sourceTags: [],
      themes: Array.isArray(m.themes) ? m.themes : [],
      sources: [manualSource],
      firstSeen: m.releaseDate || "",
      lastSeen: m.releaseDate || "",
      editorialPick: true,
      review: false,
      manual: true,
    });
    if (w.hidden) continue;
    works.push(w);
    seenIds.add(w.id);
  }

  const specials = (base?.specials || [])
    .filter((s) => s && enabled(s.source))
    .map((s) => ({ ...s, hidden: overrides[s.id]?.hidden === true }))
    .filter((s) => !s.hidden);
  const articles = (base?.articles || []).filter((a) => a && enabled(a.source));

  return { works, specials, articles, preferences: state.preferences, adminState: state };
}

function normList(list) {
  return (Array.isArray(list) ? list : []).map(normText).filter(Boolean);
}

/** Which preference categories a work matches (case/diacritic-insensitive, exact option). */
export function preferenceMatch(work, prefs) {
  const p = prefs || {};
  const artist = normText(work.artist);
  const artists = normList(p.artists);
  const genres = normList(p.genres);
  const types = normList(p.types);
  const themes = normList(p.themes);
  const workGenres = [...new Set([...(work.autoTags || []), ...(work.manualTags || [])].map(normText))];
  const workThemes = (work.themes || []).map(normText);
  const typeLabels = [work.workType, WORK_TYPE_LABEL[work.workType]?.zh, WORK_TYPE_LABEL[work.workType]?.en].map(normText).filter(Boolean);
  return {
    artist: !!artist && artists.some((a) => a === artist || artist.includes(a)),
    genres: genres.filter((g) => workGenres.includes(g)),
    type: types.some((t) => typeLabels.includes(t)),
    themes: themes.filter((t) => workThemes.includes(t)),
  };
}

export function matchCount(m) {
  return (m.artist ? 1 : 0) + m.genres.length + (m.type ? 1 : 0) + m.themes.length;
}

/**
 * Transparent scoring. Signals only, never media scores:
 *  · pinned / featured (manual admin)
 *  · editorial pick / review
 *  · multiple independent sources
 *  · recency
 *  · four preference categories
 */
export function scoreWork(work, prefs, today = todayStr()) {
  const p = preferenceMatch(work, prefs);
  const reasons = [];
  let score = 0;
  if (work.pinned) { score += 120; reasons.push("pinned"); }
  if (work.featured) { score += 60; reasons.push("featured"); }
  if (work.editorialPick) { score += 26; reasons.push("editorial-pick"); }
  else if (work.review) { score += 10; reasons.push("review"); }

  const sourceIds = new Set((work.sources || []).map((s) => s.source).filter(Boolean));
  if (sourceIds.size > 1) {
    score += Math.min(sourceIds.size - 1, 3) * 18;
    reasons.push("multi-source");
  }

  const dateStr = work.releaseDate || work.firstSeen || latestSourceDate(work);
  const age = daysSince(dateStr, today);
  if (Number.isFinite(age)) {
    if (age <= 60) {
      score += Math.max(0, 20 * (1 - Math.max(age, 0) / 60));
      reasons.push("recent");
    } else if (age <= 365) {
      score += 4 * (1 - (age - 60) / 305);
    }
  }

  if (p.artist) { score += 26; reasons.push("pref:artist"); }
  if (p.genres.length) { score += Math.min(p.genres.length, 2) * 8; reasons.push("pref:genre"); }
  if (p.type) { score += 12; reasons.push("pref:type"); }
  if (p.themes.length) { score += Math.min(p.themes.length, 2) * 8; reasons.push("pref:theme"); }

  return { score: Math.round(score * 10) / 10, matches: p, matchCount: matchCount(p), reasons };
}

function latestSourceDate(work) {
  const dates = (work.sources || []).map((s) => (s.publishedAt || "").slice(0, 10)).filter(Boolean).sort();
  return dates[dates.length - 1] || "";
}

export function rankWorks(works, prefs, today = todayStr()) {
  return (works || [])
    .map((w) => ({ ...w, _rank: scoreWork(w, prefs, today) }))
    .sort((a, b) => b._rank.score - a._rank.score || String(b.firstSeen || "").localeCompare(String(a.firstSeen || "")) || String(a.id).localeCompare(String(b.id)));
}

function seededShuffle(arr, seedStr) {
  const a = [...arr];
  let s = fnv1a(seedStr) || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Daily Picks: top scored works + source diversity (max 3 per primary source)
 * + a fixed exploration share (~20%) of works that match no preference.
 */
export function selectDailyPicks(works, prefs, today = todayStr(), count = MUSIC_WALL_DISPLAY.dailyPicks) {
  const ranked = rankWorks(works, prefs, today).filter((w) => !w.hidden);
  const exploreTarget = Math.max(1, Math.round(count * 0.2));
  const mainTarget = Math.max(0, count - exploreTarget);
  const picked = [];
  const pickedIds = new Set();
  const sourceCounts = new Map();
  for (const w of ranked) {
    if (picked.length >= mainTarget) break;
    const primary = w.sources?.[0]?.source || "manual";
    if ((sourceCounts.get(primary) || 0) >= 3) continue;
    picked.push(w);
    pickedIds.add(w.id);
    sourceCounts.set(primary, (sourceCounts.get(primary) || 0) + 1);
  }
  // Exploration pool: no preference matches; deterministic day-seeded rotation
  const explorePool = seededShuffle(ranked.filter((w) => !pickedIds.has(w.id) && w._rank.matchCount === 0), `${today}:explore`);
  for (const w of explorePool) {
    if (picked.length >= count) break;
    picked.push(w);
    pickedIds.add(w.id);
  }
  for (const w of ranked) {
    if (picked.length >= count) break;
    if (pickedIds.has(w.id)) continue;
    picked.push(w);
    pickedIds.add(w.id);
  }
  return picked;
}

export function isNewDiscovery(work, today = todayStr(), days = 30) {
  const dateStr = work.releaseDate || work.firstSeen || latestSourceDate(work);
  const age = daysSince(dateStr, today);
  return Number.isFinite(age) && age <= days;
}

export function isSpecialWork(work) {
  return ["soundtrack", "live", "collab", "concept"].includes(work.workType) ||
    (work.themes || []).some((t) => MUSIC_THEME_KEYWORDS[t]);
}

export function applyThemeExtras(work) {
  return work; // hooks placeholder for future scoring; keeps API stable
}

export function sourceBadgeLabel(sourceId) {
  return SOURCE_BY_ID[sourceId]?.name || "Manual";
}

const WEEK_ANCHOR_MS = Date.UTC(2026, 0, 5); // a Monday, used only to count week cycles

/** Monday-based week metadata in Beijing date space (for weekly-cycle accumulation). */
export function weekMeta(today = todayStr()) {
  const d = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return { weekStart: "1970-01-01", dow: 0, weekIndex: 0, activeDays: 1 };
  }
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0 … Sunday = 6
  const startMs = d.getTime() - dow * 86400000;
  const weekStart = new Date(startMs).toISOString().slice(0, 10);
  const weekIndex = Math.floor((startMs - WEEK_ANCHOR_MS) / (7 * 86400000));
  // Sunday adds nothing — it keeps Saturday's full 6-day accumulation.
  const activeDays = Math.min(dow + 1, 6);
  return { weekStart, dow, weekIndex, activeDays };
}

export function weekAnchor(today = todayStr()) {
  const { weekStart, dow, weekIndex } = weekMeta(today);
  return { weekStart, dow, weekIndex };
}

/**
 * Weekly-cycle + daily-accumulation selector (mimics Intelligence's weekly lock):
 *  · every Monday starts a new week from a rotated slice of the pool;
 *  · `perDay` is a daily UPPER BOUND (not a quota): each day exposes at most
 *    `perDay` new items from that week's ordered batch and keeps all earlier
 *    days of the week (e.g. Mon +3 → Tue +6 → … → Sat ≤18). When a category
 *    has fewer eligible works, fewer are shown — never padded from elsewhere;
 *  · Sunday adds nothing (stays at Saturday's total); the next Monday resets;
 *  · total per week is capped at `weeklyMax` (18 for discovery categories).
 */
export function selectWeeklyAccumulated(
  pool,
  seedKey,
  today = todayStr(),
  perDay = MUSIC_WALL_DISPLAY.categoryDailyAdd,
  weeklyMax = MUSIC_WALL_DISPLAY.categoryWeeklyMax
) {
  const items = Array.isArray(pool) ? pool : [];
  const n = items.length;
  if (!n || perDay <= 0 || weeklyMax <= 0) return [];
  const { weekIndex, activeDays } = weekMeta(today);
  const weekSize = Math.min(n, weeklyMax);
  // Pools larger than a week move on by one full week batch each week;
  // smaller pools rotate by one day's batch so every week starts differently.
  const weekStep = n > weeklyMax ? weeklyMax : perDay;
  const seed = fnv1a(seedKey) % n;
  const start = (((seed + weekIndex * weekStep) % n) + n) % n;
  const weekOrder = [];
  for (let i = 0; i < weekSize; i++) weekOrder.push(items[(start + i) % n]);
  const target = Math.min(weekSize, activeDays * perDay);
  return weekOrder.slice(0, target);
}

/** Full eligible pool for one mutually-exclusive category (ranked, capped for rotation). */
export function buildCategoryPool(categoryId, works, prefs, today = todayStr()) {
  const ranked = rankWorks(
    (works || []).filter((w) => !w.hidden && assignWorkCategories(w)[0] === categoryId),
    prefs,
    today
  );
  return ranked.slice(0, MUSIC_WALL_DISPLAY.rotationPoolSize);
}

/**
 * 音乐发现 category list — weekly cycle + daily accumulation:
 * up to 3 new works per day per category (Mon ≤3 → Tue ≤6 → … → Sat ≤18),
 * skipped on Sunday, capped at 18 per category per week, reset/rotated every
 * Monday. 3/day is a maximum, not a requirement: smaller category pools simply
 * add fewer works (no padding from other categories).
 */
export function buildCategoryDailyList(categoryId, works, prefs, today = todayStr()) {
  // Rank with the week's Monday as reference so the weekly order stays stable
  // Mon–Sun (daily accumulation never reshuffles earlier days mid-week).
  const { weekStart } = weekMeta(today);
  const pool = buildCategoryPool(categoryId, works, prefs, weekStart);
  return selectWeeklyAccumulated(
    pool,
    `category:${categoryId}`,
    today,
    MUSIC_WALL_DISPLAY.categoryDailyAdd,
    MUSIC_WALL_DISPLAY.categoryWeeklyMax
  );
}

/**
 * 特别企划 daily list — weekly cycle + daily accumulation, same model as the
 * discovery categories: adds up to 6 items per day (2 special works + 4 topic
 * articles, interleaved), Mon 6 → Tue 12 → … → Sat 36, Sunday skipped, weekly
 * max 36 items; reset/rotated every Monday. Missing items from one kind are
 * filled by the other so the daily batch stays full when possible.
 */
export function selectDailySpecialProjects(
  works,
  specials,
  prefs,
  today = todayStr(),
  dailyAdd = MUSIC_WALL_DISPLAY.specialDailyAdd,
  weeklyMax = MUSIC_WALL_DISPLAY.specialWeeklyMax
) {
  const { weekIndex, activeDays, weekStart } = weekMeta(today);
  // Monday-stable ranking so the special weekly batch does not reshuffle mid-week.
  const worksPool = rankWorks((works || []).filter((w) => !w.hidden && isSpecialWork(w)), prefs, weekStart).slice(0, 24);
  const articlesPool = [...(specials || [])]
    .filter((a) => a && !a.hidden)
    .sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")) || String(a.id || "").localeCompare(String(b.id || "")))
    .slice(0, 60);
  if (!worksPool.length && !articlesPool.length) return [];

  const maxDays = 6; // Mon–Sat; Sunday is skipped and reuses Saturday's list
  const workStep = MUSIC_WALL_DISPLAY.specialWorkPerDay * maxDays; // 12 works/week
  const articleStep = MUSIC_WALL_DISPLAY.specialArticlePerDay * maxDays; // 24 articles/week
  const rotate = (pool, seedKey, step) => {
    const n = pool.length;
    if (!n) return [];
    const seed = fnv1a(seedKey) % n;
    const start = (((seed + weekIndex * step) % n) + n) % n;
    const out = [];
    for (let i = 0; i < Math.min(n, weeklyMax); i++) out.push(pool[(start + i) % n]);
    return out;
  };
  const workOrder = rotate(worksPool, "special:works", workStep).map((w) => ({ kind: "work", data: w }));
  const articleOrder = rotate(articlesPool, "special:articles", articleStep).map((a) => ({ kind: "article", data: a }));

  const stream = [];
  let wi = 0;
  let ai = 0;
  for (let day = 0; day < maxDays; day++) {
    const dw = [];
    const da = [];
    const workTarget = Math.min(MUSIC_WALL_DISPLAY.specialWorkPerDay, dailyAdd);
    const articleTarget = Math.min(MUSIC_WALL_DISPLAY.specialArticlePerDay, Math.max(0, dailyAdd - workTarget));
    while (dw.length < workTarget && wi < workOrder.length) dw.push(workOrder[wi++]);
    while (da.length < articleTarget && ai < articleOrder.length) da.push(articleOrder[ai++]);
    while (dw.length + da.length < dailyAdd) {
      if (wi < workOrder.length) dw.push(workOrder[wi++]);
      else if (ai < articleOrder.length) da.push(articleOrder[ai++]);
      else break;
    }
    // Interleave works & articles: work, article, article, work, article, article…
    const dayItems = [];
    let x = 0;
    let y = 0;
    while (x < dw.length || y < da.length) {
      if (x < dw.length) dayItems.push(dw[x++]);
      if (y < da.length) dayItems.push(da[y++]);
      if (y < da.length) dayItems.push(da[y++]);
    }
    stream.push(...dayItems);
    if (wi >= workOrder.length && ai >= articleOrder.length) break;
  }
  return stream.slice(0, activeDays * dailyAdd);
}

/**
 * 今日音乐精选（6 项，默认结构）:
 *   · 4 部常规作品：来自四个音乐发现分类（沿用评分 + 固定约 20% 探索 + 来源多样性）
 *   · 1 部特别企划作品：置顶优先，否则从评分前 4 中按日期确定性轮换
 *   · 1 篇特别专题文章：从最近 12 篇专题中按日期确定性轮换
 * 任一分组不足时用其余分组顺延补齐，保证总数尽量达到 6 且不重复。
 * 返回 [{ kind: "work"|"article", data, category }]，category 为
 * trending/editor/hidden/world/special/article。
 */
export function buildDailyMusicPicks({ works, specials, preferences, today = todayStr() }) {
  const count = MUSIC_WALL_DISPLAY.dailyPicks;
  const allWorks = (works || []).filter((w) => w && !w.hidden);
  const corePool = allWorks.filter((w) => !isSpecialWork(w));
  const specialPool = allWorks.filter((w) => isSpecialWork(w));
  const articles = [...(specials || [])]
    .filter((a) => a && !a.hidden)
    .sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")) || String(a.id || "").localeCompare(String(b.id || "")));

  const items = [];
  const takenWorkIds = new Set();
  const pushWork = (w, category) => {
    if (!w || takenWorkIds.has(w.id) || items.length >= count) return false;
    takenWorkIds.add(w.id);
    const cat = category || assignWorkCategories(w)[0] || "hidden";
    items.push({ kind: "work", data: w, category: cat });
    return true;
  };
  const pushArticle = (a) => {
    if (!a || items.length >= count) return false;
    if (items.some((it) => it.kind === "article" && it.data.id === a.id)) return false;
    items.push({ kind: "article", data: a, category: "article" });
    return true;
  };

  // 1) 4 core discovery works (top scored + ~20% exploration + source diversity)
  const coreTarget = Math.max(0, count - 2);
  for (const w of selectDailyPicks(corePool, preferences, today, coreTarget)) pushWork(w);

  // 2) 1 special work — pinned first, else deterministic daily rotation among top 4
  const specialRanked = rankWorks(specialPool, preferences, today);
  let specialPick = specialRanked.find((w) => w.pinned) || null;
  if (!specialPick && specialRanked.length) {
    const top = specialRanked.slice(0, Math.min(4, specialRanked.length));
    specialPick = top[fnv1a(`${today}:daily-special-work`) % top.length];
  }
  if (specialPick) pushWork(specialPick, "special");

  // 3) 1 special-topic article — deterministic daily rotation among the 12 most recent
  if (articles.length) {
    const recent = articles.slice(0, Math.min(12, articles.length));
    pushArticle(recent[fnv1a(`${today}:daily-article`) % recent.length]);
  }

  // 4) Fill any shortfall: more core works → remaining special works → remaining articles
  if (items.length < count) {
    const extraCore = selectDailyPicks(
      corePool.filter((w) => !takenWorkIds.has(w.id)),
      preferences,
      today,
      count - items.length
    );
    for (const w of extraCore) pushWork(w);
  }
  if (items.length < count) {
    for (const w of specialRanked) {
      if (items.length >= count) break;
      if (!takenWorkIds.has(w.id)) pushWork(w, "special");
    }
  }
  if (items.length < count) {
    for (const a of articles) {
      if (items.length >= count) break;
      pushArticle(a);
    }
  }
  return items;
}

/** Full derived lists for the Music Wall page (方案 A: 音乐发现 / 特别企划 / 历史档案). */
export function buildMusicWallView({ works, specials, preferences, today = todayStr() }) {
  const uniqueMap = new Map();
  for (const w of works || []) if (w?.id && !uniqueMap.has(w.id)) uniqueMap.set(w.id, w);
  const uniqueWorks = [...uniqueMap.values()];
  const ranked = rankWorks(uniqueWorks, preferences, today);

  // Four discovery categories: mutually exclusive, weekly cycle + daily accumulation.
  const categoryPools = {};
  const categoryLists = {};
  for (const id of CATEGORY_IDS) {
    categoryPools[id] = buildCategoryPool(id, uniqueWorks, preferences, today);
    categoryLists[id] = buildCategoryDailyList(id, uniqueWorks, preferences, today);
  }

  // Daily Picks: exactly 6 items/day, shown only inside 音乐发现.
  // Structure = 4 core discovery works + 1 special work + 1 special-topic article;
  // weekly accumulation does not affect it.
  const dailyPicks = buildDailyMusicPicks({ works: uniqueWorks, specials, preferences, today });

  // 特别企划: weekly cycle + daily accumulation (6 items/day, max 36/week).
  const specialProjects = selectDailySpecialProjects(uniqueWorks, specials, preferences, today);

  // Archive accumulates every unique work across all categories (dedup by id).
  const archive = [...uniqueWorks].sort((a, b) =>
    String(workAddedDate(b) || b.releaseDate || "").localeCompare(String(workAddedDate(a) || a.releaseDate || "")) ||
    String(a.id).localeCompare(String(b.id))
  );
  return { ranked, categoryPools, categoryLists, dailyPicks, specialProjects, archive };
}


/* ───────────── 中文汉化辅助（2026-12-25） ─────────────
 * zhMap 由 scripts/music-wall-pipeline.mjs 生成（DeepSeek 批量翻译，键=原文 FNV-1a），
 * 前端只做查表：中文界面命中则用译文，否则回退英文原文。英文界面一律用原文。
 */
export function musicTextKey(text) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function musicText(zhMap, text, locale = "zh") {
  const src = String(text ?? "");
  if (!src || locale !== "zh" || !zhMap) return src;
  const hit = zhMap[musicTextKey(src)];
  return (typeof hit === "string" && hit.trim()) ? hit : src;
}

/** 推荐权重理由 token → 中文/英文标签（原本直接显示 editorial-pick 这类内部枚举）。 */
export const MUSIC_REASON_LABEL = {
  pinned: { zh: "管理员置顶", en: "pinned" },
  featured: { zh: "重点推荐", en: "featured" },
  "editorial-pick": { zh: "编辑推荐", en: "editorial pick" },
  review: { zh: "有乐评", en: "reviewed" },
  "multi-source": { zh: "多个来源", en: "multi-source" },
  recent: { zh: "近期发行", en: "recent" },
  "pref:artist": { zh: "偏好艺人", en: "pref: artist" },
  "pref:genre": { zh: "偏好流派", en: "pref: genre" },
  "pref:type": { zh: "偏好类型", en: "pref: type" },
  "pref:theme": { zh: "偏好主题", en: "pref: theme" },
};

export function reasonLabel(token, locale = "zh") {
  const hit = MUSIC_REASON_LABEL[token];
  if (!hit) return String(token || "");
  return locale === "zh" ? hit.zh : hit.en;
}
