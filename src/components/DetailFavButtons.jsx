import React, { useEffect, useRef, useState } from "react";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { listFavorites, setFavoriteStatus, removeFavorite } from "../utils/personalStore";
import { flyToCart } from "../utils/favFly";

/**
 * 详情页「想看 / 喜欢」按钮组（Rex 2026-12-29 改版）。
 *
 * 位置：不做独立新增区块——直接放进各详情页已有的底部操作按钮行（图标按钮右侧的
 * 空白处，ml-auto 靠右），与 Trailer/IMDb/TMDB/平台按钮同一行；正文再长也不会
 * 挤压它，也不改变现有白卡尺寸。尺寸与那一行 40px 图标按钮一致（h-10 / sm:h-12）。
 * 风格：8-bit 硬阴影 + 轻微倾斜 + 粗黑边 + 像素字体。音乐类作品（isMusic）
 * 把「想看」写成「想听」。
 *
 * 状态复用 personalStore 两态收藏（want / like 互斥）：点未选中的按钮 → 设为该
 * 状态；点已选中的按钮 → 取消收藏。
 */
export default function DetailFavButtons({ entry, isMusic = false, locale, className = "" }) {
  const zh = locale === "zh";
  const [status, setStatus] = useState(null); // null | "want" | "like"
  const wantRef = useRef(null);
  const likeRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const favs = await listFavorites();
        const hit = favs.find((f) => f.id === entry?.id);
        if (!cancelled) setStatus(hit ? (hit.status === "want" ? "want" : "like") : null);
      } catch (_) {}
    })();
    return () => { cancelled = true; };
  }, [entry?.id]);

  const choose = async (next) => {
    if (!entry?.id) return;
    if (status === next) {
      await removeFavorite(entry.id);
      setStatus(null);
      return;
    }
    const res = await setFavoriteStatus(entry, next);
    setStatus(res || null);
    if (res) flyToCart(next === "want" ? wantRef.current : likeRef.current, { kind: next });
  };

  const wantLabel = isMusic ? (zh ? "想听" : "WANT TO LISTEN") : (zh ? "想看" : "WANT TO WATCH");
  const likeLabel = zh ? "喜欢" : "LIKE";

  // 像素字体直接写在行内：App.css 的 locale-en 规则会把 .pixel-font 统一压到
  // 0.45–0.55rem，这里按钮文字要跟同行图标按钮（text-xs sm:text-sm）同档。
  const pixel = { fontFamily: "'Press Start 2P', 'Courier New', Courier, system-ui, sans-serif" };

  const base =
    "flex items-center justify-center gap-1.5 border-4 border-black flex-shrink-0 " +
    "h-10 px-3 sm:px-4 leading-none font-black uppercase cursor-pointer select-none " +
    "shadow-[4px_4px_0_0_#000] hover:-translate-y-0.5 hover:shadow-[6px_6px_0_0_#000] " +
    "active:translate-y-1 active:shadow-none transition-all";

  const wantCls = status === "want"
    ? "bg-[#ffd700] text-black -rotate-2"
    : "bg-white text-black -rotate-2 opacity-90 hover:opacity-100 hover:bg-[#fff3b0]";
  const likeCls = status === "like"
    ? "bg-[#ff00ff] text-white rotate-2"
    : "bg-white text-black rotate-2 opacity-90 hover:opacity-100 hover:bg-[#ffe3ff]";

  const iconCls = "w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0";
  const textCls = "text-[10px] sm:text-[13px] tracking-wide whitespace-nowrap";

  return (
    <div className={`inline-flex items-center gap-2 sm:gap-3 ${className}`}>
      <button
        ref={wantRef}
        type="button"
        onClick={() => choose("want")}
        aria-pressed={status === "want" ? "true" : "false"}
        title={wantLabel}
        className={`${base} ${wantCls}`}
      >
        <Icons.Star
          className={iconCls}
          style={status === "want"
            ? { fill: "#000", stroke: "#000", strokeWidth: 1.6 }
            : { fill: "none", stroke: "#000", strokeWidth: 2 }}
        />
        <span className={textCls} style={pixel}>{wantLabel}</span>
      </button>

      <button
        ref={likeRef}
        type="button"
        onClick={() => choose("like")}
        aria-pressed={status === "like" ? "true" : "false"}
        title={likeLabel}
        className={`${base} ${likeCls}`}
      >
        <Icons.Heart
          className={iconCls}
          style={status === "like"
            ? { fill: "#fff", stroke: "#fff", strokeWidth: 1.6 }
            : { fill: "none", stroke: "#000", strokeWidth: 2 }}
        />
        <span className={textCls} style={pixel}>{likeLabel}</span>
      </button>
    </div>
  );
}
