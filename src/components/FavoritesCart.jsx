import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale } from "../i18n";
import { Icons } from "./Icons";
import DetailOverlay from "./DetailOverlay";
import { lazy, Suspense } from "react";
const FavoriteDetailModal = lazy(() => import("./FavoriteDetailModal"));
import { FavoriteCard } from "./MyDataPanel";
import { posterProxy } from "../utils/url";
import { detailShareAttrs } from "../utils/detailShare";
import { FAV_GROUPS, groupFavorites, groupIcon } from "../utils/favoriteGroups";
import { loadFavCartView, saveFavCartView, loadFavGroupOpen, saveFavGroupOpen } from "../utils/favPrefs";
import useBackClose from "../hooks/useBackClose";
import {
  listFavorites,
  removeFavorite,
  setFavoriteStatus,
  subscribe,
} from "../utils/personalStore";

/* ── 右侧悬浮按钮：我的收藏（购物车） ──────────────────────────────────
   Rex 2026-12-29：无论哪个页面都显示、可点击；hover 效果与语言切换按钮同款
   （bg-black + text #ff00ff）。 */
export function FavoritesCartButton({ locale, onClick, open = false }) {
  const { t } = useLocale();
  const label = t("cart.button");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={open ? "true" : "false"}
      title={label}
      data-fav-cart-button="true"
      className="w-7 h-7 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none"
    >
      <Icons.ShoppingCart className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
    </button>
  );
}

/* ── 小图模式卡片 ── */
function MiniFavCard({ fav, onOpen, locale }) {
  const poster = posterProxy(fav.poster || "");
  return (
    <button
      type="button"
      onClick={onOpen}
      title={fav.title || "—"}
      aria-label={fav.title || "—"}
      className="block w-full text-left border-2 border-black bg-[#111] shadow-[2px_2px_0_0_#ffff00] hover:translate-y-0.5 hover:shadow-[1px_1px_0_0_#ffff00] transition-all"
    >
      <div className="relative w-full aspect-[2/3] overflow-hidden bg-[#1a1a1a]">
        {poster ? (
          <img src={poster} alt={fav.title || ""} loading="lazy" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[#ffff00]">
            <Icons.Film className="w-4 h-4" />
          </div>
        )}
      </div>
      <div className="px-1 py-0.5 text-[8px] sm:text-[9px] font-bold text-white truncate leading-tight">
        {fav.title || "—"}
      </div>
    </button>
  );
}

const GroupBar = ({ open, onToggle, icon, label, count, countText }) => (
  <button
    type="button"
    aria-expanded={open ? "true" : "false"}
    onClick={onToggle}
    className="w-full flex items-center justify-between gap-2 border-2 border-[#ffff00]/70 bg-black text-white px-2 py-1.5 mb-2 hover:bg-[#ffff00]/10 transition-colors"
  >
    <span className="flex items-center gap-2 text-xs sm:text-sm font-black tracking-wider pixel-font">
      <span className={`inline-flex transition-transform ${open ? "rotate-90" : ""}`}>
        <Icons.ChevronRight className="w-4 h-4" />
      </span>
      {icon}
      <span className="inline text-white">{label}</span>
    </span>
    <span className="text-[10px] sm:text-xs font-black text-[#00ffff] bg-black border-2 border-[#00ffff] px-2 py-0.5 whitespace-nowrap">
      {countText ?? count}
    </span>
  </button>
);

/**
 * 我的收藏 · 购物车面板（Rex 2026-12-29）
 *  - 采用卡片详情页的外框与 UI：DetailOverlay + 品红描边黑条 + 白卡（黄硬阴影）；
 *  - 按 想看/想听 × 电影/剧集/音乐 6 个细分折叠分组显示全部收藏；
 *  - 大图 / 小图 两种视图可切换（大图=首页「我收藏的卡片」同款排版）；
 *  - 手机端返回手势 / ESC / 点遮罩 / X 都能关闭（DetailOverlay → useBackClose）；
 *  - 白卡根部带 detailShareAttrs → 设为当前分享对象（分享按钮会分享收藏页 + 卡片图片同款导出）。
 */
export default function FavoritesCartOverlay({ locale, onClose }) {
  const { t } = useLocale();
  const zh = locale === "zh";
  const [favs, setFavs] = useState([]);
  const [ready, setReady] = useState(false);
  const [view, setViewState] = useState(() => loadFavCartView()); // 默认小图模式，记住用户选择
  const setView = useCallback((v) => {
    setViewState(v);
    saveFavCartView(v);
  }, []);
  const [openGroups, setOpenGroupsState] = useState(() => loadFavGroupOpen());
  const toggleGroup = useCallback((key) => {
    setOpenGroupsState((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveFavGroupOpen(next);
      return next;
    });
  }, []);
  const [detailFav, setDetailFav] = useState(null);
  useBackClose(!!detailFav, () => setDetailFav(null));

  const load = useCallback(async () => {
    try {
      const list = await listFavorites();
      setFavs(list || []);
    } catch (_) {
      setFavs([]);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    load();
    const un = subscribe(() => load());
    return typeof un === "function" ? un : undefined;
  }, [load]);

  const byGroup = useMemo(() => groupFavorites(favs), [favs]);
  const wantCount = favs.filter((f) => f.status === "want").length;
  const likeCount = favs.length - wantCount;
  const firstPoster = (favs.find((f) => f.poster || f.cover) || {}).poster || (favs.find((f) => f.poster || f.cover) || {}).cover || "";
  const shareTitle = zh ? `我的收藏（${favs.length} 张）` : `My Favorites (${favs.length})`;
  const shareDesc = zh
    ? `共 ${favs.length} 张：想看/想听 ${wantCount} · 喜欢 ${likeCount}`
    : `${favs.length} saved: want/listen ${wantCount} · liked ${likeCount}`;

  return (
    <>
      <DetailOverlay onClose={onClose}>
        <div className={zh ? "" : "locale-en"}>
          {/* 顶部条 —— 与作品详情页同款 */}
          <div className="sticky top-0 z-30 flex items-center justify-between bg-black border-4 border-[#ff00ff] px-4 sm:px-6 py-3 mb-6 shadow-[6px_6px_0_0_#ff00ff]">
            <span className="font-black pixel-font text-[#ff00ff] text-xs sm:text-sm flex-shrink-0">
              {t("cart.title")}
            </span>
            <button
              onClick={onClose}
              aria-label={t("cart.close")}
              className="w-9 h-9 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center font-black text-sm sm:text-xs hover:bg-black hover:text-[#ff00ff] transition-colors pixel-font flex-shrink-0"
            >
              X
            </button>
          </div>

          {/* 白卡 —— 卡片详情页同款外框，同时是分享对象 */}
          <div
            {...detailShareAttrs({
              locale,
              title: shareTitle,
              typeLabel: zh ? "收藏" : "FAVORITES",
              summary: shareDesc,
              image: firstPoster ? posterProxy(firstPoster) : "",
            })}
            className="bg-white border-8 max-sm:border-4 border-black p-6 max-sm:p-4 md:p-8 shadow-[16px_16px_0_0_#ffff00] max-sm:shadow-[8px_8px_0_0_#ffff00]"
          >
            {/* 标题行 */}
            <div className="flex flex-wrap items-baseline gap-3 mb-4 bg-black p-3 border-2 border-[#00ffff]">
              <h2 className="text-2xl sm:text-3xl font-black text-white">{t("cart.title")}</h2>
              <span className="bg-[#ff00ff] text-white px-2 py-1 font-black pixel-font text-xs border-2 border-white ml-auto leading-none">
                {t("cart.count", { n: favs.length })}
              </span>
            </div>

            {/* 视图切换：大图 / 小图 */}
            <div className="flex flex-wrap items-center gap-2 mb-5" data-capture-hide>
              <span className="text-[11px] sm:text-xs text-gray-500 font-bold">
                {zh ? "视图" : "VIEW"}
              </span>
              {[
                ["large", t("cart.view.large"), zh ? "大图模式（首页同款排版）" : "Large cards (same as home)"],
                ["small", t("cart.view.small"), zh ? "小图模式" : "Small thumbnails"],
              ].map(([key, label, tip]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  title={tip}
                  aria-pressed={view === key ? "true" : "false"}
                  className={`px-2.5 py-1 text-[10px] sm:text-xs font-black pixel-font uppercase border-2 border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all ${
                    view === key ? "bg-[#ffff00] text-black" : "bg-white text-black hover:bg-gray-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {!ready ? (
              <div className="py-10 flex justify-center text-[#ffff00]">
                <span className="inline-block animate-spin">
                  <Icons.Loader2 className="w-6 h-6 text-black" />
                </span>
              </div>
            ) : favs.length === 0 ? (
              <p className="py-10 text-center text-xs sm:text-sm text-gray-500 font-bold">{t("cart.empty")}</p>
            ) : (
              <div className="space-y-4">
                {FAV_GROUPS.filter((g) => (byGroup[g.key] || []).length > 0).map((g) => {
                  const list = byGroup[g.key] || [];
                  const open = !!openGroups[g.key];
                  const gi = groupIcon(g);
                  return (
                    <div key={g.key} data-capture-hide={open ? undefined : "true"}>
                      <GroupBar
                        open={open}
                        onToggle={() => toggleGroup(g.key)}
                        icon={gi === "heart"
                          ? <Icons.Heart className="w-4 h-4" style={{ fill: "#ff00ff", stroke: "#ff00ff", strokeWidth: 2 }} />
                          : gi === "music"
                            ? <Icons.Music className="w-4 h-4 text-[#00ffff]" />
                            : <Icons.Star className="w-4 h-4" style={{ fill: "#ffd700", stroke: "#ffd700", strokeWidth: 2 }} />}
                        label={t(g.labelKey)}
                        countText={t("panel.favs.count", { n: list.length })}
                      />
                      {open && (list.length === 0 ? (
                        <p className="py-3 text-center text-[11px] text-gray-400 font-bold">{t("panel.favs.group.empty")}</p>
                      ) : view === "large" ? (
                        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2 sm:gap-3">
                          {list.map((f) => (
                            <FavoriteCard
                              key={f.id}
                              fav={f}
                              removeLabel={t("panel.favs.remove")}
                              moveLabel={f.status === "want" ? t("fav.moveTo.like") : t("fav.moveTo.want")}
                              onOpen={() => setDetailFav(f)}
                              onRemove={(id) => removeFavorite(id)}
                              onMove={() => setFavoriteStatus(f, f.status === "want" ? "like" : "want")}
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-1.5 sm:gap-2">
                          {list.map((f) => (
                            <MiniFavCard key={f.id} fav={f} locale={locale} onOpen={() => setDetailFav(f)} />
                          ))}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部关闭按钮 —— 与详情页「← 返回」同款 */}
          <div className="flex justify-center gap-4 pt-6 pb-8 pb-safe">
            <button
              onClick={onClose}
              className="flex items-center text-white bg-black border-4 border-[#00ffff] px-6 py-3 uppercase font-bold hover:bg-[#00ffff] hover:text-black transition-colors pixel-font text-sm shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none"
            >
              {zh ? "← 关闭" : "← CLOSE"}
            </button>
          </div>
        </div>
      </DetailOverlay>

      {/* 收藏卡片详情（在白卡之上，关闭后回到购物车）；音乐作品走音乐墙同款详情 */}
      {detailFav && (
        <Suspense fallback={null}>
          <FavoriteDetailModal
            fav={detailFav}
            locale={locale}
            onClose={() => setDetailFav(null)}
            zClass="z-[53]"
          />
        </Suspense>
      )}
    </>
  );
}
