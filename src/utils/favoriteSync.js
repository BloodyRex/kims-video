import { listFavorites, patchFavorites, getMeta, setMeta } from "./personalStore";
import { favoriteKind } from "./favoriteGroups";

/**
 * 收藏卡片信息同步（Rex 2026-12-29，2026-12-31 扩展）。
 *
 * 背景：电影节影片卡片的片名默认是官方原文（很多是外语），取自 TMDB。等 TMDB
 * 以后补上官方中文译名时，流水线会更新 public/api/festival-films.json；但用户
 * 之前保存的收藏卡片是「保存那一刻的快照」，不会自动变。这里在启动时把信息源
 * 里已经变成中文名的条目同步进收藏（只覆盖非中文→中文这一种升级，不动其它）。
 *
 * 2026-12-31：收藏默认按上映时间倒序（对齐电影墙），旧收藏条目里没有
 * releaseDate，这里顺带从信息源补全 releaseDate / year / poster（只在缺失时补，
 * 不覆盖用户已有字段），下次渲染即可按时间排序。
 *
 * 规则：
 *   - 每人每天最多跑一次（meta key: favSyncDate），失败静默，不阻塞首屏。
 *   - 只处理 tmdb 条目（id = tmdb:<tmdbId>），音乐等其它类型不碰。
 *   - 只有当信息源标题含中文、而收藏里的标题不含中文时才覆盖 title / titleEn。
 */
const HAN = /[\u4e00-\u9fff]/;
const FEEDS = [
  { url: "/api/festival-films.json", kind: "movie", list: (d) => d?.films },
  { url: "/api/wall.json", kind: "movie", list: (d) => d?.movies },
  { url: "/api/tvwall.json", kind: "tv", list: (d) => d?.shows },
];

function todayStr() {
  try {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

async function fetchFeed(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

export async function syncFavoritesFromFeeds({ force = false } = {}) {
  try {
    const today = todayStr();
    if (!force) {
      const last = await getMeta("favSyncDate", "");
      if (last === today) return 0;
    }
    const favs = await listFavorites();
    const tmdbFavs = favs.filter((f) => f && (f.tmdbId != null || /^tmdb:/.test(String(f.id || ""))));
    if (!tmdbFavs.length) {
      await setMeta("favSyncDate", today);
      return 0;
    }
    // 仅当存在缺上映日期的影视收藏时才需要拉取大体积的 wall/tvwall
    const needDate = tmdbFavs.some((f) => favoriteKind(f) !== "music" && !f.releaseDate);
    const feeds = needDate ? FEEDS : [FEEDS[0]];
    const docs = await Promise.all(feeds.map((f) => fetchFeed(f.url)));
    const byKey = new Map();
    feeds.forEach((feed, i) => {
      for (const item of feed.list(docs[i]) || []) {
        if (!item || item.tmdbId == null) continue;
        const key = `${feed.kind}:${item.tmdbId}`;
        if (!byKey.has(key)) byKey.set(key, item);
      }
    });
    const pairs = [];
    for (const fav of tmdbFavs) {
      const tid = String(fav.tmdbId != null ? fav.tmdbId : String(fav.id).replace(/^tmdb:/, ""));
      const kind = favoriteKind(fav) === "tv" ? "tv" : "movie";
      const up = byKey.get(`${kind}:${tid}`);
      if (!up) continue;
      const patch = {};
      // 片名升级：只做 非中文 → 中文
      const favTitle = fav.title || "";
      if (up.title && up.title !== favTitle && HAN.test(up.title) && !HAN.test(favTitle)) {
        patch.title = up.title;
        patch.titleEn = up.titleEn || favTitle;
      }
      // 缺失字段补全（不改用户已保存的值）
      if (!fav.releaseDate) {
        const rd = up.releaseDate || up.latestAirDate || up.seriesFirstAirDate || "";
        if (rd) patch.releaseDate = rd;
      }
      if (!fav.year && up.year) patch.year = up.year;
      if (!fav.poster && up.poster) patch.poster = up.poster;
      if (Object.keys(patch).length) pairs.push([fav.id, patch]);
    }
    const n = pairs.length ? await patchFavorites(pairs) : 0;
    await setMeta("favSyncDate", today);
    return n;
  } catch (_) {
    return 0;
  }
}

export default syncFavoritesFromFeeds;
