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

export function normText(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normKeyPart(s) {
  return normText(s).replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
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

export function hasWorldSignal(work) {
  const tags = [...(work.autoTags || []), ...(work.tagsEn || []), ...(work.sourceTags || [])].join(" ").toLowerCase();
  if (/\b(world|global|latin|afro|reggae|dub|gamelan|celtic|bossa|cumbia|salsa|highlife|ethio|flamenco|fado|klezmer|traditional)\b/.test(tags)) return true;
  const text = `${work.title || ""} ${work.summary || ""} ${(work.sources || []).map((s) => `${s.sourceCategory || ""} ${s.excerpt || ""}`).join(" ")}`.toLowerCase();
  return /\b(world music|latin|afro|cumbia|salsa|bossa nova|gamelan|reggae|celtic|french music|central and eastern europe|portuguese|nigerian|south african|indian classical|japanese|korean|brazilian|turkish|arabic|macedonian)\b/.test(text);
}

/**
 * Mutually exclusive category assignment (方案 A, 2026-12-22):
 * priority order special → trending → world → editor → hidden.
 * Multiple qualifying signals are unioned first, then resolved by priority so
 * each work belongs to exactly one bucket. Special works (soundtrack/live/
 * collab/concept or special themes) live only in 特别企划, never in the four
 * discovery categories.
 *   trending: covered by 2+ independent sources (or migrated trending pick)
 *   world:    world/global music signals (or migrated world pick)
 *   editor:   editorial pick / review selection (or migrated editor pick)
 *   hidden:   everything else
 */
export function assignWorkCategories(work) {
  if (!work || typeof work !== "object") return [];
  if (isSpecialWork(work)) return [];
  const sourceIds = new Set((work.sources || []).map((s) => s?.source).filter(Boolean));
  const stored = new Set((Array.isArray(work.categories) ? work.categories : []).filter((id) => CATEGORY_IDS.includes(id)));
  if (CATEGORY_IDS.includes(work.recommendationTagId)) stored.add(work.recommendationTagId);
  if (CATEGORY_IDS.includes(work.category)) stored.add(work.category);

  if (sourceIds.size >= 2 || stored.has("trending") || work.recommendationTagId === "trending") return ["trending"];
  if (hasWorldSignal(work) || stored.has("world") || work.recommendationTagId === "world") return ["world"];
  if (work.editorialPick || work.manual || stored.has("editor") || work.recommendationTagId === "editor") return ["editor"];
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

/** Monday-based week anchors in Beijing date space (for weekly rotation seeds). */
export function weekAnchor(today = todayStr()) {
  const d = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return { weekStart: "1970-01-01", dow: 0 };
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0 … Sunday = 6
  const weekStart = new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
  return { weekStart, dow };
}

/**
 * Deterministic weekly rotation window (≤ count items):
 *  · pool > count: each weekday gets a distinct contiguous window, so the
 *    displayed set differs every day inside the week; seeded by the Monday
 *    week start, so the rotation resets/changes every week.
 *  · pool ≤ count: every item is shown; display order rotates daily.
 */
export function selectDailyWindow(pool, seedKey, today = todayStr(), count = MUSIC_WALL_DISPLAY.dailyCategoryDisplay) {
  const items = Array.isArray(pool) ? pool : [];
  const n = items.length;
  if (!n || count <= 0) return [];
  const { weekStart, dow } = weekAnchor(today);
  const base = fnv1a(`${weekStart}:${seedKey}`) % n;
  if (n <= count) {
    const shift = (base + dow) % n;
    return [...items.slice(shift), ...items.slice(0, shift)];
  }
  let step = Math.max(1, Math.floor(n / 7));
  const wider = Math.max(1, Math.round(n / 7));
  if (wider > step) {
    // Prefer a wider daily step for more variety when all 7 weekday starts stay distinct.
    const seen = new Set();
    let distinct = true;
    for (let d = 0; d < 7; d++) {
      const s = (d * wider) % n;
      if (seen.has(s)) { distinct = false; break; }
      seen.add(s);
    }
    if (distinct) step = wider;
  }
  const start = (base + dow * step) % n;
  const out = [];
  for (let i = 0; i < count && i < n; i++) out.push(items[(start + i) % n]);
  return out;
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
 * Daily 音乐发现 category window: at most 6 works per category per day; the
 * window rotates across weekdays (guaranteed different each day within a week
 * when the pool has more than 6 works) and resets from a new week seed Monday.
 */
export function buildCategoryDailyList(categoryId, works, prefs, today = todayStr()) {
  const pool = buildCategoryPool(categoryId, works, prefs, today);
  return selectDailyWindow(pool, `category:${categoryId}`, today, MUSIC_WALL_DISPLAY.dailyCategoryDisplay);
}

/**
 * 特别企划 daily list: at most 12 mixed items (special works + special-topic
 * articles). Mix target = up to 4 works + the rest articles, both rotated
 * deterministically by day so content changes daily without requiring a full
 * week of all-different items. Missing items from one kind are filled by the other.
 */
export function selectDailySpecialProjects(works, specials, prefs, today = todayStr(), count = MUSIC_WALL_DISPLAY.dailySpecialProjects) {
  const specialWorks = rankWorks((works || []).filter((w) => !w.hidden && isSpecialWork(w)), prefs, today)
    .slice(0, 24)
    .map((w) => ({ kind: "work", data: w }));
  const specialArticles = [...(specials || [])]
    .filter((a) => a && !a.hidden)
    .sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")) || String(a.id || "").localeCompare(String(b.id || "")))
    .slice(0, 60)
    .map((a) => ({ kind: "article", data: a }));
  if (!specialWorks.length && !specialArticles.length) return [];

  const worksAll = selectDailyWindow(specialWorks, "special:works", today, Math.min(specialWorks.length, count));
  const articlesAll = selectDailyWindow(specialArticles, "special:articles", today, Math.min(specialArticles.length, count));
  const workTarget = Math.min(
    worksAll.length,
    specialArticles.length ? MUSIC_WALL_DISPLAY.specialWorkQuota : count
  );
  const chosenWorks = worksAll.slice(0, workTarget);
  const chosenArticles = articlesAll.slice(0, Math.min(articlesAll.length, count - chosenWorks.length));
  const shortfall = count - chosenWorks.length - chosenArticles.length;
  if (shortfall > 0) chosenWorks.push(...worksAll.slice(workTarget, workTarget + shortfall));

  // Interleave works and articles so the grid mixes both kinds.
  const ordered = [];
  const maxLen = Math.max(chosenWorks.length, chosenArticles.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < chosenWorks.length) ordered.push(chosenWorks[i]);
    if (i < chosenArticles.length) ordered.push(chosenArticles[i]);
  }
  return ordered;
}

/** Full derived lists for the Music Wall page (方案 A: 音乐发现 / 特别企划 / 历史档案). */
export function buildMusicWallView({ works, specials, preferences, today = todayStr() }) {
  const uniqueMap = new Map();
  for (const w of works || []) if (w?.id && !uniqueMap.has(w.id)) uniqueMap.set(w.id, w);
  const uniqueWorks = [...uniqueMap.values()];
  const ranked = rankWorks(uniqueWorks, preferences, today);

  // Four discovery categories: mutually exclusive, each a daily window of ≤6.
  const categoryPools = {};
  const categoryLists = {};
  for (const id of CATEGORY_IDS) {
    categoryPools[id] = buildCategoryPool(id, uniqueWorks, preferences, today);
    categoryLists[id] = selectDailyWindow(categoryPools[id], `category:${id}`, today, MUSIC_WALL_DISPLAY.dailyCategoryDisplay);
  }

  // Daily Picks: exactly 6 works/day, shown only inside 音乐发现, drawn from the
  // union of the four category pools so they are not limited to that day's windows.
  const activeMap = new Map();
  for (const id of CATEGORY_IDS) for (const w of categoryPools[id]) if (!activeMap.has(w.id)) activeMap.set(w.id, w);
  const activePool = [...activeMap.values()];
  const dailySource = activePool.length >= MUSIC_WALL_DISPLAY.dailyPicks
    ? activePool
    : uniqueWorks.filter((w) => !isSpecialWork(w));
  const dailyPicks = selectDailyPicks(dailySource, preferences, today, MUSIC_WALL_DISPLAY.dailyPicks);

  // 特别企划: ≤12 mixed items per day (special works + special-topic articles).
  const specialProjects = selectDailySpecialProjects(uniqueWorks, specials, preferences, today, MUSIC_WALL_DISPLAY.dailySpecialProjects);

  // Archive accumulates every unique work across all categories (dedup by id).
  const archive = [...uniqueWorks].sort((a, b) =>
    String(workAddedDate(b) || b.releaseDate || "").localeCompare(String(workAddedDate(a) || a.releaseDate || "")) ||
    String(a.id).localeCompare(String(b.id))
  );
  return { ranked, categoryPools, categoryLists, dailyPicks, specialProjects, archive };
}
