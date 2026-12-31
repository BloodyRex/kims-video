import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "../i18n";
import { Icons } from "./Icons";
import { posterProxy } from "../utils/url";
import { listFavorites, setFavoriteStatus } from "../utils/personalStore";
import { fetchMovieSuggestions, fetchMovieByTmdbId } from "../services/api";
import { fetchDoubanWish } from "../services/doubanApi";
import {
  MAX_WISH_ITEMS,
  parseDoubanLink,
  parseWishInput,
  findBestMatch,
  readAllDoubanWish,
  kindFromSuggestion,
  buildFavoriteEntry,
  mapLimit,
  doubanLinkId,
  doubanLinkUrl,
  doubanStatusLabel,
  upsertSavedLink,
  removeSavedLink,
} from "../utils/doubanWish";

const SAVED_LINKS_KEY = "kims:douban:savedLinks:v1";

function loadSavedLinks() {
  try {
    const raw = localStorage.getItem(SAVED_LINKS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => x && x.uid) : [];
  } catch (_) {
    return [];
  }
}

function persistSavedLinks(list) {
  try {
    localStorage.setItem(SAVED_LINKS_KEY, JSON.stringify(list));
  } catch (_) {}
}

/**
 * 豆瓣「想看」导入（2026-12-31，首页「转移数据」弹框内第一区块）
 *
 * 流程：粘贴豆瓣想看页链接（或一行一部片名）→ 解析 → TMDB 匹配 → 勾选预览 → 导入为「想看」。
 * 只读取豆瓣公开页面（经 resources worker 代理）；用户自己的片单链接可主动保存到本机，
 * 下次点已存链接即可填入并解析。导入结果写入本地收藏库（status = "want"），已收藏的跳过。
 */
export default function DoubanWishImport({ onImported, onHelp }) {
  const { t, locale } = useLocale();
  const zh = locale === "zh";
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState(""); // "" | "reading" | "matching" | "importing"
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState(null); // { ok: boolean, text: string }
  const [savedLinks, setSavedLinks] = useState(() => loadSavedLinks());
  const runIdRef = useRef(0);

  const selectable = useMemo(() => rows.filter((r) => r.matched && !r.exists), [rows]);
  const selectedCount = useMemo(() => selectable.filter((r) => r.selected).length, [selectable]);
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;
  const inputLink = useMemo(() => parseDoubanLink(input), [input]);
  const inputLinkId = inputLink ? doubanLinkId(inputLink) : "";
  const inputLinkSaved = !!inputLinkId && savedLinks.some((l) => doubanLinkId(l) === inputLinkId);

  useEffect(() => {
    persistSavedLinks(savedLinks);
  }, [savedLinks]);

  const statusText =
    phase === "reading"
      ? progress.total > 0
        ? t("douban.reading_progress", { done: progress.done, total: progress.total })
        : t("douban.reading")
      : phase === "matching"
        ? t("douban.matching", { done: progress.done, total: progress.total })
        : phase === "importing"
          ? t("douban.importing")
          : "";

  const doParse = async (textOverride) => {
    if (busy) return;
    const rawText = textOverride !== undefined ? textOverride : input;
    const parsed = parseWishInput(rawText);
    if (!parsed) {
      setRows([]);
      setMsg({ ok: false, text: t("douban.err.empty") });
      return;
    }
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    setBusy(true);
    setPhase("reading");
    setMsg(null);
    setRows([]);
    setProgress({ done: 0, total: 0 });

    try {
      let entries = [];
      let truncated = false;

      if (parsed.kind === "link") {
        // 完整片单可能很多页（每页 15 条）：按 worker 返回的 nextStart 游标循环读取，直到读完或到上限
        let read;
        try {
          read = await readAllDoubanWish(
            (start) => fetchDoubanWish(parsed.uid, parsed.status, { start, pages: 4 }),
            {
              maxItems: MAX_WISH_ITEMS,
              onProgress: ({ done, total }) => {
                if (runIdRef.current === runId) setProgress({ done, total });
              },
            }
          );
        } catch (e) {
          const code = String((e && e.message) || "fetch_failed");
          const key = ["blocked", "not_public", "not_found"].includes(code) ? `douban.err.${code}` : "douban.err.fetch_failed";
          if (runIdRef.current === runId) {
            setMsg({ ok: false, text: t(key) });
            setBusy(false);
            setPhase("");
          }
          return;
        }
        truncated = !!read.truncated;
        entries = (Array.isArray(read.items) ? read.items : []).map((it) => ({
          title: String(it.title || "").trim(),
          year: it.year || null,
          altTitles: Array.isArray(it.altTitles) ? it.altTitles : [],
        })).filter((it) => it.title);
      } else {
        entries = parsed.entries;
      }

      if (!entries.length) {
        if (runIdRef.current === runId) {
          setMsg({ ok: false, text: t("douban.err.empty") });
          setBusy(false);
          setPhase("");
        }
        return;
      }
      if (entries.length > MAX_WISH_ITEMS) {
        entries = entries.slice(0, MAX_WISH_ITEMS);
        truncated = true;
      }

      setPhase("matching");
      setProgress({ done: 0, total: entries.length });
      const favs = await listFavorites().catch(() => []);
      const favIds = new Set((favs || []).map((f) => f.id));
      let done = 0;

      const rowsOut = await mapLimit(entries, 10, async (entry, idx) => {
        const base = {
          key: `${entry.title}|${entry.year || ""}|${idx}`,
          sourceTitle: entry.title,
          sourceYear: entry.year || null,
          matched: false,
          exists: false,
          selected: false,
          fav: null,
        };
        let row = base;
        try {
          // 主标题 → 去「第 N 季」→ 豆瓣原名/别名 逐个尝试（中文用 zh-CN、原名用 en-US）
          const best = await findBestMatch(entry, (q, lang) => fetchMovieSuggestions(q, lang));
          if (best) {
            const kind = kindFromSuggestion(best, null);
            const detail = await fetchMovieByTmdbId(best.tmdbId, locale, kind).catch(() => null);
            const fav = buildFavoriteEntry({ suggestion: best, detail, entry });
            if (fav) {
              const exists = favIds.has(fav.id);
              row = { ...base, matched: true, exists, selected: !exists, fav };
            }
          }
        } catch (_) {}
        done += 1;
        if (runIdRef.current === runId) setProgress({ done, total: entries.length });
        return row;
      });

      if (runIdRef.current !== runId) return;
      const clean = rowsOut.filter(Boolean);
      setRows(clean);
      if (!clean.some((r) => r.matched)) {
        setMsg({ ok: false, text: t("douban.err.none_matched") });
      } else if (truncated) {
        setMsg({ ok: true, text: t("douban.limit", { n: MAX_WISH_ITEMS }) });
      }
    } catch (_) {
      if (runIdRef.current === runId) setMsg({ ok: false, text: t("douban.err.fetch_failed") });
    } finally {
      if (runIdRef.current === runId) {
        setBusy(false);
        setPhase("");
      }
    }
  };

  const saveCurrentLink = () => {
    if (!inputLink) return;
    setSavedLinks((prev) => upsertSavedLink(prev, inputLink));
    setMsg({ ok: true, text: t("douban.save_done") });
  };

  const useSavedLink = (link) => {
    if (busy) return;
    const url = doubanLinkUrl(link);
    setInput(url);
    doParse(url);
  };

  const dropSavedLink = (link) => {
    setSavedLinks((prev) => removeSavedLink(prev, doubanLinkId(link)));
  };

  const toggleRow = (key) =>
    setRows((prev) =>
      prev.map((r) => (r.key === key && r.matched && !r.exists ? { ...r, selected: !r.selected } : r))
    );

  const setAll = (val) =>
    setRows((prev) => prev.map((r) => (r.matched && !r.exists ? { ...r, selected: val } : r)));

  const doImport = async () => {
    if (busy) return;
    const picked = rows.filter((r) => r.matched && !r.exists && r.selected && r.fav);
    if (!picked.length) return;
    setBusy(true);
    setPhase("importing");
    setMsg(null);
    try {
      let ok = 0;
      const importedIds = new Set();
      for (const r of picked) {
        const res = await setFavoriteStatus(r.fav, "want");
        if (res) {
          ok += 1;
          importedIds.add(r.fav.id);
        }
      }
      setRows((prev) =>
        prev.map((r) => (r.fav && importedIds.has(r.fav.id) ? { ...r, exists: true, selected: false } : r))
      );
      if (ok) {
        setMsg({ ok: true, text: t("douban.import_done", { n: ok }) });
        if (typeof onImported === "function") onImported();
      } else {
        setMsg({ ok: false, text: t("douban.err.import_failed") });
      }
    } finally {
      setBusy(false);
      setPhase("");
    }
  };

  return (
    <div className="relative border-4 border-[#ffd700] bg-[#111] p-3 sm:p-4">
      {/* 右上角 ? 步骤指引按钮（沿用 AI 推荐页输入框右上角问号样式） */}
      {onHelp && (
        <button
          type="button"
          onClick={onHelp}
          aria-label={t("douban.help.title")}
          title={t("douban.help.title")}
          className="absolute top-2 right-2 w-7 h-7 sm:w-8 sm:h-8 bg-black border-2 border-[#ffff00] text-[#ffff00] flex items-center justify-center hover:bg-[#ffff00] hover:text-black transition-colors z-10 rounded-full pixel-font"
          style={{ fontFamily: "'Press Start 2P', 'Courier New', Courier, monospace", fontSize: "clamp(9px, 2.5vw, 13px)" }}
        >
          ?
        </button>
      )}
      <h4 className="text-sm sm:text-base font-black pixel-font uppercase tracking-wide text-[#ffd700] flex items-center gap-1.5 pr-10">
        <Icons.Star className="w-4 h-4" style={{ fill: "#ffd700", stroke: "#ffd700", strokeWidth: 2 }} />
        {t("douban.title")}
      </h4>
      <p className="text-[11px] sm:text-xs text-gray-300 font-bold mt-1 pr-10">{t("douban.hint")}</p>

      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        rows={1}
        placeholder={t("douban.placeholder")}
        disabled={busy}
        aria-label={t("douban.title")}
        spellCheck={false}
        autoComplete="off"
        className="w-full mt-2 bg-black text-[11px] sm:text-xs font-mono text-white border-2 border-white/40 px-2 py-2 resize-y placeholder:text-gray-500 focus:outline-none focus:border-[#ffd700]"
      />

      {/* 已存链接：点一下填入并解析；✕ 移除 */}
      {savedLinks.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] sm:text-xs font-bold text-gray-400">{t("douban.saved_links")}</span>
          {savedLinks.map((l) => {
            const id = doubanLinkId(l);
            const label = `${l.uid} · ${doubanStatusLabel(l.status, zh)}`;
            return (
              <span key={id} className="inline-flex items-center border-2 border-[#ffd700]/70 bg-black max-w-full">
                <button
                  type="button"
                  onClick={() => useSavedLink(l)}
                  disabled={busy}
                  title={doubanLinkUrl(l)}
                  className="text-[10px] sm:text-xs font-bold text-[#ffd700] px-2 py-0.5 truncate max-w-[11rem] hover:bg-[#ffd700] hover:text-black transition-colors disabled:opacity-40"
                >
                  {label}
                </button>
                <button
                  type="button"
                  onClick={() => dropSavedLink(l)}
                  disabled={busy}
                  aria-label={t("douban.saved_remove")}
                  title={t("douban.saved_remove")}
                  className="text-[10px] text-gray-400 hover:text-[#ff0055] px-1.5 py-0.5 leading-none disabled:opacity-40"
                >
                  ✕
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => doParse()}
          disabled={busy || !input.trim()}
          className="border-2 border-black bg-[#ffd700] text-black px-3 py-1.5 font-black pixel-font uppercase tracking-wider text-[10px] sm:text-xs shadow-[3px_3px_0_0_#ff00ff] hover:translate-y-0.5 hover:shadow-[1px_1px_0_0_#ff00ff] active:translate-y-1 active:shadow-none transition-all disabled:opacity-40"
        >
          {phase === "reading" || phase === "matching" ? t("douban.parsing") : t("douban.parse")}
        </button>
        {inputLink && !inputLinkSaved && (
          <button
            type="button"
            onClick={saveCurrentLink}
            disabled={busy}
            title={t("douban.save_link_hint")}
            className="border-2 border-[#ffd700] bg-black text-[#ffd700] px-2.5 py-1.5 font-bold text-[10px] sm:text-xs hover:bg-[#ffd700] hover:text-black transition-colors disabled:opacity-40"
          >
            ☆ {t("douban.save_link")}
          </button>
        )}
        {inputLink && inputLinkSaved && (
          <span className="text-[10px] sm:text-xs font-bold text-[#00dd00]">✓ {t("douban.link_saved")}</span>
        )}
        {statusText && (
          <span className="text-[11px] sm:text-xs font-bold text-[#00ffff] inline-flex items-center gap-1">
            <Icons.Loader2 className="w-3.5 h-3.5 animate-spin" />
            {statusText}
          </span>
        )}
      </div>

      {msg && !statusText && (
        <p className={`mt-2 text-[11px] sm:text-xs font-bold ${msg.ok ? "text-[#00dd00]" : "text-[#ff0055]"}`}>
          {msg.text}
        </p>
      )}

      {rows.length > 0 && (
        <div className="mt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-white/15 pb-1.5 mb-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAll(!allSelected)}
                disabled={busy || selectable.length === 0}
                className="text-[10px] sm:text-xs font-black text-[#ffd700] border-2 border-[#ffd700]/70 px-2 py-0.5 hover:bg-[#ffd700] hover:text-black transition-colors disabled:opacity-40"
              >
                {allSelected ? t("douban.select_none") : t("douban.select_all")}
              </button>
              <span className="text-[10px] sm:text-xs font-bold text-gray-300">
                {t("douban.selected", { n: selectedCount, total: selectable.length })}
              </span>
            </div>
            <button
              type="button"
              onClick={doImport}
              disabled={busy || selectedCount === 0}
              className="border-2 border-black bg-[#00ffff] text-black px-3 py-1 font-black pixel-font uppercase tracking-wider text-[10px] sm:text-xs shadow-[3px_3px_0_0_#ff00ff] hover:translate-y-0.5 hover:shadow-[1px_1px_0_0_#ff00ff] active:translate-y-1 active:shadow-none transition-all disabled:opacity-40"
            >
              {t("douban.import_btn", { n: selectedCount })}
            </button>
          </div>

          <ul className="max-h-64 overflow-y-auto divide-y divide-white/10 border-2 border-white/15 bg-black">
            {rows.map((r) => {
              const fav = r.fav;
              const title = (fav && fav.title) || r.sourceTitle;
              const year = (fav && fav.year) || (r.sourceYear ? String(r.sourceYear) : "");
              const poster = fav && fav.poster ? posterProxy(fav.poster) : "";
              const kindLabel = fav && fav.type === "tv" ? t("douban.type_tv") : t("douban.type_movie");
              const disabled = !r.matched || r.exists || busy;
              return (
                <li key={r.key} className={`flex items-center gap-2 px-2 py-1.5 ${r.matched ? "" : "opacity-60"}`}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={r.selected ? "true" : "false"}
                    aria-label={title}
                    disabled={disabled}
                    onClick={() => toggleRow(r.key)}
                    className={`shrink-0 w-5 h-5 border-2 flex items-center justify-center text-[10px] font-black leading-none ${
                      r.selected ? "bg-[#ffd700] border-black text-black" : "bg-black border-white/50 text-transparent"
                    } ${disabled ? "opacity-60 cursor-default" : "cursor-pointer"}`}
                  >
                    ✓
                  </button>
                  {poster ? (
                    <img src={poster} alt="" loading="lazy" className="shrink-0 w-8 h-11 object-cover border border-white/25 bg-[#1a1a1a]" />
                  ) : (
                    <span className="shrink-0 w-8 h-11 flex items-center justify-center border border-white/15 bg-[#1a1a1a] text-[#ffd700]">
                      <Icons.Film className="w-4 h-4" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-black text-white truncate">{title}</div>
                    <div className="text-[10px] text-gray-400 font-mono truncate">
                      {[year, r.matched ? kindLabel : ""].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {r.matched && r.exists && (
                    <span className="shrink-0 text-[9px] font-black text-[#00ffff] border border-[#00ffff] px-1.5 py-0.5 whitespace-nowrap">
                      {t("douban.tag_exists")}
                    </span>
                  )}
                  {!r.matched && (
                    <span className="shrink-0 text-[9px] font-black text-gray-400 border border-gray-500 px-1.5 py-0.5 whitespace-nowrap">
                      {t("douban.tag_unmatched")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
