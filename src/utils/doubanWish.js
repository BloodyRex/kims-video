/**
 * 豆瓣「想看」导入的纯函数（前端）：
 *  - parseDoubanLink / parseWishText / parseWishInput：识别粘贴的豆瓣想看页链接或片名列表
 *  - pickBestSuggestion / scoreSuggestion：把片名 + 年份匹配到 TMDB 候选
 *  - buildFavoriteEntry：转成站点收藏条目（与 IntelCards.makeEntry 同结构，id = tmdb:<id>）
 *  - mapLimit：受限并发的小工具（匹配 / 拉海报时用）
 * 不保存任何豆瓣个人标识；导入结果只写入本地收藏库（status = "want"）。
 */
export const MAX_WISH_ITEMS = 600;

/** 从任意文本中提取豆瓣个人主页 / 片单链接（想看 wish / 在看 do / 看过 collect） */
export function parseDoubanLink(text) {
  const s = String(text || "");
  const m = s.match(
    /(?:https?:\/\/)?(?:movie\.|m\.|www\.)?douban\.com\/(?:movie\/)?people\/([A-Za-z0-9_.-]+)\/(wish|do|collect)\b/i
  );
  if (m) return { uid: m[1], status: m[2].toLowerCase() };
  // 只贴了个人主页链接（没带 /wish）：默认按「想看」处理
  const m2 = s.match(/(?:https?:\/\/)?(?:movie\.|m\.|www\.)?douban\.com\/(?:movie\/)?people\/([A-Za-z0-9_.-]+)\/?(\?|$)/i);
  if (m2) return { uid: m2[1], status: "wish" };
  return null;
}

/** 片名归一化：去空白、标点、书名号，转小写（用于比较） */
export function normalizeTitleKey(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\s\u3000·:：\-—–_'’"“”,，.。!！?？()（）[\]【】《》「」『』]/g, "");
}

const SEASON_RE = /第[一二三四五六七八九十\d]+季|season\s*\d+|s\d+/gi;
const HAS_SEASON_RE = /第[一二三四五六七八九十\d]+季|season\s*\d+\b|\bS\d{1,2}\b/i;
const baseTitle = (s) => normalizeTitleKey(s).replace(SEASON_RE, "");

/** 去掉片名末尾的「第 N 季 / Season N / SN」后缀（用于检索变体与季数判断） */
export function stripSeasonSuffix(raw) {
  return String(raw || "")
    .replace(/\s*(?:第[一二三四五六七八九十\d]+季|season\s*\d+|\bS\d{1,2}\b)\s*$/i, "")
    .replace(/[\s:：\-—]+$/g, "")
    .trim();
}

/** 别名尾部的地域/译名标注（如「(港)」「(台)」「(豆友译名)」）去掉 */
export function cleanAltTitle(raw) {
  return String(raw || "")
    .replace(/\s*[（(][^（）()]*[）)]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 解析纯文本片单：一行一部，支持「片名 (年份)」「片名 年份」「1. 片名」 */
export function parseWishText(raw) {
  const out = [];
  const seen = new Set();
  for (const rawLine of String(raw || "").split(/\r?\n/)) {
    let line = rawLine
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/\u3000/g, " ")
      .trim();
    if (!line) continue;
    if (/^https?:\/\//i.test(line) || /douban\.com\/people\//i.test(line)) continue;
    line = line.replace(/^(?:\d+\s*[.、)\]}）]|[-*•·★☆♥])\s*/, "").trim();
    if (!line) continue;
    // 末尾年份：必须与片名之间有分隔符，避免把「银翼杀手2049」「1917」的片名当成年份
    let year = null;
    const ym = line.match(/^(.*?)[\s(（[【]+((?:19|20)\d{2})[\s)）\]】]*$/);
    if (ym && ym[1].trim()) {
      line = ym[1].trim();
      year = Number(ym[2]);
    }
    // 「片名 / 原名 / 别名」：第一段为主标题，其余作为检索别名保留（提高 TMDB 命中率）
    let alts = [];
    if (/\s+\/\s+/.test(line)) {
      const segs = line.split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
      line = segs[0] || "";
      alts = segs
        .slice(1)
        .map(cleanAltTitle)
        .filter((s) => s && s.toLowerCase() !== line.toLowerCase());
    }
    line = line.replace(/^[《「『【[]+|[》」』】\]]+$/g, "").trim();
    if (!line || line.length > 80) continue;
    const key = `${normalizeTitleKey(line)}|${year || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const altTitles = [...new Set(alts)].slice(0, 6);
    out.push({ title: line, year, ...(altTitles.length ? { altTitles } : {}) });
    if (out.length >= MAX_WISH_ITEMS) break;
  }
  return out;
}

/** 统一入口：优先识别豆瓣链接，否则按文字片单解析 */
export function parseWishInput(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const link = parseDoubanLink(raw);
  if (link) return { kind: "link", uid: link.uid, status: link.status };
  const entries = parseWishText(raw);
  return entries.length ? { kind: "text", entries } : null;
}

/** 单条 TMDB 候选与豆瓣片名的匹配分（0 = 不匹配）；query 缺省用 entry.title（别名检索时传别名） */
export function scoreSuggestion(entry, s, query) {
  if (!entry || !s) return 0;
  const rawQ = String(query || entry.title || "");
  const q = normalizeTitleKey(rawQ);
  if (!q) return 0;
  const qBase = baseTitle(rawQ);
  const cands = [s.title, s.originalTitle].map(normalizeTitleKey).filter(Boolean);
  const candsBase = cands.map((c) => c.replace(SEASON_RE, ""));
  let titleScore = 0;
  if (cands.includes(q) || (qBase && candsBase.includes(qBase))) titleScore = 100;
  else if (cands.some((c) => c.includes(q) || q.includes(c)) || (qBase && candsBase.some((c) => c.includes(qBase) || qBase.includes(c)))) titleScore = 60;
  if (!titleScore) return 0;

  const entryHasSeason = HAS_SEASON_RE.test(String(entry.title || "")) || HAS_SEASON_RE.test(rawQ);
  const candIsTv = /剧集|TV/i.test(`${s.type || ""}`);
  const ey = Number(entry.year) || 0;
  const cy = Number(s.year) || 0;
  let yearScore = 0;
  if (entryHasSeason && candIsTv) {
    // 豆瓣「第 N 季」的年份是当季首播年，和 TMDB 记录的剧集首播年天然有差 → 不重罚
    yearScore = ey && cy && Math.abs(ey - cy) <= 1 ? 10 : 0;
    return titleScore + yearScore + 20;
  }
  if (ey && cy) {
    const diff = Math.abs(ey - cy);
    if (diff === 0) yearScore = 20;
    else if (diff === 1) yearScore = 10;
    else if (diff === 2) yearScore = -5;
    else yearScore = -50; // 年份差 3 年以上：视为同名不同片，直接压到阈值以下
  }
  // 片名带「第 N 季」的条目几乎一定是剧集：同名电影降权
  if (entryHasSeason && !candIsTv) yearScore -= 30;
  return titleScore + yearScore;
}

/**
 * 构造 TMDB 检索词（按优先级）：
 * 主标题 → 去「第 N 季」后的主标题 → 豆瓣原名/别名（含去季名版本）。
 * 只查主标题时，带季名或译名不一致的条目会搜不到任何结果。
 */
export function buildQueryVariants(entry) {
  const title = String((entry && entry.title) || "").trim();
  const alts = Array.isArray(entry && entry.altTitles) ? entry.altTitles : [];
  const out = [];
  const seen = new Set();
  const add = (q) => {
    const s = String(q || "")
      .replace(/[《》「」『』【】]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (s.length < 2 || s.length > 80) return;
    const k = normalizeTitleKey(s);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };
  for (const raw of [title, ...alts]) {
    const t = cleanAltTitle(raw);
    if (!t) continue;
    add(t);
    const base = stripSeasonSuffix(t);
    if (base && base !== t) add(base);
  }
  return out.slice(0, 6);
}

/** 查询语言：含中文用 zh-CN，其余（原名/别名多为英文）用 en-US */
export function queryLangFor(q) {
  return /[\u4e00-\u9fff]/.test(String(q || "")) ? "zh" : "en";
}

/**
 * 多查询变体匹配：按 buildQueryVariants 依次检索，命中强匹配（标题精确）即停；
 * 未命中则继续尝试下一个别名/去季名版本。search 为 (query, lang) => Promise<suggestions>。
 */
export async function findBestMatch(entry, search) {
  const variants = buildQueryVariants(entry);
  let best = null;
  let bestScore = 0;
  for (const q of variants) {
    let suggestions = [];
    try {
      suggestions = await search(q, queryLangFor(q));
    } catch (_) {
      suggestions = [];
    }
    const cand = pickBestSuggestion(entry, suggestions, q);
    if (!cand) continue;
    const sc = scoreSuggestion(entry, cand, q);
    if (sc > bestScore) {
      best = cand;
      bestScore = sc;
    }
    if (sc >= 100) break; // 标题精确命中，无需再试别名
  }
  return best;
}

/** 从 TMDB 搜索建议里挑最匹配的一条（低于阈值视为未匹配） */
export function pickBestSuggestion(entry, suggestions, query) {
  let best = null;
  let bestScore = 0;
  for (const s of Array.isArray(suggestions) ? suggestions : []) {
    if (!s || !s.tmdbId) continue;
    const sc = scoreSuggestion(entry, s, query);
    if (sc > bestScore) {
      best = s;
      bestScore = sc;
    }
  }
  return bestScore >= 60 ? best : null;
}

export function kindFromSuggestion(s, detail) {
  const label = `${(s && s.type) || ""} ${(detail && detail.type) || ""}`;
  return /剧集|TV/i.test(label) ? "tv" : "movie";
}

/** 组装收藏条目（字段与 IntelCards.makeEntry 对齐，确保收藏分组 / 卡片正常显示） */
export function buildFavoriteEntry({ suggestion, detail, entry } = {}) {
  const tmdbId = (suggestion && suggestion.tmdbId) || (detail && detail.tmdbId);
  if (!tmdbId) return null;
  const title = (detail && detail.title) || (suggestion && suggestion.title) || (entry && entry.title) || "";
  if (!title) return null;
  const originalTitle = (detail && detail.originalTitle) || (suggestion && suggestion.originalTitle) || "";
  const rawYear = (detail && detail.year) || (suggestion && suggestion.year) || (entry && entry.year) || "";
  const year = String(rawYear || "").slice(0, 4);
  const poster = (detail && detail.poster) || "";
  return {
    id: `tmdb:${tmdbId}`,
    type: kindFromSuggestion(suggestion, detail),
    title,
    ...(originalTitle && originalTitle !== title ? { titleEn: originalTitle } : {}),
    ...(year ? { year } : {}),
    ...(poster ? { poster } : {}),
    source: "kims-video",
    tmdbId,
  };
}

/* ── 已存链接（localStorage 里保存用户自己的豆瓣片单链接，方便下次一键填入）── */
export const MAX_SAVED_LINKS = 5;

export function doubanLinkId(link) {
  if (!link || !link.uid) return "";
  return `${link.uid}|${link.status || "wish"}`;
}

export function doubanLinkUrl(link) {
  if (!link || !link.uid) return "";
  return `https://movie.douban.com/people/${link.uid}/${link.status || "wish"}`;
}

export function doubanStatusLabel(status, zh = true) {
  if (status === "collect") return zh ? "看过" : "Watched";
  if (status === "do") return zh ? "在看" : "Watching";
  return zh ? "想看" : "Want to watch";
}

/** 新增/更新已存链接：最新的排最前，按 uid+status 去重，最多保留 MAX_SAVED_LINKS 条 */
export function upsertSavedLink(list, link, now = Date.now()) {
  const id = doubanLinkId(link);
  if (!id) return Array.isArray(list) ? list : [];
  const rest = (Array.isArray(list) ? list : []).filter((x) => doubanLinkId(x) !== id);
  return [{ uid: link.uid, status: link.status || "wish", savedAt: now }, ...rest].slice(0, MAX_SAVED_LINKS);
}

export function removeSavedLink(list, id) {
  return (Array.isArray(list) ? list : []).filter((x) => doubanLinkId(x) !== id);
}

/**
 * 读取完整豆瓣片单：第一段拿总数与步长（worker 每段最多 4 页 / 60 条，返回 nextStart），
 * 其余各段按 step 并发 2 路读取后按顺序合并去重，直到 total / maxItems；中途某段失败则跳过该段
 * （第一段失败才抛出）。onProgress({done,total}) 用于展示进度。
 */
export async function readAllDoubanWish(fetchPage, { maxItems = MAX_WISH_ITEMS, onProgress } = {}) {
  const items = [];
  const seen = new Set();
  let total = null;
  let totalPages = null;
  let truncated = false;
  const collect = (res) => {
    const batch = Array.isArray(res && res.items) ? res.items : [];
    for (const it of batch) {
      if (!it || !it.title) continue;
      const key = it.doubanId ? `d:${it.doubanId}` : `t:${it.title}|${it.year || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(it);
      if (items.length >= maxItems) {
        truncated = true;
        break;
      }
    }
    if (typeof onProgress === "function") {
      onProgress({ done: items.length, total: total != null ? Math.max(total, items.length) : items.length });
    }
  };

  const first = await fetchPage(0); // 第一段失败直接抛出（交给调用方提示错误）
  total = first && typeof first.total === "number" ? first.total : null;
  totalPages = first && typeof first.totalPages === "number" ? first.totalPages : null;
  collect(first);
  if (truncated) return { items, total, totalPages, truncated };

  const step = first && first.nextStart;
  if (step == null || !(step > 0)) return { items, total, totalPages, truncated };
  const limit =
    total != null
      ? Math.min(total, maxItems)
      : totalPages != null
        ? Math.min(totalPages * 15, maxItems)
        : step;
  const starts = [];
  for (let s = step; s < limit && starts.length < 40; s += step) starts.push(s);
  // 后续各段并发 2 路（对豆瓣更温和，302 条片单约 3 批完成），合并时按 start 顺序
  const rest = await mapLimit(starts, 2, (s) => fetchPage(s));
  for (const res of rest) {
    if (!res) continue;
    collect(res);
    if (truncated) break;
  }
  return { items, total, totalPages, truncated };
}

/** 受限并发：按顺序返回结果；单个任务抛错时该位置返回 null */
export async function mapLimit(items, limit, worker) {
  const list = Array.from(items || []);
  const results = new Array(list.length);
  let next = 0;
  const run = async () => {
    while (next < list.length) {
      const i = next;
      next += 1;
      try {
        results[i] = await worker(list[i], i);
      } catch (_) {
        results[i] = null;
      }
    }
  };
  const n = Math.max(1, Math.min(limit || 1, list.length));
  await Promise.all(Array.from({ length: n }, run));
  return results;
}
