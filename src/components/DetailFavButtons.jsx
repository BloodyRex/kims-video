import React, { useEffect, useState } from "react";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { listFavorites, setFavoriteStatus, removeFavorite } from "../utils/personalStore";

/**
 * 详情页底部「想看 / 喜欢」大按钮区（Rex 2026-12-29）。
 *
 * 独立的一块空白面板（只放这两个按钮，不与其他内容同一行）——上方标题、标签、
 * 简介排版怎么变长都不会挤压/推移按钮本身。视觉走 8-bit 风格：硬阴影 + 倾斜 +
 * 粗黑描边 + 像素字体。音乐类作品（isMusic）把「想看」写成「想听」。
 *
 * 状态复用 personalStore 的两态收藏（want / like，互斥，同一作品只属一种状态）：
 * 点未选中的按钮 → 设为该状态；点已选中的按钮 → 取消收藏。
 */
export default function DetailFavButtons({ entry, isMusic = false, locale }) {
  const zh = locale === "zh";
  const [status, setStatus] = useState(null); // null | "want" | "like"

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
  };

  const wantLabel = isMusic ? (zh ? "想听" : "WANT TO LISTEN") : (zh ? "想看" : "WANT TO WATCH");
  const likeLabel = zh ? "喜欢" : "LIKE";

  // 像素字体直接写在行内：App.css 的 locale-en 规则会把 .pixel-font 统一压到
  // 0.45–0.55rem，这里按钮要“夸张大”，不能被那条通用规则缩小。
  const pixel = { fontFamily: "'Press Start 2P', 'Courier New', Courier, system-ui, sans-serif" };

  const base =
    "flex items-center justify-center gap-2 sm:gap-4 border-4 border-black " +
    "px-5 sm:px-10 py-4 sm:py-7 leading-none font-black uppercase cursor-pointer select-none " +
    "shadow-[6px_6px_0_0_#000] sm:shadow-[10px_10px_0_0_#000] " +
    "hover:-translate-y-1 hover:shadow-[8px_8px_0_0_#000] sm:hover:shadow-[12px_12px_0_0_#000] " +
    "active:translate-x-1 active:translate-y-1 active:shadow-none transition-all";

  const wantCls = status === "want"
    ? "bg-[#ffd700] text-black -rotate-[4deg] scale-105"
    : "bg-white text-black -rotate-[4deg] opacity-80 hover:opacity-100";
  const likeCls = status === "like"
    ? "bg-[#ff00ff] text-white rotate-[4deg] scale-105"
    : "bg-white text-black rotate-[4deg] opacity-80 hover:opacity-100";

  const iconCls = "w-6 h-6 sm:w-10 sm:h-10 flex-shrink-0";
  const textCls = "text-[11px] sm:text-xl tracking-wider";

  return (
    <section
      aria-label={zh ? "收藏标记" : "Save this title"}
      className="mt-6 bg-white border-8 max-sm:border-4 border-black px-4 sm:px-8 py-8 sm:py-14 shadow-[16px_16px_0_0_#00ffff] max-sm:shadow-[8px_8px_0_0_#00ffff]"
    >
      <div className="flex items-center justify-center gap-6 sm:gap-14 flex-wrap">
        <button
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
    </section>
  );
}
