/**
 * 收藏卡片细分（Rex 2026-12-29）：两态（想看/想听、喜欢）× 三类（电影、剧集、音乐）。
 * 分类依据是收藏条目保存时写入的 `type`（makeEntry 的第二个参数）：
 *   - 影视墙 / 周情报电影 / AI 推荐 → "movie"
 *   - 剧集墙 / 周情报剧集 → "tv"
 *   - 音乐墙 / 周情报音乐 → "album"（旧数据可能写 "music"）
 * 没有 type 的旧记录一律按电影处理（早年的收藏基本都是电影）。
 */
export const FAV_KINDS = ["movie", "tv", "music"];

export function favoriteKind(fav) {
  const t = String((fav && fav.type) || "").toLowerCase();
  if (t === "album" || t === "music" || (fav && fav.mbid)) return "music";
  if (t === "tv") return "tv";
  return "movie";
}

/** 6 个细分分组（顺序固定：想看 电影/剧集 → 想听 音乐 → 喜欢 电影/剧集/音乐） */
export const FAV_GROUPS = [
  { key: "want-movie", status: "want", kind: "movie", labelKey: "fav.group.want.movie" },
  { key: "want-tv", status: "want", kind: "tv", labelKey: "fav.group.want.tv" },
  { key: "want-music", status: "want", kind: "music", labelKey: "fav.group.want.music" },
  { key: "like-movie", status: "like", kind: "movie", labelKey: "fav.group.like.movie" },
  { key: "like-tv", status: "like", kind: "tv", labelKey: "fav.group.like.tv" },
  { key: "like-music", status: "like", kind: "music", labelKey: "fav.group.like.music" },
];

/** 按 6 个细分分组把收藏列表分桶，返回 { [groupKey]: fav[] } */
export function groupFavorites(favs) {
  const out = {};
  for (const g of FAV_GROUPS) out[g.key] = [];
  for (const f of favs || []) {
    const status = f.status === "want" ? "want" : "like";
    const kind = favoriteKind(f);
    const key = `${status}-${kind}`;
    if (out[key]) out[key].push(f);
    else out[`${status}-movie`].push(f);
  }
  return out;
}

/** 分组图标语义：想看 = 黄星 / 想听 = 音符 / 喜欢 = 粉心（供列表渲染取样式） */
export function groupIcon(group) {
  if (group.status === "like") return "heart";
  return group.kind === "music" ? "music" : "star";
}
