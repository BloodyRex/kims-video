/**
 * Kim's Video — 每日影视精选（电影 ×3 + 剧集 ×3）
 *
 * 单一真源：全部选片直接取自当日的电影/剧集推荐池（movies.json / tv.json，
 * 也就是 Intelligence 电影/剧集两个 Tab 上展示的同一批数据），不另起一套
 * TMDB 池。选法与音乐墙「今日音乐精选」同构：
 *   · 固定 6 张，每个板块占 1 个槽位（电影：本周上映 / 正在上映 / 即将上映；
 *     剧集：本周首播 / 正在热播 / 即将播出）；
 *   · 每个槽位在该板块内部按 评分 + 媒体热度(rssScore/提及数) + 上映临近度
 *     排序，只在靠前的 rotateWindow 名内按日期轮换 → 同一天内结果稳定
 *     （重跑流水线不会变），相邻两天取到不同作品；
 *   · 某个板块当天为空时，用其它板块的候选补位，保证始终 6 张不重复。
 *
 * 纯函数、零依赖、无 react：前端（Intelligence 总览）、Worker（每日邮件）、
 * Node 脚本都可以直接 import，三端结果必然一致。
 */

export function beijingToday() {
  try {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** 槽位定义 —— 与电影/剧集 Tab 上的板块一一对应。 */
export const DAILY_PICK_SLOTS = [
  { id: "movie-week", mediaType: "movie", key: "releasedThisWeek", label: { zh: "本周上映", en: "NEW THIS WEEK" }, color: "#ff00ff" },
  { id: "movie-now", mediaType: "movie", key: "nowPlaying", label: { zh: "正在上映", en: "NOW PLAYING" }, color: "#ff00ff" },
  { id: "movie-next", mediaType: "movie", key: "upcoming", label: { zh: "即将上映", en: "UPCOMING" }, color: "#ff00ff" },
  { id: "tv-premiere", mediaType: "tv", key: "premieresThisWeek", label: { zh: "本周首播", en: "PREMIERES" }, color: "#00ffff" },
  { id: "tv-ongoing", mediaType: "tv", key: "ongoing", label: { zh: "正在热播", en: "ON THE AIR" }, color: "#00ffff" },
  { id: "tv-next", mediaType: "tv", key: "upcoming", label: { zh: "即将播出", en: "UPCOMING" }, color: "#00ffff" },
];

/** 槽位内允许轮换的头部规模（越大换得越勤，越小越偏头部）。 */
export const DAILY_PICK_ROTATE_WINDOW = 8;

function dayNumber(today) {
  const ms = Date.parse(`${today}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 86400000) : 0;
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < String(s).length; i++) {
    h ^= String(s).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 板块内部排序分：评分为主，媒体热度（RSS 评分/提及数）与上映临近度为辅。 */
function pickScore(item) {
  const rating = Number(item.rating) || 0;
  const rss = Number(item.rssScore) || 0;
  const mentions = Number(item.rssMentions) || 0;
  const days = Number(item.daysUntil);
  let s = rating > 0 ? rating : 6.0;      // 未评分（多为未上映）按中性 6.0 计
  s += rss / 22;                          // 0-100 → 0-4.5
  s += Math.min(mentions, 4) * 0.3;
  if (Number.isFinite(days)) s += Math.max(0, 2 - days / 45); // 越近越优先
  if (item.poster) s += 0.5;
  return s;
}

function rankPool(items) {
  const seen = new Set();
  return (items || [])
    .filter((x) => x && x.tmdbId != null && (x.title || x.titleEn))
    .filter((x) => {
      const k = String(x.tmdbId);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((x) => ({ item: x, score: pickScore(x) }))
    .sort((a, b) => b.score - a.score || String(a.item.tmdbId).localeCompare(String(b.item.tmdbId)))
    .map((x) => x.item);
}

/** 在头部 window 名内按日期轮换取 1 个；头部都已用过时顺延到池子其余部分。 */
function rotatePick(pool, seed, window, used) {
  if (!pool.length) return null;
  const n = Math.min(pool.length, Math.max(1, window));
  const start = ((seed % n) + n) % n;
  const order = [...pool.slice(start, n), ...pool.slice(0, start), ...pool.slice(n)];
  for (const cand of order) {
    if (!used.has(pickKey(cand))) return cand;
  }
  return null;
}

export function pickKey(item, mediaType) {
  const mt = mediaType || item?.mediaType || "movie";
  return `${mt === "tv" ? "tv" : "movie"}:${item?.tmdbId ?? item?.id}`;
}

/**
 * 构建当日「每日精选」6 张。
 * @param {{movies?: object, tv?: object, today?: string, window?: number}} opts
 * @returns {Array<object>} 6 个作品对象，附带 mediaType / pickSlot / pickLabel / pickColor
 */
export function buildDailyIntelPicks({ movies, tv, today = beijingToday(), window = DAILY_PICK_ROTATE_WINDOW } = {}) {
  const day = dayNumber(today);
  const used = new Set();
  const picks = [];
  const slotPools = [];

  const decorate = (item, slot, mediaType) => ({
    ...item,
    mediaType,
    pickSlot: slot?.id || "extra",
    pickLabel: slot?.label || { zh: "特别推荐", en: "EDITOR'S PICK" },
    pickColor: slot?.color || "#ffff00",
  });

  DAILY_PICK_SLOTS.forEach((slot, idx) => {
    const source = slot.mediaType === "tv" ? tv?.[slot.key] : movies?.[slot.key];
    const pool = rankPool(source);
    slotPools.push({ slot, pool });
    // 不同槽位用互质的偏移，避免所有板块同一天一起换/不换
    const seed = day + idx * 5 + hashStr(slot.id);
    const hit = rotatePick(pool, seed, window, used);
    if (!hit) return;
    used.add(pickKey(hit, slot.mediaType));
    picks.push(decorate(hit, slot, slot.mediaType));
  });

  // 补位：某些板块当天为空（如本周无新首播），从其它板块顺延补齐到 6 张
  if (picks.length < DAILY_PICK_SLOTS.length) {
    // 轮流从每个板块取下一个未用候选
    const cursors = slotPools.map(({ pool }) => [...pool]);
    let progressed = true;
    while (picks.length < DAILY_PICK_SLOTS.length && progressed) {
      progressed = false;
      for (const entry of slotPools) {
        if (picks.length >= DAILY_PICK_SLOTS.length) break;
        while (entry.pool.length) {
          const cand = entry.pool.shift();
          const k = pickKey(cand, entry.slot.mediaType);
          if (used.has(k)) continue;
          used.add(k);
          picks.push(decorate(cand, entry.slot, entry.slot.mediaType));
          progressed = true;
          break;
        }
      }
    }
  }

  return picks;
}

/** 电影 / 剧集 拆分（邮件两栏、总览卡片角标都要用）。 */
export function splitDailyPicksByType(picks) {
  const list = Array.isArray(picks) ? picks : [];
  return {
    movies: list.filter((p) => p && p.mediaType !== "tv"),
    tv: list.filter((p) => p && p.mediaType === "tv"),
  };
}

/**
 * 今日之星候选顺序：在 6 张每日精选内部按日期轮换，保证与「每日推荐」同源，
 * 且相邻两天优先不同。返回按优先级排好的数组（调用方再叠加历史去重）。
 */
export function orderPicksForStar(picks, today = beijingToday()) {
  const list = Array.isArray(picks) ? [...picks] : [];
  if (!list.length) return [];
  const day = dayNumber(today);
  const start = ((day % list.length) + list.length) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
}

/**
 * 今日之星的备用候选队列：同样来自当日推荐池，但排除每日精选里已经露出的
 * 作品（避免邮件里重复），各槽位池轮流交错、按日期轮换起点。
 * @returns {Array<object>} 候选（含 mediaType），按优先级排列
 */
export function rankStarCandidates({ movies, tv, today = beijingToday(), exclude = [] } = {}) {
  const day = dayNumber(today);
  const seen = new Set(exclude);
  const pools = DAILY_PICK_SLOTS.map((slot, idx) => {
    const pool = rankPool(slot.mediaType === "tv" ? tv?.[slot.key] : movies?.[slot.key])
      .map((x) => ({ ...x, mediaType: slot.mediaType }));
    const n = pool.length;
    if (!n) return [];
    const start = ((day + idx * 7) % n + n) % n;
    return [...pool.slice(start), ...pool.slice(0, start)];
  });
  const out = [];
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const pool of pools) {
      if (!pool.length) continue;
      const cand = pool.shift();
      progressed = true;
      const k = pickKey(cand, cand.mediaType);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(cand);
    }
  }
  return out;
}
