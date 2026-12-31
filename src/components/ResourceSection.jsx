import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  checkResources,
  fetchResourceDiagnostics,
  peekResources,
  searchResources,
} from "../services/resourcesApi";
import { formatSize, resourceTagList, TAG_TONE_CLASS } from "../utils/resourceTags";

/**
 * ResourceSection — 详情页里的"下载资源"区块（Phase 1）。
 *
 * 设计要点
 *  - 主动检索：默认只显示按钮；打开详情页只发一次 KV peek（不打外部网关）。
 *  - 默认只显示 1 条推荐资源，其余折叠（「展开其余 N 条」）。
 *  - 分享卡片图片隔离：整块加 `data-capture-hide`，captureDetailImage 会整块删除；
 *    分享文案来自 detailShareAttrs 的显式 props，不含资源信息。
 *  - 音乐/没有 tmdbId 的条目直接不渲染。
 */

const ERROR_TEXT = {
  gateway_unavailable: ["资源来源暂不可用，请稍后再试", "Resource source is unavailable — try again later"],
  budget_exhausted: ["资源来源响应慢，请稍后再试", "Resource source is slow — try again later"],
  timeout: ["资源来源响应慢，请稍后再试", "Resource source is slow — try again later"],
  fetch_failed: ["资源来源暂不可用，请稍后再试", "Resource source is unavailable — try again later"],
  tmdb_unavailable: ["暂时读不到作品资料，请稍后再试", "Could not load title data — try again later"],
  tmdb_not_configured: ["资源服务尚未配置完成", "Resource service is not configured yet"],
};

function errorText(code, zh) {
  const hit = ERROR_TEXT[code];
  if (hit) return zh ? hit[0] : hit[1];
  if (String(code || "").startsWith("http_")) {
    return zh ? "资源来源暂不可用，请稍后再试" : "Resource source is unavailable — try again later";
  }
  return zh ? "检索失败，请稍后再试" : "Search failed — try again later";
}

function formatWhen(iso, zh) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  try {
    return new Date(t).toLocaleString(zh ? "zh-CN" : "en-US", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (_) {
    return "";
  }
}

function originQualityText(o, zh) {
  const parts = [
    `${o.ok}/${o.total}`,
    zh ? `有效率 ${o.okRate == null ? "-" : `${o.okRate}%`}` : `${o.okRate == null ? "-" : `${o.okRate}%`} ok`,
  ];
  if (o.blocked) parts.push(zh ? "已屏蔽" : "blocked");
  else if (o.penalty > 0) parts.push(zh ? `降权 -${o.penalty}` : `penalty -${o.penalty}`);
  return parts.join(" · ");
}

function eventText(e, zh) {
  if (e?.kind === "provider") {
    return zh ? `来源 ${e.provider} 失败：${e.error || "-"}` : `${e.provider} failed: ${e.error || "-"}`;
  }
  if (e?.kind === "search_failed") {
    return zh ? `检索失败：${e.error || "-"}` : `search failed: ${e.error || "-"}`;
  }
  return `${e?.kind || "event"} ${e?.error || ""}`.trim();
}

function ResourceCard({ item, zh, copiedKey, onCopy }) {
  const tags = resourceTagList(item, zh);
  const size = formatSize(item.sizeBytes);
  const key = item.id || item.name;
  const magnet = typeof item.magnet === "string" ? item.magnet : "";
  const link = typeof item.link === "string" ? item.link : "";
  const httpLink = /^https?:\/\//i.test(link) ? link : "";
  const pwd = typeof item.pwd === "string" ? item.pwd : "";
  const copied = (what) => copiedKey === `${key}:${what}`;
  const btn = "px-2.5 py-1.5 border-2 border-black font-black text-[11px] pixel-font transition-colors active:translate-y-0.5";
  return (
    <div className="border-2 border-black bg-[#f7f7f7] p-3 shadow-[3px_3px_0_0_#000]">
      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mb-2">
          {tags.map((t) => (
            <span
              key={t.key}
              className={`text-[10px] font-black px-1.5 py-0.5 border-2 pixel-font leading-none ${TAG_TONE_CLASS[t.tone] || "bg-black text-white border-black"}`}
            >
              {t.label}
            </span>
          ))}
        </div>
      )}
      <div className="text-[11px] sm:text-xs font-bold text-black leading-snug break-all">{item.name}</div>
      <div className="flex flex-wrap items-center gap-2 mt-2">
        {magnet ? (
          <button
            type="button"
            onClick={() => onCopy(magnet, `${key}:magnet`)}
            className={`${btn} bg-black text-[#00ff00] hover:bg-[#00ff00] hover:text-black`}
          >
            {copied("magnet") ? (zh ? "已复制 ✓" : "Copied ✓") : (zh ? "复制磁力" : "Copy magnet")}
          </button>
        ) : link ? (
          <>
            {httpLink && (
              <a
                href={httpLink}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={`${btn} inline-block bg-black text-[#ffff00] hover:bg-[#ffff00] hover:text-black no-underline`}
              >
                {zh ? "打开链接 ↗" : "Open ↗"}
              </a>
            )}
            <button
              type="button"
              onClick={() => onCopy(link, `${key}:link`)}
              className={`${btn} bg-black text-[#00ff00] hover:bg-[#00ff00] hover:text-black`}
            >
              {copied("link") ? (zh ? "已复制 ✓" : "Copied ✓") : (zh ? "复制链接" : "Copy link")}
            </button>
            {pwd && (
              <button
                type="button"
                onClick={() => onCopy(pwd, `${key}:pwd`)}
                className={`${btn} bg-black text-[#00ffff] hover:bg-[#00ffff] hover:text-black`}
              >
                {copied("pwd") ? (zh ? "已复制 ✓" : "Copied ✓") : zh ? `复制提取码 ${pwd}` : `Copy code ${pwd}`}
              </button>
            )}
          </>
        ) : (
          <span className="text-[10px] text-gray-500 font-bold">{zh ? "该条资源未提供可用链接" : "No usable link for this item"}</span>
        )}
        {pwd && magnet && <span className="text-[11px] text-gray-600 font-black pixel-font">{zh ? `提取码 ${pwd}` : `code ${pwd}`}</span>}
        {size && <span className="text-[11px] text-gray-600 font-black pixel-font">{size}</span>}
      </div>
    </div>
  );
}

export default function ResourceSection({ tmdbId, mediaType, season = 0, locale = "zh", className = "" }) {
  const zh = locale !== "en";
  const enabled = !!tmdbId && (mediaType === "movie" || mediaType === "tv");
  const [phase, setPhase] = useState("idle"); // idle | searching | done | error
  const [data, setData] = useState(null);
  const [errorCode, setErrorCode] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [expandedOther, setExpandedOther] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [linkUpdates, setLinkUpdates] = useState({}); // id -> {linkState, linkSummary}（展开时懒校验结果）
  const [checkingLinks, setCheckingLinks] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false); // B：诊断面板
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagData, setDiagData] = useState(null);
  const [diagErr, setDiagErr] = useState("");
  const copiedTimer = useRef(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  // 打开详情页 → 只读 KV peek（不触达外部网关）
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setPhase("idle");
    setData(null);
    setErrorCode("");
    setExpanded(false);
    setExpandedOther(false);
    setLinkUpdates({});
    setDiagOpen(false);
    setDiagData(null);
    setDiagErr("");
    peekResources({ type: mediaType, tmdbId, season })
      .then((res) => {
        if (cancelled || !res || !res.cached) return;
        setData(res);
        setPhase("done");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, mediaType, tmdbId, season]);

  const run = useCallback(
    async (refresh) => {
      if (phase === "searching") return;
      setPhase("searching");
      setErrorCode("");
      try {
        const res = await searchResources({ type: mediaType, tmdbId, season, refresh });
        if (!aliveRef.current) return;
        setData(res);
        setPhase("done");
        setExpanded(false);
        setExpandedOther(false);
        setLinkUpdates({});
        setDiagOpen(false);
        setDiagData(null);
        setDiagErr("");
      } catch (e) {
        if (!aliveRef.current) return;
        setErrorCode(e?.code || "failed");
        setPhase("error");
      }
    },
    [mediaType, tmdbId, season, phase]
  );

  const copyText = useCallback(async (text, key) => {
    if (!text) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (_) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (_) {
        ok = false;
      }
    }
    if (!ok) return;
    setCopiedKey(key);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedKey(""), 1800);
  }, []);

  // 展开「其余 N 条」时，对仍为 unchecked 的网盘条目做懒校验（/resources/check，最多 10 条）
  const runLazyCheck = useCallback(
    async (list) => {
      const ids = (Array.isArray(list) ? list : [])
        .filter(
          (it) =>
            it &&
            it.id &&
            (it.linkState || "unchecked") === "unchecked" &&
            /^https?:\/\//i.test(String(it.link || ""))
        )
        .map((it) => String(it.id))
        .slice(0, 10);
      if (!ids.length) return;
      setCheckingLinks(true);
      try {
        const res = await checkResources({ type: mediaType, tmdbId, season: Number(season) || 0, ids });
        if (!aliveRef.current) return;
        const rows = Array.isArray(res?.results) ? res.results : [];
        if (rows.length) {
          setLinkUpdates((prev) => {
            const next = { ...prev };
            for (const r of rows) {
              if (r && r.id) next[r.id] = { linkState: r.linkState || "unchecked", linkSummary: r.linkSummary || "" };
            }
            return next;
          });
        }
      } catch (_) {
        // 懒校验失败不影响已展示的资源（保持 unchecked，不标失效）
      } finally {
        if (aliveRef.current) setCheckingLinks(false);
      }
    },
    [mediaType, tmdbId, season]
  );

  // B：诊断面板开关（打开时才请求 /resources/diagnostics，只读 KV）
  const toggleDiag = useCallback(async () => {
    if (diagOpen) {
      setDiagOpen(false);
      return;
    }
    setDiagOpen(true);
    setDiagLoading(true);
    setDiagErr("");
    try {
      const res = await fetchResourceDiagnostics({ type: mediaType, tmdbId, season: Number(season) || 0 });
      if (!aliveRef.current) return;
      setDiagData(res);
    } catch (e) {
      if (!aliveRef.current) return;
      setDiagErr(e?.code || e?.message || "failed");
    } finally {
      if (aliveRef.current) setDiagLoading(false);
    }
  }, [diagOpen, mediaType, tmdbId, season]);

  if (!enabled) return null;

  const items = Array.isArray(data?.items) ? data.items : [];
  const otherSeason = Array.isArray(data?.otherSeason) ? data.otherSeason : [];
  // 合并懒校验结果：stateOf 优先取 linkUpdates（本次展开后的校验结果），其次取 Worker 返回的 linkState
  const stateOf = (item) => {
    const upd = item?.id ? linkUpdates[item.id] : null;
    return {
      linkState: upd?.linkState || item?.linkState || "unchecked",
      linkSummary: upd?.linkSummary || item?.linkSummary || "",
    };
  };
  const withLinkState = (item) => (item ? { ...item, ...stateOf(item) } : item);
  const firstItem = items.length ? withLinkState(items[0]) : null;
  const rest = items
    .slice(1)
    .map(withLinkState)
    .filter((it) => it.linkState !== "bad"); // 懒校验确认失效的条目不渲染
  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) runLazyCheck(rest);
  };
  const searching = phase === "searching";
  const hasResult = phase === "done" && !!data;
  const seasonNo = Number(season) || Number(data?.season) || 0;
  const otherSeasons = [...new Set(otherSeason.flatMap((it) => (Array.isArray(it.seasons) ? it.seasons : [])))].sort((a, b) => a - b);
  const seasonsAvailable = Array.isArray(data?.seasonsAvailable) ? data.seasonsAvailable.filter((n) => Number.isFinite(n)) : [];
  const verifiedN = items.filter((x) => stateOf(x).linkState === "ok").length;
  const unknownN = items.filter((x) => stateOf(x).linkState === "unknown").length;

  const buttonLabel = searching
    ? zh ? "检索中…" : "Searching…"
    : phase === "done"
    ? zh ? "⟳ 刷新" : "⟳ Refresh"
    : phase === "error"
    ? zh ? "重试" : "Retry"
    : zh ? "🔍 搜索资源" : "🔍 Find sources";

  const statusLine = (() => {
    if (searching) return zh ? "正在检索下载资源…" : "Searching for sources…";
    if (phase === "error") return errorText(errorCode, zh);
    if (!hasResult) {
      return zh
        ? "点击右侧按钮检索这部作品的下载资源；结果会被缓存，稍后再看无需重复检索。"
        : "Tap the button to look up download sources for this title. Results are cached for later.";
    }
    if (items.length) {
      const when = formatWhen(data.fetchedAt, zh);
      const psN = items.filter((x) => x.provider === "pansou").length;
      const cueN = items.length - psN;
      const badge = psN || cueN ? (zh ? `（PanSou ${psN} · Cue ${cueN}）` : ` (PanSou ${psN} · Cue ${cueN})`) : "";
      const linkBadge =
        verifiedN || unknownN
          ? zh
            ? ` · 已验证 ${verifiedN} · 未确认 ${unknownN}`
            : ` · ${verifiedN} verified · ${unknownN} unverified`
          : "";
      return zh
        ? `找到 ${items.length} 条匹配资源${badge}${linkBadge}${when ? ` · 检索于 ${when}` : ""}`
        : `${items.length} matched source(s)${badge}${linkBadge}${when ? ` · searched ${when}` : ""}`;
    }
    if (otherSeason.length) {
      const list = (otherSeasons.length ? otherSeasons : seasonsAvailable).map((n) => `第${n}季`).join("、");
      return zh
        ? `未找到${seasonNo ? `第 ${seasonNo} 季` : "当前季"}的资源；索引里只有${list || "其它季"}`
        : `No sources for the requested season — the index only has ${otherSeasons.map((n) => `S${n}`).join(", ") || "other seasons"}`;
    }
    if (data?.note === "unreleased") {
      return zh ? "该片尚未上映，索引里暂无资源" : "Not released yet — no sources indexed";
    }
    if (data?.note === "recent") {
      return zh
        ? "该片刚上映，资源可能还没被收录（索引以 4K 蓝光 / WEB-DL 片源为主，收录通常有延迟），可稍后再点「刷新」"
        : "Recently released — sources may not be indexed yet (the index is 4K/Blu-ray focused and lags). Try Refresh later.";
    }
    return zh
      ? "未找到匹配的下载资源（索引以 4K 蓝光 / WEB-DL 片源为主，新片与冷门片收录有延迟；可稍后再点「刷新」）"
      : "No matching sources found (the index is 4K/Blu-ray focused and lags on new or niche titles — try Refresh later)";
  })();

  // 诊断数据派生（只有 cached=true 的响应才展示明细）
  const diag = diagData && diagData.cached === true ? diagData : null;
  const diagPs = diag?.providers?.pansou || {};
  const diagCue = diag?.providers?.cue || {};
  const diagOrigins = diag ? Object.values(diag.originInfo || {}) : [];
  const diagEvents = diag && Array.isArray(diag.events) ? diag.events : [];
  const diagDropped = diag && Array.isArray(diag.dropped) ? diag.dropped : [];
  const diagBlocked = diag && Array.isArray(diag.blockedOrigins) ? diag.blockedOrigins : [];

  return (
    <section
      data-capture-hide="true"
      className={`pt-3 border-t-4 border-black ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h3 className="text-sm font-black uppercase bg-black text-[#ffff00] inline-block px-3 py-1 border-2 border-black">
          {zh ? "下载资源" : "RESOURCES"}
        </h3>
        <button
          type="button"
          onClick={() => run(phase === "done" || phase === "error")}
          disabled={searching}
          title={zh ? "资源信息来自第三方索引" : "Resource info from a third-party index"}
          className="ml-auto inline-flex items-center px-3 py-1.5 bg-black text-[#ffff00] border-2 border-black font-black text-[11px] pixel-font shadow-[3px_3px_0_0_#000] hover:bg-[#ffff00] hover:text-black transition-colors active:translate-y-0.5 active:shadow-none disabled:opacity-60 disabled:cursor-wait"
        >
          {buttonLabel}
        </button>
      </div>

      <p
        className={`text-[11px] font-bold leading-relaxed ${
          phase === "error" ? "text-[#d10000]" : "text-gray-500"
        }`}
      >
        {statusLine}
        {checkingLinks && hasResult ? (zh ? " · 正在校验链接…" : " · checking links…") : ""}
      </p>

      {hasResult && (
        <div className="mt-1">
          <button
            type="button"
            onClick={toggleDiag}
            className="text-[10px] font-black text-gray-500 underline decoration-dotted hover:text-black pixel-font"
          >
            {diagOpen
              ? zh ? "收起诊断 ▴" : "Hide diagnostics ▴"
              : zh ? "诊断：为什么是这些结果？" : "Diagnose these results"}
          </button>
          {diagOpen && (
            <div className="mt-2 border-2 border-black bg-white p-2 text-[10px] leading-relaxed font-bold text-gray-700 shadow-[3px_3px_0_0_#000]">
              {diagLoading && <div>{zh ? "正在读取诊断信息…" : "Loading diagnostics…"}</div>}
              {!diagLoading && diagErr && (
                <div className="text-[#d10000]">
                  {zh ? `诊断读取失败（${diagErr}）` : `Diagnostics failed (${diagErr})`}
                </div>
              )}
              {!diagLoading && !diagErr && diagData && diagData.cached === false && (
                <div>{zh ? "这部作品还没有缓存结果，先点「搜索资源」。" : "No cached result yet — run a search first."}</div>
              )}
              {!diagLoading && !diagErr && diag && (
                <div className="flex flex-col gap-1">
                  <div>
                    {zh ? "缓存" : "Cache"} v{diag.v ?? "?"} · {diag.fetchedAt ? formatWhen(diag.fetchedAt, zh) : "-"}
                    {Array.isArray(diag.queries) && diag.queries.length > 0 && (
                      <> · {zh ? "查询词" : "Queries"}：{diag.queries.join(" / ")}</>
                    )}
                  </div>
                  <div>
                    PanSou {diagPs.ok ? "✓" : "✗"}
                    {Number.isFinite(diagPs.ms) ? ` ${diagPs.ms}ms` : ""}
                    {Number.isFinite(diagPs.raw)
                      ? ` · raw ${diagPs.raw} → ${zh ? "匹配" : "matched"} ${diagPs.matched ?? 0}`
                      : ""}
                    {diagPs.error ? ` · ${diagPs.error}` : ""}
                    {" | "}
                    Cue {diagCue.ok ? "✓" : "✗"}
                    {Number.isFinite(diagCue.ms) ? ` ${diagCue.ms}ms` : ""}
                    {Number.isFinite(diagCue.raw)
                      ? ` · raw ${diagCue.raw} → ${zh ? "匹配" : "matched"} ${diagCue.matched ?? 0}`
                      : ""}
                    {diagCue.error ? ` · ${diagCue.error}` : ""}
                  </div>
                  {diag.linkCheck && (
                    <div>
                      {zh ? "链接校验" : "Link check"}：{zh ? "已验证" : "ok"} {diag.linkCheck.ok ?? 0} ·{" "}
                      {zh ? "未确认" : "unknown"} {diag.linkCheck.unknown ?? 0} · {zh ? "剔除" : "dropped"}{" "}
                      {diag.linkCheck.dropped ?? 0}
                      {Number.isFinite(diag.linkCheck.ms) ? ` · ${diag.linkCheck.ms}ms` : ""}
                    </div>
                  )}
                  {diagDropped.length > 0 && (
                    <div>
                      <span className="text-[#d10000]">
                        {zh ? "已剔除的失效链接" : "Dropped dead links"}（{diagDropped.length}）
                      </span>
                      <ul className="mt-0.5 ml-3 list-disc">
                        {diagDropped.map((d, i) => (
                          <li key={i} className="break-all">
                            [{d.disk || d.provider}] {d.linkSummary || "-"}
                            {d.origin ? ` · ${d.origin}` : ""}
                            {d.name ? ` · ${String(d.name).slice(0, 48)}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {diagOrigins.length > 0 && (
                    <div>
                      {zh ? "来源质量" : "Origin quality"}：
                      {diagOrigins.map((o) => `${o.origin} ${originQualityText(o, zh)}`).join("；")}
                    </div>
                  )}
                  {diagBlocked.length > 0 && (
                    <div className="text-[#d10000]">
                      {zh ? "已屏蔽来源" : "Blocked origins"}：{diagBlocked.map((o) => o.origin).join("、")}
                    </div>
                  )}
                  {diagEvents.length > 0 && (
                    <div>
                      {zh ? "最近事件" : "Recent events"}：
                      <ul className="mt-0.5 ml-3 list-disc">
                        {diagEvents.slice(-5).map((e, i) => (
                          <li key={i}>
                            {formatWhen(e.at, zh)} · {eventText(e, zh)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {diagDropped.length === 0 && diagOrigins.length === 0 && diagEvents.length === 0 && (
                    <div className="text-gray-500">
                      {zh
                        ? "本次检索没有失败事件、没有剔除链接，也没有来源质量样本。"
                        : "No failed events, dropped links or origin samples for this search."}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {hasResult && items.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          <ResourceCard
            item={firstItem}
            zh={zh}
            copiedKey={copiedKey}
            onCopy={copyText}
          />
          {rest.length > 0 && (
            <>
              <button
                type="button"
                onClick={toggleExpanded}
                className="self-start px-2.5 py-1.5 bg-white text-black border-2 border-black font-black text-[11px] pixel-font hover:bg-[#00ffff] transition-colors active:translate-y-0.5"
              >
                {expanded
                  ? zh ? "收起 ▴" : "Collapse ▴"
                  : zh ? `展开其余 ${rest.length} 条 ▾` : `Show ${rest.length} more ▾`}
              </button>
              {expanded && (
                <div className="flex flex-col gap-2">
                  {rest.map((item) => (
                    <ResourceCard
                      key={item.id || item.name}
                      item={item}
                      zh={zh}
                      copiedKey={copiedKey}
                      onCopy={copyText}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {hasResult && items.length === 0 && otherSeason.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setExpandedOther((v) => !v)}
            className="px-2.5 py-1.5 bg-white text-black border-2 border-black font-black text-[11px] pixel-font hover:bg-[#00ffff] transition-colors active:translate-y-0.5"
          >
            {expandedOther
              ? zh ? "收起其它季 ▴" : "Collapse other seasons ▴"
              : zh ? `查看其它季资源 ${otherSeason.length} 条 ▾` : `Show ${otherSeason.length} other-season item(s) ▾`}
          </button>
          {expandedOther && (
            <div className="mt-2 flex flex-col gap-2">
              {otherSeason.map((item) => {
                const label = Array.isArray(item.seasons) && item.seasons.length
                  ? `S${item.seasons.join("/")}`
                  : "";
                return (
                  <ResourceCard
                    key={item.id || item.name}
                    item={{ ...item, seasonLabel: label }}
                    zh={zh}
                    copiedKey={copiedKey}
                    onCopy={copyText}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
