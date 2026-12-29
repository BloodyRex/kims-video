import { listFavorites, patchFavorites, getMeta, setMeta } from "./personalStore";

/**
 * 收藏卡片标题同步（Rex 2026-12-29）。
 *
 * 背景：电影节影片卡片的片名默认是官方原文（很多是外语），取自 TMDB。等 TMDB
 * 以后补上官方中文译名时，流水线会更新 public/api/festival-films.json；但用户
 * 之前保存的收藏卡片是「保存那一刻的快照」，不会自动变。这里在启动时把信息源
 * 里已经变成中文名的条目同步进收藏（只覆盖非中文→中文这一种升级，不动其它）。
 *
 * 规则：
 *   - 每人每天最多跑一次（meta key: favSyncDate），失败静默，不阻塞首屏。
 *   - 只处理 tmdb 条目（id = tmdb:<tmdbId>），音乐等其它类型不碰。
 *   - 只有当信息源标题含中文、而收藏里的标题不含中文时才覆盖 title / titleEn。
 */
const HAN = /[\u4e00-\u9fff]/;
const FEED = "/api/festival-films.json";

function todayStr() {
  try {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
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
    const res = await fetch(FEED);
    if (!res.ok) return 0;
    const doc = await res.json();
    const byId = new Map();
    for (const f of doc?.films || []) {
      if (f && f.tmdbId != null) byId.set(String(f.tmdbId), f);
    }
    const pairs = [];
    for (const fav of tmdbFavs) {
      const tid = String(fav.tmdbId != null ? fav.tmdbId : String(fav.id).replace(/^tmdb:/, ""));
      const up = byId.get(tid);
      if (!up || !up.title) continue;
      const favTitle = fav.title || "";
      if (up.title === favTitle) continue;
      if (!HAN.test(up.title) || HAN.test(favTitle)) continue; // 只做 非中文 → 中文 的升级
      pairs.push([fav.id, { title: up.title, titleEn: up.titleEn || favTitle }]);
    }
    const n = pairs.length ? await patchFavorites(pairs) : 0;
    await setMeta("favSyncDate", today);
    return n;
  } catch (_) {
    return 0;
  }
}

export default syncFavoritesFromFeeds;
