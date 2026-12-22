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
 * Map a work into the four core categories. Intelligence music picks keep their
 * original recommendationTagId; new source works are folded by transparent rules:
 *   multi-source → trending; world signals → world; editorial pick → editor;
 *   remaining reviews/discoveries → hidden.
 */
export function assignWorkCategories(work) {
  if (!work || typeof work !== "object") return [];
  const cats = new Set((Array.isArray(work.categories) ? work.categories : []).filter((id) => CATEGORY_IDS.includes(id)));
  if (CATEGORY_IDS.includes(work.recommendationTagId)) cats.add(work.recommendationTagId);
  if (CATEGORY_IDS.includes(work.category)) cats.add(work.category);
  const externalSources = new Set((work.sources || []).map((s) => s?.source).filter((s) => s && s !== "music-picks"));
  if (externalSources.size > 0) {
    if (externalSources.size >= 2) cats.add("trending");
    else if (hasWorldSignal(work)) cats.add("world");
    else if (work.editorialPick) cats.add("editor");
    else cats.add("hidden");
  }
  if (!cats.size) cats.add(work.manual || work.editorialPick ? "editor" : "hidden");
  return CATEGORY_IDS.filter((id) => cats.has(id));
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

/** Per-category daily capped pool (rolling window + daily intake cap + total cap). */
export function buildCategoryPool(categoryId, works, prefs, today = todayStr()) {
  const allRanked = rankWorks((works || []).filter((w) => !w.hidden && assignWorkCategories(w).includes(categoryId)), prefs, today);
  const eligible = allRanked.filter((w) => {
    const age = daysSince(workAddedDate(w), today);
    return Number.isFinite(age) && age <= MUSIC_WALL_DISPLAY.categoryWindowDays;
  });
  const pool = eligible.length ? eligible : allRanked;
  const todayAll = pool.filter((w) => workAddedDate(w) === today);
  const admittedToday = todayAll.slice(0, MUSIC_WALL_DISPLAY.dailyNewPerCategory);
  const admittedIds = new Set(admittedToday.map((w) => w.id));
  const carry = pool.filter((w) => workAddedDate(w) !== today);
  const combined = [...admittedToday, ...carry].slice(0, MUSIC_WALL_DISPLAY.categoryDisplayCap);
  return combined.sort((a, b) =>
    String(workAddedDate(b)).localeCompare(String(workAddedDate(a))) ||
    (b._rank?.score || 0) - (a._rank?.score || 0) ||
    String(a.id).localeCompare(String(b.id))
  );
}

/** Full derived lists for the Music Wall page. */
export function buildMusicWallView({ works, specials, preferences, today = todayStr() }) {
  const uniqueMap = new Map();
  for (const w of works || []) if (w?.id && !uniqueMap.has(w.id)) uniqueMap.set(w.id, w);
  const uniqueWorks = [...uniqueMap.values()];
  const ranked = rankWorks(uniqueWorks, preferences, today);

  const categoryLists = {};
  for (const id of CATEGORY_IDS) categoryLists[id] = buildCategoryPool(id, uniqueWorks, preferences, today);

  // Daily Picks: 6 works per day, chosen from the active category pools
  const activeMap = new Map();
  for (const id of CATEGORY_IDS) for (const w of categoryLists[id]) if (!activeMap.has(w.id)) activeMap.set(w.id, w);
  const activePool = [...activeMap.values()];
  const dailySource = activePool.length >= MUSIC_WALL_DISPLAY.dailyPicks ? activePool : uniqueWorks;
  const dailyPicks = selectDailyPicks(dailySource, preferences, today, MUSIC_WALL_DISPLAY.dailyPicks);

  const specialWorks = ranked.filter(isSpecialWork).slice(0, 12).map((w) => ({ kind: "work", data: w }));
  const specialArticles = [...(specials || [])]
    .sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")))
    .slice(0, 20)
    .map((a) => ({ kind: "article", data: a }));
  const specialProjects = [...specialWorks, ...specialArticles];

  // Archive accumulates every unique work across all categories (dedup by id)
  const archive = [...uniqueWorks].sort((a, b) =>
    String(workAddedDate(b) || b.releaseDate || "").localeCompare(String(workAddedDate(a) || a.releaseDate || "")) ||
    String(a.id).localeCompare(String(b.id))
  );
  return { ranked, categoryLists, dailyPicks, specialProjects, archive };
}
