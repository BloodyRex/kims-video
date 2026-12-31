/**
 * 豆瓣「想看」导入的纯函数（前端）：
 *  - parseDoubanLink / parseWishText / parseWishInput：识别粘贴的豆瓣想看页链接或片名列表
 *  - pickBestSuggestion / scoreSuggestion：把片名 + 年份匹配到 TMDB 候选
 *  - buildFavoriteEntry：转成站点收藏条目（与 IntelCards.makeEntry 同结构，id = tmdb:<id>）
 *  - mapLimit：受限并发的小工具（匹配 / 拉海报时用）
 * 不保存任何豆瓣个人标识；导入结果只写入本地收藏库（status = "want"）。
 */
export const MAX_WISH_ITEMS = 60;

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
const baseTitle = (s) => normalizeTitleKey(s).replace(SEASON_RE, "");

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
    // 「片名 / 原名」只取第一段
    if (/\s+\/\s+/.test(line)) line = line.split(/\s+\/\s+/)[0].trim();
    line = line.replace(/^[《「『【[]+|[》」』】\]]+$/g, "").trim();
    if (!line || line.length > 80) continue;
    const key = `${normalizeTitleKey(line)}|${year || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title: line, year });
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

/** 单条 TMDB 候选与豆瓣片名的匹配分（0 = 不匹配） */
export function scoreSuggestion(entry, s) {
  if (!entry || !s) return 0;
  const q = normalizeTitleKey(entry.title);
  if (!q) return 0;
  const qBase = baseTitle(entry.title);
  const cands = [s.title, s.originalTitle].map(normalizeTitleKey).filter(Boolean);
  const candsBase = cands.map((c) => c.replace(SEASON_RE, ""));
  let titleScore = 0;
  if (cands.includes(q) || (qBase && candsBase.includes(qBase))) titleScore = 100;
  else if (cands.some((c) => c.includes(q) || q.includes(c)) || (qBase && candsBase.some((c) => c.includes(qBase) || qBase.includes(c)))) titleScore = 60;
  if (!titleScore) return 0;

  const ey = Number(entry.year) || 0;
  const cy = Number(s.year) || 0;
  let yearScore = 0;
  if (ey && cy) {
    const diff = Math.abs(ey - cy);
    if (diff === 0) yearScore = 20;
    else if (diff === 1) yearScore = 10;
    else if (diff === 2) yearScore = -5;
    else yearScore = -50; // 年份差 3 年以上：视为同名不同片，直接压到阈值以下
  }
  return titleScore + yearScore;
}

/** 从 TMDB 搜索建议里挑最匹配的一条（低于阈值视为未匹配） */
export function pickBestSuggestion(entry, suggestions) {
  let best = null;
  let bestScore = 0;
  for (const s of Array.isArray(suggestions) ? suggestions : []) {
    if (!s || !s.tmdbId) continue;
    const sc = scoreSuggestion(entry, s);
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
