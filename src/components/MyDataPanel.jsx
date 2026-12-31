import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "../i18n";
import { Icons } from "./Icons";
import { posterProxy } from "../utils/url";
import {
  getStats,
  getDeviceId,
  listRecos,
  listFavorites,
  listSearches,
  removeFavorite,
  setFavoriteStatus,
  deleteReco,
  createMigrationCode,
  importMigrationCode,
  wipeAll,
  subscribe,
} from "../utils/personalStore";
import { createRemoteMigrationCode, fetchRemoteMigrationCode } from "../services/migrationApi";
import { lazy, Suspense } from "react";
const FavoriteDetailModal = lazy(() => import("./FavoriteDetailModal"));
import PixelAvatar from "./PixelAvatar";
import DoubanWishImport from "./DoubanWishImport";
import DoubanWishHelp from "./DoubanWishHelp";
import { siteLevelFromUser, SITE_LEVEL_XP, gameStartForSiteLevel } from "../utils/stylePreference";
import { classifyGenre, categoryToStyle } from "../utils/discoverGenre";
import { FAV_GROUPS, groupFavorites, groupIcon } from "../utils/favoriteGroups";
import { loadFavGroupOpen, saveFavGroupOpen } from "../utils/favPrefs";
import useBackClose from "../hooks/useBackClose";

/**
 * MyDataPanel — 主页（开屏四宫格页）最下方的「我的数据」大框（2026-10-29）
 *
 * 设计口径（Rex）：
 *  - 持久化存储对所有用户默认开启，页面上不再出现开关按钮；
 *  - 不再走 footer 入口，直接内嵌在主页最下方，沿用主页大按钮框的边框 / 硬阴影 / 像素字；
 *  - 顺序固定：我收藏的卡片 → 我的推荐历史 → 像素游戏 → 存储概览 → 一左一右「转移数据 / 清除数据」；
 *  - 转移 = 二选一弹框（生成迁移码 / 粘贴导入），清除 = 确认 + 返回。
 */

function fmtBytes(n) {
  if (!n && n !== 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function fmtTime(ts, locale) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (_) {
    return "";
  }
}

/* 迁移码框（2026-12-31 v2）：生成框与粘贴框共用同一组件与字号算法，保证字体一致。
   - 短码（≤32 字符，10 位云端短码）：按框宽自动放大到占满整行（验证码风格：加粗等宽、居中、
     行高 = 框高实现垂直居中），窗口尺寸变化时用 ResizeObserver 重算；
   - 长码（离线 KV1: blob）：回退紧凑等宽小字，多行左对齐可滚动。 */
function useFitCodeFont(ref, length) {
  const [size, setSize] = useState(28);
  useEffect(() => {
    const el = ref.current;
    if (!el || !length) return undefined;
    const calc = () => {
      const cs = window.getComputedStyle(el);
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const usable = Math.max(60, el.clientWidth - pad - 4);
      // 等宽字符实测步进约 0.6em，取 0.62 留一点字距余量 → 短码基本占满整行
      const next = Math.max(14, Math.min(80, Math.floor(usable / (length * 0.62))));
      setSize(next);
    };
    calc();
    let ro;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(calc);
      ro.observe(el);
    }
    window.addEventListener("resize", calc);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", calc);
    };
  }, [ref, length]);
  return size;
}

function MigrateCodeTextarea({ id, value, onChange, readOnly, placeholder, tone = "cyan", ariaLabel }) {
  const ref = useRef(null);
  const text = String(value || "").trim();
  const isLong = text.length > 32;
  const isShort = text.length > 0 && !isLong;
  const size = useFitCodeFont(ref, isShort ? text.length : 0);
  const toneClass = tone === "yellow" ? "text-[#ffff00] border-white/40" : "text-[#00ffff] border-[#00ffff]";
  const shortBoxClass =
    "h-20 sm:h-28 py-0 px-2 sm:px-3 leading-[76px] sm:leading-[108px] text-center font-black tracking-[0.02em] overflow-hidden";
  const emptyBoxClass =
    "h-20 sm:h-28 py-0 px-2 sm:px-3 leading-[76px] sm:leading-[108px] text-left placeholder:text-[11px] sm:placeholder:text-xs placeholder:text-gray-500 placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:border-[#ffff00]";
  const longBoxClass = "h-24 sm:h-28 p-2 sm:p-3 leading-relaxed break-all text-left text-[10px] sm:text-xs overflow-y-auto";
  return (
    <textarea
      ref={ref}
      id={id}
      value={value}
      onChange={onChange}
      readOnly={readOnly}
      rows={isLong ? 4 : 1}
      placeholder={placeholder}
      aria-label={ariaLabel}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      className={`w-full bg-black border-2 resize-none font-mono ${toneClass} ${
        isShort ? shortBoxClass : isLong ? longBoxClass : emptyBoxClass
      }`}
      style={isShort ? { fontSize: `${size}px` } : undefined}
    />
  );
}

/* 收藏卡片的取消收藏点击处理：先阻断冒泡（否则会连带触发详情弹框），
   再把收藏 id 交给上层。导出成纯函数，方便在无 DOM 环境下断言行为。 */
export function favoriteRemoveHandler(fav, onRemove) {
  return (e) => {
    e.stopPropagation();
    onRemove(fav.id);
  };
}

/* 收藏卡片：可点开的详情按钮 + 平级的取消收藏按钮 + 分类切换按钮（Rex 2026-12-17 简化版）。
   所有按钮必须是详情按钮的兄弟节点 —— 放进详情按钮内部会连带触发详情。
   防误触：点一次 ✕ 只进入待确认态（显示 ✓ / ✕），再点 ✓ 才真正删除。
   左上角图标 = 目标分类（点击即切换）：「想看」组里的卡片显示红心 ♥ → 点了变喜欢；
   「喜欢」组里的卡片显示黄星 ★ → 点了变想看。 */
export function FavoriteCard({ fav, removeLabel, onOpen, onRemove, onMove, moveLabel }) {
  const poster = posterProxy(fav.poster || "");
  const [pending, setPending] = useState(false);
  const isLike = fav.status !== "want"; // 当前状态：喜欢（true）/ 想看（false）
  const targetLabel = moveLabel || (isLike ? "移到想看" : "移到喜欢");

  const handleRemove = () => {
    setPending(false);
    onRemove(fav.id);
  };

  return (
    <div className="relative group border-4 border-black bg-[#111] shadow-[4px_4px_0_0_#ffff00] hover:translate-y-0.5 hover:shadow-[3px_3px_0_0_#ffff00] active:translate-y-1 active:shadow-none transition-all">
      <button
        type="button"
        onClick={onOpen}
        aria-label={fav.title || "—"}
        className="block w-full text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffff00]"
      >
        <div className="relative h-28 sm:h-36 w-full overflow-hidden bg-[#1a1a1a]">
          {poster ? (
            <img src={posterProxy(poster)} alt={fav.title || ""} loading="lazy" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[#ffff00]">
              <Icons.Film className="w-6 h-6" />
            </div>
          )}
        </div>
        <div className="px-1.5 py-1">
          <div className="text-[10px] sm:text-xs font-bold truncate text-white">{fav.title || "—"}</div>
          <div className="text-[9px] text-gray-200 font-mono">{fav.year || ""}</div>
        </div>
      </button>
      {/* 左上角：目标分类图标，点击一键切换（想看 → ♥ 喜欢；喜欢 → ★ 想看） */}
      {onMove && (
        <button
          type="button"
          data-capture-hide
          onClick={(e) => {
            e.stopPropagation();
            onMove();
          }}
          aria-label={targetLabel}
          title={targetLabel}
          className="absolute top-1 left-1 w-6 h-6 bg-black/85 border-2 border-white flex items-center justify-center hover:bg-[#ff00ff] transition-colors"
        >
          {isLike
            ? <Icons.Star className="w-3.5 h-3.5" style={{ fill: "#ffff00", stroke: "#ffff00", strokeWidth: 2 }} />
            : <Icons.Heart className="w-3.5 h-3.5" style={{ fill: "#ff1f4b", stroke: "#ff1f4b", strokeWidth: 2 }} />}
        </button>
      )}
      {!pending ? (
        <button
          type="button"
          data-capture-hide
          onClick={(e) => {
            e.stopPropagation();
            setPending(true);
          }}
          aria-label={removeLabel}
          title={removeLabel}
          className="absolute top-1 right-1 w-6 h-6 bg-black/80 border-2 border-white text-white text-xs font-black leading-none flex items-center justify-center hover:bg-[#ff0055] transition-colors"
        >
          ✕
        </button>
      ) : (
        <div className="absolute top-1 right-1 flex flex-col gap-0.5" data-capture-hide>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleRemove();
            }}
            aria-label={`${removeLabel}?`}
            title={removeLabel}
            className="w-6 h-6 bg-[#ff0055] border-2 border-white text-white text-xs font-black leading-none flex items-center justify-center"
          >
            ✓
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPending(false);
            }}
            aria-label="取消"
            className="w-6 h-6 bg-black/80 border-2 border-gray-500 text-gray-400 text-xs font-black leading-none flex items-center justify-center"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

const PixelSection = ({ icon, title, right, children, borderClass = "border-white/15", collapsible = false, open = true, onToggle }) => {
  const heading = (
    <h4 className="min-w-0 flex items-center gap-2 text-sm sm:text-lg font-black uppercase tracking-wider pixel-font text-white break-words">
      {collapsible && (
        <span className={`inline-flex transition-transform ${open ? "rotate-90" : ""}`}>
          <Icons.ChevronRight className="w-4 h-4" />
        </span>
      )}
      <span className="text-[#ffff00]">{icon}</span>
      {title}
    </h4>
  );
  return (
    <div className="mt-6 first:mt-0">
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open ? "true" : "false"}
          onClick={onToggle}
          className={`flex w-full items-end justify-between gap-3 mb-3 border-b-4 ${borderClass} pb-2 text-left`}
        >
          {heading}
          {right}
        </button>
      ) : (
        <div className={`flex w-full items-end justify-between gap-3 mb-3 border-b-4 ${borderClass} pb-2`}>
          {heading}
          {right}
        </div>
      )}
      {(!collapsible || open) && children}
    </div>
  );
};

const MyDataPanel = () => {
  const { t, locale } = useLocale();
  const zh = locale === "zh";

  const [stats, setStats] = useState(null);
  const [recos, setRecos] = useState([]);
  const [favs, setFavs] = useState([]);
  const [deviceId, setDeviceId] = useState("");
  const [ready, setReady] = useState(false);
  const [expanded, setExpanded] = useState(null);
  // 像素游戏在手机上几乎无法操作 → 手机端不显示（并且不挂载游戏组件）
  const [showPixelGame, setShowPixelGame] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(min-width: 640px)").matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(min-width: 640px)");
    const onChange = () => setShowPixelGame(mq.matches);
    onChange();
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", onChange);
      else if (mq.removeListener) mq.removeListener(onChange);
    };
  }, []);

  const [modal, setModal] = useState(null); // "transfer" | "clear" | null
  const [doubanHelp, setDoubanHelp] = useState(false); // 豆瓣想看导入方框右上角 ? → 豆瓣网页链接步骤指引
  const isTouch = typeof window !== "undefined" && ("ontouchstart" in window || navigator.maxTouchPoints > 0);
  const urlLevel = typeof window !== "undefined" ? Number(new URLSearchParams(window.location.search).get("level")) || null : null;
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [paste, setPaste] = useState("");
  const [msg, setMsg] = useState(null); // { ok:boolean, text:string }
  const [detailFav, setDetailFav] = useState(null);
  // Mobile back gesture / browser Back closes the favorite detail modal.
  useBackClose(!!detailFav, () => setDetailFav(null));
  const [searches, setSearches] = useState([]);
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const load = useCallback(async () => {
    const [s, r, f, d, q] = await Promise.all([
      getStats().catch(() => null),
      listRecos().catch(() => []),
      listFavorites().catch(() => []),
      getDeviceId().catch(() => ""),
      listSearches().catch(() => []),
    ]);
    setStats(s);
    setRecos(r || []);
    setFavs(f || []);
    setDeviceId(d || "");
    setSearches(q || []);
    setReady(true);
  }, []);

  useEffect(() => {
    load();
    const un = subscribe(() => load());
    return typeof un === "function" ? un : undefined;
  }, [load]);

  // 弹框打开时锁滚动 + Esc 关闭（指引弹框开着时 Esc 只关指引）
  useEffect(() => {
    if (!modal) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (doubanHelp) setDoubanHelp(false);
        else setModal(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [modal, doubanHelp]);

  const closeModal = () => {
    setModal(null);
    setDoubanHelp(false);
  };

  const openTransfer = () => {
    setModal("transfer");
    setDoubanHelp(false);
    setMsg(null);
    setCopied(false);
  };
  const openClear = () => {
    setModal("clear");
    setMsg(null);
  };

  const genCode = async () => {
    setBusy(true);
    setMsg(null);
    try {
      // Step 1: build local blob (always needed; remote caller takes this as input)
      const local = await createMigrationCode();
      const localCode = local?.code || "";
      if (!localCode) {
        setMsg({ ok: false, text: t("mydata.migrate.bad_code") });
        return;
      }
      // Step 2: try cloud relay → returns short 10-char token on success
      try {
        const res = await createRemoteMigrationCode(localCode);
        setCode(res?.code || localCode);
        setMsg({ ok: true, text: t("panel.transfer.done_short") });
        return;
      } catch (_) {
        // fall through to local fallback
      }
      // Step 3: fallback — display long offline blob, surface notice
      setCode(localCode);
      setMsg({ ok: false, text: `${t("mydata.migrate.fallback")}。${t("panel.transfer.done_short")}` });
    } catch (_) {
      setMsg({ ok: false, text: t("mydata.migrate.bad_code") });
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
    } catch (_) {
      const ta = document.getElementById("mydata-code-out");
      if (ta) {
        ta.select();
        try {
          document.execCommand("copy");
        } catch (_) {}
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const doImport = async () => {
    if (!paste.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const trimmed = paste.trim();
      // Cloud short token (10 uppercase chars) or mig_ prefix → fetch the real blob first
      const isShortToken = /^[A-Z0-9]{10}$/.test(trimmed) || trimmed.startsWith("mig_");
      const blobToImport = isShortToken ? (await fetchRemoteMigrationCode(trimmed))?.code || trimmed : trimmed;
      const res = await importMigrationCode(blobToImport);
      if (res && res.ok) {
        setMsg({
          ok: true,
          text: t("panel.import.ok", {
            added: res.added || 0,
            updated: res.updated || 0,
            searches: res.searches || 0,
            favorites: res.favorites || 0,
          }),
        });
        setPaste("");
        await load();
      } else {
        setMsg({ ok: false, text: t("mydata.import.fail", { error: (res && res.error) || "invalid" }) });
      }
    } catch (_) {
      setMsg({ ok: false, text: t("mydata.migrate.bad_code") });
    } finally {
      setBusy(false);
    }
  };

  const doWipe = async () => {
    setBusy(true);
    try {
      await wipeAll();
      await load();
      setModal(null);
      setMsg({ ok: true, text: t("panel.clear.done") });
    } catch (_) {
      setMsg({ ok: false, text: t("mydata.migrate.bad_code") });
    } finally {
      setBusy(false);
    }
  };

  const favCount = favs.length;
  const recoCount = recos.length;
  // 收藏两态（Rex 2026-12-17）：想看 / 喜欢（旧数据无 status 时按「喜欢」处理，listFavorites 已兜底）
  // 细分（Rex 2026-12-29）：两态 × 电影/剧集/音乐 = 6 组（音乐状态名用「想听」）
  const favByGroup = useMemo(() => groupFavorites(favs), [favs]);
  // 6 个细分分类的折叠状态与购物车共用同一份偏好（Rex 2026-12-30：记住用户的选择）
  const [openFavGroups, setOpenFavGroupsState] = useState(() => loadFavGroupOpen());
  const toggleFavGroup = (key) =>
    setOpenFavGroupsState((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveFavGroupOpen(next);
      return next;
    });
  // 折叠面板：我收藏的卡片默认展开，其余三个默认折叠（Rex 2026-12-29）
  const [openSections, setOpenSections] = useState({ favs: true, recos: false, game: false, stats: false });
  const toggleSection = (key) => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  // 网站等级（1–10）：由收藏/搜索/推荐历史算出，直接作为游戏内生物的起始等级
  // （Rex 2026-12-17：去掉像素头像风格分析，只保留等级；两种收藏状态都计入）
  const siteLv = useMemo(() => {
    try {
      return siteLevelFromUser({ searches, favorites: favs, recos });
    } catch (e) {
      return { xp: 0, favorites: 0, searches: 0, recos: 0, level: 1, current: 0, need: SITE_LEVEL_XP[1], ratio: 0 };
    }
  }, [searches, favs, recos]);
  const gameLevel = urlLevel ? Math.max(1, Math.min(10, urlLevel)) : siteLv.level;
  // 网站等级 → 游戏开局：10 档压缩到 5 个生物阶段，满级从第 5 阶段满能量开局
  const gameStart = useMemo(() => gameStartForSiteLevel(gameLevel), [gameLevel]);

  const renderFavGrid = (list) => (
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
  );

  return (
    <section
      className="mt-10 mb-6 border-4 border-[#ff00ff] bg-black text-white"
      style={{ boxShadow: "12px 12px 0 0 #00ffff" }}
      aria-label={t("panel.title")}
    >
      {/* 标题条 —— 对齐电影节 banner 区块：品红外框 + 白色主标题(品红硬阴影) + 白色副标题 */}
      <div className="relative px-6 md:px-8 pt-6 md:pt-8 pb-5 md:pb-6 flex flex-col justify-start">
        <div className="flex justify-start items-start">
          <span className="font-mono text-xs px-2 py-1 border border-white/40 bg-black/80 text-white self-start shrink-0">
            SEC.05
          </span>
        </div>
        <div className="min-w-0 mt-[28px]">
          <h3 className="text-[clamp(26px,7.2vw,28px)] sm:text-3xl md:text-4xl font-black uppercase tracking-tight max-sm:tracking-[-0.06em] leading-tight pixel-font text-white drop-shadow-[3px_3px_0_#ff00ff] whitespace-normal break-all">
            {t("panel.title")}
          </h3>
          <h4 className="text-sm md:text-base font-bold text-[#00ffff] mb-3">{t("panel.subtitle")}</h4>
          {/* 原 ? 按钮悬浮提示改为常显备注，位置与电影节 banner 描述一致 */}
          <p className="text-gray-300 text-xs md:text-sm font-medium p-2.5 border-l-4 border-[#ff00ff]">
            {t("panel.desc")}
          </p>
          <div className="w-full border-b-4 border-[#ff00ff]/30 mt-[40px]"></div>
        </div>
      </div>

      <div className="max-sm:px-3 max-sm:pt-1 max-sm:pb-4 sm:px-6 sm:pt-1 sm:pb-6">
        {!ready ? (
          <div className="py-10 flex justify-center text-[#ffff00]">
            <span className="inline-block animate-spin">
              <Icons.Loader2 className="w-6 h-6" />
            </span>
          </div>
        ) : (
          <>
            {/* 1. 我收藏的卡片（可折叠；内部再按 想看/想听 × 电影/剧集/音乐 细分 6 组） */}
            <PixelSection
                icon={<Icons.Star className="w-4 h-4" fill="#ffff00" stroke="#ffff00" />}
                title={t("panel.favs.title")}
                collapsible
                open={openSections.favs}
                onToggle={() => toggleSection("favs")}
                right={
                  <span className="text-[10px] sm:text-xs font-black text-[#00ffff] bg-black border-2 border-[#00ffff] px-2 py-0.5 whitespace-nowrap">
                    {t("panel.favs.count", { n: favCount })}
                  </span>
                }>{favCount === 0 ? (
                  <p className="py-6 text-center text-xs sm:text-sm text-gray-200 font-bold">{t("panel.favs.empty")}</p>
                ) : (
                  <div className="space-y-4">
                    {FAV_GROUPS.filter((g) => (favByGroup[g.key] || []).length > 0).map((g) => {
                      const list = favByGroup[g.key] || [];
                      const open = !!openFavGroups[g.key];
                      const gi = groupIcon(g);
                      return (
                        <div key={g.key}>
                          <button
                            type="button"
                            aria-expanded={open ? "true" : "false"}
                            onClick={() => toggleFavGroup(g.key)}
                            className="w-full flex items-center justify-between gap-2 border-2 border-[#ffff00]/70 bg-black text-white px-2 py-1.5 mb-2 hover:bg-[#ffff00]/10 transition-colors"
                          >
                            <span className="flex items-center gap-2 text-xs sm:text-sm font-black tracking-wider pixel-font">
                              <span className={`inline-flex transition-transform ${open ? "rotate-90" : ""}`}>
                                <Icons.ChevronRight className="w-4 h-4" />
                              </span>
                              {/* 分类固定图标：想看 ★ / 想听 ♪ / 喜欢 ♥；文字在手机端也显示并保持白色 */}
                              {gi === "heart"
                                ? <Icons.Heart className="w-4 h-4" style={{ fill: "#ff00ff", stroke: "#ff00ff", strokeWidth: 2 }} />
                                : gi === "music"
                                  ? <Icons.Music className="w-4 h-4 text-[#00ffff]" />
                                  : <Icons.Star className="w-4 h-4" style={{ fill: "#ffd700", stroke: "#ffd700", strokeWidth: 2 }} />}
                              <span className="inline text-white">{t(g.labelKey)}</span>
                            </span>
                            <span className="text-[10px] sm:text-xs font-black text-[#00ffff] bg-black border-2 border-[#00ffff] px-2 py-0.5 whitespace-nowrap">
                              {t("panel.favs.count", { n: list.length })}
                            </span>
                          </button>
                          {open && (list.length === 0 ? (
                            <p className="py-3 text-center text-[11px] text-gray-300 font-bold">{t("panel.favs.group.empty")}</p>
                          ) : renderFavGrid(list))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </PixelSection>

            {/* 2. 我的推荐历史（可折叠，默认折叠） */}
            <PixelSection
              icon={<Icons.Film className="w-4 h-4" />}
              title={t("panel.recos.title")}
              collapsible
              open={openSections.recos}
              onToggle={() => toggleSection("recos")}
              right={
                <span className="text-[10px] sm:text-xs font-black text-[#00ffff] bg-black border-2 border-[#00ffff] px-2 py-0.5 whitespace-nowrap">
                  {recoCount}
                </span>
              }>{recoCount === 0 ? (
                <p className="py-6 text-center text-xs sm:text-sm text-gray-200 font-bold">{t("panel.recos.empty")}</p>
              ) : (
                <div className="divide-y divide-white/15 max-h-[46vh] overflow-y-auto pr-1">
                  {recos.map((r) => {
                    const picks = (r.payload && r.payload.recommendations) || [];
                    const open = expanded === r.id;
                    return (
                      <div key={r.id} className="py-2">
                        <div className="flex items-start gap-2">
                          <span className="text-[#ff00ff] mt-0.5 shrink-0 text-base leading-none">
                            {(r.payload?.primaryMovie?.type === "tv" || r.payload?.primaryMovie?.mediaType === "tv") ? "📺" : "🎬"}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="font-black text-xs sm:text-base truncate">{r.sourceTitle || "—"}</div>
                            <div className="text-[10px] text-gray-200 font-bold">
                              {[r.sourceYear, t("mydata.recos.count", { n: r.count || picks.length || 0 }), fmtTime(r.updatedAt, locale)]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </div>
                          {picks.length > 0 && (
                            <button
                              onClick={() => setExpanded(open ? null : r.id)}
                              aria-label={open ? t("mydata.recos.collapse") : t("mydata.recos.expand")}
                              className={`shrink-0 text-gray-200 hover:text-[#ffff00] transition-colors ${open ? "rotate-90" : ""}`}
                            >
                              <Icons.ChevronRight className="w-4 h-4" />
                            </button>
                          )}
                          {!pendingDeleteId || pendingDeleteId !== r.id ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setPendingDeleteId(r.id);
                              }}
                              aria-label={t("mydata.recos.delete")}
                              className="shrink-0 text-[#ff0055] hover:text-white text-lg font-black leading-none px-1"
                            >
                              ✕
                            </button>
                          ) : (
                            <div className="shrink-0 flex flex-col gap-0.5">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingDeleteId(null);
                                  deleteReco(r.id);
                                }}
                                aria-label="确认删除"
                                className="w-6 h-6 bg-[#ff0055] border-2 border-white text-white text-sm font-black leading-none flex items-center justify-center"
                              >
                                ✓
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingDeleteId(null);
                                }}
                                aria-label="取消"
                                className="w-6 h-6 bg-black/80 border-2 border-gray-500 text-gray-400 text-xs font-black leading-none flex items-center justify-center"
                              >
                                ✕
                              </button>
                            </div>
                          )}
                        </div>
                        {open && picks.length > 0 && (
                          <div className="mt-2 ml-6 space-y-1">
                            {picks.map((p, i) => (
                              <div key={p && p.id != null ? p.id : i} className="text-[11px] sm:text-xs text-[#00ffff] truncate">
                                {i + 1}. {(p && (p.title || p.name)) || "—"}
                                {p && p.year ? ` (${p.year})` : ""}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </PixelSection>

            {/* 3. 像素游戏（Rex 2026-12-17：下移到存储概览上方；2026-12-22：手机端不显示） */}
            {showPixelGame && (
            <PixelSection
              icon={<Icons.User className="w-4 h-4" />}
              title={t("pixel.avatar.title")}
              collapsible
              open={openSections.game}
              onToggle={() => toggleSection("game")}
              right={
                <span className="text-[10px] sm:text-xs font-black text-[#ffff00] bg-black border-2 border-[#ffff00] px-2 py-0.5 whitespace-nowrap">
                  Lv.{urlLevel ? gameLevel : siteLv.level}
                  {urlLevel
                    ? " · 调试"
                    : siteLv.need
                    ? ` · ${Math.round(siteLv.current)}/${siteLv.need}`
                    : " · MAX"}
                </span>
              }
            >
              <PixelAvatar
                level={gameLevel}
                startStage={gameStart.stage}
                startEnergy={gameStart.energy}
              />
            </PixelSection>
            )}

            {/* 4. 存储概览（可折叠，默认折叠） */}
            <PixelSection
              icon={<Icons.Target className="w-4 h-4" />}
              title={t("mydata.stats.title")}
              collapsible
              open={openSections.stats}
              onToggle={() => toggleSection("stats")}
            ><div className="grid grid-cols-2 gap-3 sm:gap-4">
                <div className="border-4 border-black bg-[#111] p-2 sm:p-3 shadow-[2px_2px_0_0_#00ffff] sm:shadow-[3px_3px_0_0_#00ffff] w-full">
                  <div className="text-xs sm:text-lg font-black text-white">{favCount}</div>
                  <div className="text-[9px] leading-tight sm:text-[10px] pixel-font font-bold text-gray-200">{t("panel.favs.short")}</div>
                </div>
                <div className="border-4 border-black bg-[#111] p-2 sm:p-3 shadow-[2px_2px_0_0_#00ffff] sm:shadow-[3px_3px_0_0_#00ffff] w-full">
                  <div className="text-xs sm:text-lg font-black text-white">{stats?.recoCount ?? recoCount}</div>
                  <div className="text-[9px] leading-tight sm:text-[10px] pixel-font font-bold text-gray-200">{t("mydata.stats.recos")}</div>
                </div>
                <div className="border-4 border-black bg-[#111] p-2 sm:p-3 shadow-[2px_2px_0_0_#00ffff] sm:shadow-[3px_3px_0_0_#00ffff] w-full">
                  <div className="text-[11px] leading-tight sm:text-lg font-black text-white break-words">
                                      {fmtBytes(stats?.usage)}
                    {stats?.quota ? <span className="text-[10px] text-gray-200"> / {fmtBytes(stats.quota)}</span> : null}
                  </div>
                  <div className="text-[9px] leading-tight sm:text-[10px] pixel-font font-bold text-gray-200">{t("mydata.stats.size")}</div>
                </div>
                <div className="border-4 border-black bg-[#111] p-2 sm:p-3 shadow-[2px_2px_0_0_#00ffff] sm:shadow-[3px_3px_0_0_#00ffff] w-full">
                  <div className={`text-xs sm:text-sm font-black ${stats?.persisted ? "text-[#00dd00]" : "text-[#ffff00]"}`}>
                    {stats?.persisted ? t("panel.persist.on") : t("panel.persist.pending")}
                  </div>
                  <div className="text-[9px] leading-tight sm:text-[10px] pixel-font font-bold text-gray-200">{t("panel.persist.label")}</div>
                </div>
              </div>
            </PixelSection>

            {/* 4. 一左一右两个按钮 */}
            <div className="grid grid-cols-2 gap-3 mt-6 sm:gap-4">
              <button
                onClick={openTransfer}
                className="border-4 border-black bg-[#ffff00] text-black px-2 py-2.5 sm:px-3 sm:py-4 font-black pixel-font uppercase tracking-wider text-[11px] sm:text-base shadow-[3px_3px_0_0_#00ffff] sm:shadow-[6px_6px_0_0_#00ffff] hover:translate-y-0.5 hover:shadow-[3px_3px_0_0_#00ffff] active:translate-y-1 active:shadow-none transition-all w-full"
              >
                {t("panel.transfer")}
              </button>
              <button
                onClick={openClear}
                className="border-4 border-black bg-[#ff0055] text-white px-2 py-2.5 sm:px-3 sm:py-4 font-black pixel-font uppercase tracking-wider text-[11px] sm:text-base shadow-[3px_3px_0_0_#ffff00] sm:shadow-[6px_6px_0_0_#ffff00] hover:translate-y-0.5 hover:shadow-[3px_3px_0_0_#ffff00] active:translate-y-1 active:shadow-none transition-all w-full"
              >
                {t("panel.clear")}
              </button>
            </div>

            {msg && !modal && (
              <p className={`mt-3 text-[11px] sm:text-xs font-bold ${msg.ok ? "text-[#00dd00]" : "text-[#ff0055]"}`}>{msg.text}</p>
            )}
          </>
        )}
      </div>

      {/* 转移数据弹框：传送 / 汇入 / 豆瓣想看导入（2026-12-31）
          portal 到 body：避免被 .graffiti-bg 的 isolation 层叠上下文压到右侧悬浮按钮下面 */}
      {modal === "transfer" && typeof document !== "undefined" && createPortal(
        <>
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={t("panel.transfer.title")}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className="w-full max-w-4xl bg-black border-8 border-[#ff00ff] shadow-[12px_12px_0_0_#00ffff] my-6">
            <div className="flex items-center justify-between gap-3 bg-[#ff00ff] border-b-8 border-black px-4 py-2.5">
              <h3 className="text-base sm:text-xl font-black pixel-font uppercase tracking-wider text-white">{t("panel.transfer.title")}</h3>
              <button
                type="button"
                onClick={closeModal}
                aria-label={t("panel.close")}
                className="w-7 h-7 bg-black text-white border-2 border-black font-black leading-none hover:bg-[#ffff00] hover:text-black transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="p-3 sm:p-5">
              {/* 豆瓣「想看」导入（第一位）：粘贴想看页链接（可保存）或片名列表 → 匹配预览 → 导入为想看；
                  方框右上角 ? 打开网页端步骤指引 */}
              <DoubanWishImport onImported={load} onHelp={() => setDoubanHelp(true)} />

              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 左：传送 */}
                <div className="border-4 border-[#ffff00] bg-[#111] p-3 sm:p-4 flex flex-col">
                  <h4 className="text-sm sm:text-base font-black pixel-font uppercase tracking-wide text-[#ffff00]">
                    {t("panel.transfer.send.title")}
                  </h4>
                  <p className="text-[11px] sm:text-xs text-gray-300 font-bold mt-1 mb-3 flex-1">{t("panel.transfer.send.desc")}</p>
                  <button
                    onClick={genCode}
                    disabled={busy}
                    className="w-full border-4 border-black bg-[#ffff00] text-black py-3 sm:py-4 font-black pixel-font uppercase tracking-wider text-xs sm:text-base shadow-[6px_6px_0_0_#00ffff] hover:translate-y-0.5 hover:shadow-[3px_3px_0_0_#00ffff] active:translate-y-1 active:shadow-none transition-all disabled:opacity-50"
                  >
                    {busy ? t("panel.working") : t("mydata.migrate.gen")}
                  </button>
                  {code && (
                    <div className="mt-3">
                      <MigrateCodeTextarea id="mydata-code-out" value={code} readOnly tone="cyan" ariaLabel={t("mydata.migrate.gen")} />
                      <div className="flex items-center justify-between gap-2 mt-2">
                        <span className="text-[9px] text-gray-200 font-mono">
                          {t("mydata.migrate.len", { n: code.length })}
                        </span>
                        <button
                          onClick={copyCode}
                          className="text-[10px] font-black pixel-font uppercase px-3 py-1.5 border-2 border-black bg-[#00ffff] text-black hover:opacity-80 transition-opacity"
                        >
                          {copied ? t("mydata.migrate.copied") : t("mydata.migrate.copy")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 右：汇入 */}
                <div className="border-4 border-[#00ffff] bg-[#111] p-3 sm:p-4 flex flex-col">
                  <h4 className="text-sm sm:text-base font-black pixel-font uppercase tracking-wide text-[#00ffff]">
                    {t("panel.transfer.recv.title")}
                  </h4>
                  <p className="text-[11px] sm:text-xs text-gray-300 font-bold mt-1 mb-3">{t("panel.transfer.recv.desc")}</p>
                  <MigrateCodeTextarea
                    value={paste}
                    onChange={(e) => setPaste(e.target.value)}
                    placeholder={t("mydata.import.paste_ph")}
                    tone="yellow"
                    ariaLabel={t("panel.transfer.recv.title")}
                  />
                  <button
                    onClick={doImport}
                    disabled={busy || !paste.trim()}
                    className="w-full mt-3 border-4 border-black bg-[#00ffff] text-black py-2.5 sm:py-3 font-black pixel-font uppercase tracking-wider text-[11px] sm:text-sm shadow-[4px_4px_0_0_#ff00ff] hover:translate-y-0.5 hover:shadow-[2px_2px_0_0_#ff00ff] active:translate-y-1 active:shadow-none transition-all disabled:opacity-40"
                  >
                    {busy ? t("panel.working") : t("mydata.import.btn")}
                  </button>
                </div>
              </div>

              {msg && (
                <p className={`mt-4 text-[11px] sm:text-xs font-bold ${msg.ok ? "text-[#00dd00]" : "text-[#ff0055]"}`}>{msg.text}</p>
              )}
            </div>
          </div>
        </div>
        {/* 豆瓣网页端步骤指引弹框（豆瓣想看导入方框右上角 ? 打开） */}
        {doubanHelp && <DoubanWishHelp onClose={() => setDoubanHelp(false)} />}
        </>,
        document.body
      )}

      {/* 清除数据弹框：确认 + 返回 */}
      {modal === "clear" && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={t("panel.clear.title")}
          onClick={(e) => {
            if (e.target === e.currentTarget) setModal(null);
          }}
        >
          <div className="w-full max-w-md bg-black border-8 border-[#ff0055] shadow-[12px_12px_0_0_#ffff00]">
            <div className="bg-[#ff0055] border-b-8 border-black px-4 py-2.5">
              <h3 className="text-sm sm:text-lg font-black pixel-font uppercase tracking-wider text-white">{t("panel.clear.title")}</h3>
            </div>
            <div className="p-4">
              <p className="text-[11px] sm:text-sm text-gray-300 font-bold leading-relaxed">{t("panel.clear.desc")}</p>
              <div className="grid grid-cols-2 gap-3 mt-5">
                <button
                  onClick={doWipe}
                  disabled={busy}
                  className="border-4 border-black bg-[#ff0055] text-white py-3 font-black pixel-font uppercase tracking-wider text-[11px] sm:text-sm shadow-[4px_4px_0_0_#ffff00] hover:translate-y-0.5 hover:shadow-[2px_2px_0_0_#ffff00] active:translate-y-1 active:shadow-none transition-all disabled:opacity-50"
                >
                  {busy ? t("panel.working") : t("panel.clear.confirm")}
                </button>
                <button
                  onClick={() => setModal(null)}
                  className="border-4 border-black bg-white text-black py-3 font-black pixel-font uppercase tracking-wider text-[11px] sm:text-sm shadow-[4px_4px_0_0_#00ffff] hover:translate-y-0.5 hover:shadow-[2px_2px_0_0_#00ffff] active:translate-y-1 active:shadow-none transition-all"
                >
                  {t("panel.clear.back")}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 收藏卡片详情弹框；音乐作品走音乐墙同款详情 */}
      {detailFav && (
        <Suspense fallback={null}>
          <FavoriteDetailModal
            fav={detailFav}
            locale={locale}
            onClose={() => setDetailFav(null)}
          />
        </Suspense>
      )}
    </section>
  );
};

export default MyDataPanel;
