import { FAV_GROUPS } from "./favoriteGroups.js";

/**
 * favPrefs.js — 收藏界面偏好（Rex 2026-12-30）
 *  · 购物车（我的收藏）视图：默认「小图模式」，用户切换后记住；
 *  · 6 个细分分类的折叠状态：购物车与首页「我收藏的卡片」共用同一份偏好，
 *    在一处折叠/展开，另一处（下次打开）保持一致。
 * localStorage 不可用时（隐私模式 / SSR）静默退回默认值，不影响功能。
 */

const KEY_VIEW = "kv_fav_cart_view";
const KEY_GROUPS = "kv_fav_group_open";

export const DEFAULT_FAV_VIEW = "small";

function readStore(key) {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function writeStore(key, value) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch (_) {}
}

export function loadFavCartView() {
  const v = readStore(KEY_VIEW);
  return v === "large" || v === "small" ? v : DEFAULT_FAV_VIEW;
}

export function saveFavCartView(view) {
  writeStore(KEY_VIEW, view === "large" ? "large" : "small");
}

/** 合并"已保存的折叠状态"与默认值（默认全部展开） */
export function mergeGroupOpen(saved) {
  const out = {};
  for (const g of FAV_GROUPS) out[g.key] = true;
  if (saved && typeof saved === "object") {
    for (const g of FAV_GROUPS) {
      if (typeof saved[g.key] === "boolean") out[g.key] = saved[g.key];
    }
  }
  return out;
}

export function loadFavGroupOpen() {
  const raw = readStore(KEY_GROUPS);
  if (!raw) return mergeGroupOpen(null);
  try {
    return mergeGroupOpen(JSON.parse(raw));
  } catch (_) {
    return mergeGroupOpen(null);
  }
}

export function saveFavGroupOpen(map) {
  try {
    const clean = {};
    for (const g of FAV_GROUPS) clean[g.key] = map?.[g.key] !== false;
    writeStore(KEY_GROUPS, JSON.stringify(clean));
  } catch (_) {}
}
