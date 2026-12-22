import React from "react";
import { Icons } from "./Icons";
import { FavoriteButton, makeEntry } from "./IntelCards";

/**
 * Shared "我收藏的卡片" (MyDataPanel FavoriteCard) presentation, reused by
 * Music Wall 音乐发现 categories, Intelligence 总览 categories and the
 * Festivals 今天 categories (Rex 2026-12-22):
 *  · FavStyleCard — dark card, thick black border, yellow hard shadow,
 *    poster (h-28 sm:h-36) + compact white title + mono meta line;
 *  · FavGroup — collapsible group header (chevron rotates, cyan count badge),
 *    expanded by default, click header to fold/unfold;
 *  · FavGrid — 3 / 4 / 6-column responsive grid.
 */
export function FavStyleCard({
  title,
  subtitle,
  cover,
  badge,
  badgeColor = "#ffff00",
  corner,
  cornerColor = "#ffff00",
  icon = "film",
  onClick,
  ariaLabel,
  favoriteItem,
  favoriteType = "movie",
}) {
  return (
    <div className="relative group border-4 border-black bg-[#111] shadow-[4px_4px_0_0_#ffff00] hover:translate-y-0.5 hover:shadow-[3px_3px_0_0_#ffff00] active:translate-y-1 active:shadow-none transition-all">
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel || title || "—"}
        className="block w-full text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffff00]"
      >
        <div className="relative h-28 sm:h-36 w-full overflow-hidden bg-[#1a1a1a]">
          {cover ? (
            <img src={cover} alt={title || ""} loading="lazy" decoding="async" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[#ffff00]">
              {icon === "music" ? <Icons.Music className="w-6 h-6" /> : <Icons.Film className="w-6 h-6" />}
            </div>
          )}
        </div>
        <div className="px-1.5 py-1">
          <div className="text-[10px] sm:text-xs font-bold truncate text-white">{title || "—"}</div>
          <div className="text-[9px] text-gray-200 font-mono truncate">{subtitle || ""}</div>
        </div>
      </button>
      {badge && (
        <span
          className="absolute top-1 left-1 px-1.5 py-0.5 text-[8px] font-black pixel-font uppercase bg-black/85 border-2 border-white leading-none pointer-events-none"
          style={{ color: badgeColor }}
        >
          {badge}
        </span>
      )}
      {corner && (
        <span
          className="absolute top-1 right-1 px-1.5 py-0.5 text-[8px] font-black pixel-font uppercase leading-none border-2 border-black pointer-events-none"
          style={{ backgroundColor: cornerColor, color: "#000" }}
        >
          {corner}
        </span>
      )}
      {/* Favorite — same pattern as wall/intelligence cards (menu opens in a
          portal; this wrapper is a sibling of the card button so starring
          never opens the detail view). MyDataPanel's own FavoriteCard keeps
          its dedicated remove/move controls and does not use this component. */}
      {favoriteItem && (
        <div className="absolute left-1.5 top-[90px] sm:top-[122px] z-20" onClick={(e) => e.stopPropagation()}>
          <FavoriteButton entry={makeEntry(favoriteItem, favoriteType)} size="w-4 h-4" />
        </div>
      )}
    </div>
  );
}

export function FavGroup({ title, countText, open, onToggle, icon, children, className = "" }) {
  // Collapsible group header using the wall "★ 今日电影精选" heading style
  // (black strip / yellow pixel text / yellow border / magenta hard shadow),
  // keeping the FavoriteCard chevron + cyan count badge (Rex 2026-12-22).
  const latinOnly = !/[\u3400-\u9fff]/.test(String(title || ""));
  const sizeCls = latinOnly ? "text-[11px] sm:text-xs" : "text-xs sm:text-sm";
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open ? "true" : "false"}
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 border-2 border-[#ffff00] bg-black text-[#ffff00] px-2 py-1.5 mb-2 shadow-[4px_4px_0_0_#ff00ff] hover:bg-[#ffff00]/10 transition-colors"
      >
        <span className={`flex items-center gap-2 ${sizeCls} font-black pixel-font uppercase tracking-widest`}>
          <span className={`inline-flex transition-transform ${open ? "rotate-90" : ""}`}>
            <Icons.ChevronRight className="w-4 h-4" />
          </span>
          {icon}
          {title}
        </span>
        <span className="text-[10px] sm:text-xs font-black text-[#00ffff] bg-black border-2 border-[#00ffff] px-2 py-0.5 whitespace-nowrap">
          {countText}
        </span>
      </button>
      {open && children}
    </div>
  );
}

export function FavGrid({ children, className = "" }) {
  return (
    <div className={`grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2 sm:gap-3 ${className}`}>
      {children}
    </div>
  );
}
