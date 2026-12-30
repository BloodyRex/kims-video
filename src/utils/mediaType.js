/**
 * mediaType.js — AI 推荐条目里的类型标签（"电影"/"剧集"/"Movie"/"TV Series"…）
 * 转成 TMDB 的媒体类型。TMDB 的 movie 与 tv 是两套 id 空间，同一数字 id 两边
 * 都可能存在（无敌少侠 tv 95557 / movie 95557 = The Music Box Kid），按 tmdbId
 * 取详情必须同时带对类型，否则会显示成另一部作品。
 */

export function detailKindOfTypeLabel(label) {
  const s = String(label || "");
  if (/剧集|电视剧|连续剧|剧集版|迷你剧|动画剧/.test(s)) return "tv";
  if (/电影|短片|剧场版|Movie|Film/i.test(s)) return "movie";
  return /tv\s*series|\btv\b|series/i.test(s) ? "tv" : "movie";
}

/** 详情页深链要带的类型后缀（只有 tv 需要写出来） */
export function typeQuerySuffix(kind) {
  return kind === "tv" ? "&type=tv" : "";
}

const normTitle = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** 两个片名是否"像同一部"（规范化后互相包含，或长度比 ≥0.6 的前缀关系） */
export function titlesLikelySame(a, b) {
  const x = normTitle(a);
  const y = normTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.includes(y) || y.includes(x)) return true;
  const shorter = x.length <= y.length ? x : y;
  const longer = x.length <= y.length ? y : x;
  return longer.startsWith(shorter) && shorter.length / longer.length >= 0.6;
}
