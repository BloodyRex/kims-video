// ═══════════════════════════════════════════════════════════════════
// Kim's Video — Resources Worker（影视资源检索）
// Routes: GET  /resources/cache   （只读 KV，详情页打开时 peek，不触达网关）
//         POST /resources/search  （主动检索：TMDB 标题 → Cue 网关 → 匹配/排序 → KV 缓存）
//         GET  /resources/health  （两个网关镜像连通性探针）
//
// 数据来源：Cue 公开检索网关（POST /v1/search、POST /v1/resolve）。
// 只接受 tmdbId + 媒体类型（关键词由服务端从 TMDB 取），不开放任意关键词代理。
// 资源结果只写入 KV（res: 前缀），不写 public/api/*.json，不碰收藏库。
// ═══════════════════════════════════════════════════════════════════

import {
  buildQueryVariants,
  alternateQueries,
  fallbackQueries,
  rankCandidates,
} from "../scripts/resource-match.mjs";

const GATEWAYS = ["https://cue-api.nyork.cn", "https://cue.mukicheung.com"];
const GW_TIMEOUT_MS = 6000; // 首轮单次网关请求上限
const GW_ROUND2_TIMEOUT_MS = 4000; // 补查询轮：宁可不等也不能让首轮结果等太久
const GW_TOTAL_BUDGET_MS = 12000; // 一次检索里所有网关请求的总预算
const MIN_ACCEPTED_FOR_NO_EXTRA = 1; // 首轮已有命中就不再发补查询（0 命中才补，避免无谓的长尾延迟）
const KV_TTL_SECONDS = 7 * 24 * 3600; // 结果缓存 7 天
const REFRESH_MIN_INTERVAL_MS = 60 * 1000; // 手动刷新节流
const MAX_ITEMS = 30;
const MAX_RESOLVES = 10;
const CACHE_VERSION = 1;

const ALLOWED_ORIGINS = [
  "https://bloodyrex.xyz",
  "https://www.bloodyrex.xyz",
  "https://bloodyrex.github.io",
  "https://api.bloodyrex.xyz",
  "http://localhost:4173",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:7850",
  "http://127.0.0.1:7850",
];

/* ── 小工具 ─────────────────────────────────────────────────────── */

async function fetchWithTimeout(url, options, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 用 caches.default 缓存 TMDB JSON（键前缀 res-tmdb-cache，与其它 worker 的 tmdb-cache 分开） */
async function cachedTmdb(path, token, ttl = 3 * 86400) {
  const cache = caches.default;
  const key = new Request(`https://res-tmdb-cache/${encodeURIComponent(path)}`);
  try {
    const hit = await cache.match(key);
    if (hit) return await hit.json();
  } catch (_) {}
  try {
    const res = await fetchWithTimeout(
      `https://api.themoviedb.org/3${path}`,
      { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } },
      8000
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data === "object") {
      try {
        await cache.put(
          key,
          new Response(JSON.stringify(data), {
            headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ttl}` },
          })
        );
      } catch (_) {}
    }
    return data;
  } catch (_) {
    return null;
  }
}

function clampInt(n, min, max, fallback = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  const i = Math.trunc(v);
  if (i < min || i > max) return fallback;
  return i;
}

/* ── Cue 网关客户端（主备镜像 + 超时 + 错误归一） ─────────────────── */

async function gwSearch(query, deadline, timeoutMs = GW_TIMEOUT_MS) {
  let lastErr = "gateway_unavailable";
  for (const base of GATEWAYS) {
    const remaining = deadline - Date.now();
    if (remaining <= 200) return { ok: false, items: [], error: lastErr === "gateway_unavailable" ? "budget_exhausted" : lastErr };
    try {
      const res = await fetchWithTimeout(
        `${base}/v1/search`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) },
        Math.min(timeoutMs, remaining)
      );
      if (!res.ok) {
        lastErr = `http_${res.status}`;
        continue; // 429 / 5xx → 换备用镜像
      }
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) {
        lastErr = "bad_payload";
        continue;
      }
      return { ok: true, items: data.items, base };
    } catch (e) {
      lastErr = e && e.name === "AbortError" ? "timeout" : "fetch_failed";
    }
  }
  return { ok: false, items: [], error: lastErr };
}

async function gwResolve(ref, base, deadline) {
  if (!ref || !base || Date.now() > deadline) return "";
  try {
    const res = await fetchWithTimeout(
      `${base}/v1/resolve`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ref }) },
      GW_TIMEOUT_MS
    );
    if (!res.ok) return "";
    const data = await res.json();
    return typeof data?.magnet === "string" && /^magnet:\?/i.test(data.magnet) ? data.magnet : "";
  } catch (_) {
    return "";
  }
}

/* ── KV 缓存 ─────────────────────────────────────────────────────── */

function seasonKey(type, tmdbId, season) {
  return type === "tv" ? `res:v${CACHE_VERSION}:tv:${tmdbId}:s${season}` : `res:v${CACHE_VERSION}:movie:${tmdbId}`;
}
function latestKey(type, tmdbId) {
  return `res:v${CACHE_VERSION}:${type}:${tmdbId}:latest`;
}

async function kvGet(env, key) {
  if (!env.DISCOVER_KV) return null;
  try {
    const v = await env.DISCOVER_KV.get(key, "json");
    return v && typeof v === "object" ? v : null;
  } catch (_) {
    return null;
  }
}

async function kvPut(env, key, value, ttl = KV_TTL_SECONDS) {
  if (!env.DISCOVER_KV) return;
  try {
    await env.DISCOVER_KV.put(key, JSON.stringify(value), { expirationTtl: ttl });
  } catch (_) {}
}

/** peek：剧集只有在"没指定季号"（收藏条目往往没有季号）时才退回 latest；
 *  明确指定了季号就只认这一季的缓存 —— 否则 S1 的详情页会显示 S5 的结果。 */
async function peekCache(env, type, tmdbId, season) {
  if (type === "tv") {
    if (season) return await kvGet(env, seasonKey(type, tmdbId, season));
    return await kvGet(env, latestKey(type, tmdbId));
  }
  return await kvGet(env, latestKey(type, tmdbId));
}

/* ── TMDB 目标构建 ───────────────────────────────────────────────── */

async function buildTarget(type, tmdbId, token, seasonParam) {
  const det = await cachedTmdb(`/${type}/${tmdbId}?language=zh-CN`, token);
  if (!det || typeof det !== "object") return null;
  const alt = await cachedTmdb(`/${type}/${tmdbId}/alternative_titles`, token);

  const titles = [];
  const push = (t) => {
    const s = String(t || "").trim();
    if (s && s.length <= 80 && !titles.includes(s)) titles.push(s);
  };
  const primary = type === "movie" ? det.title || det.original_title : det.name || det.original_name;
  const original = type === "movie" ? det.original_title : det.original_name;
  push(primary);
  push(original);
  const altList = type === "movie" ? alt?.titles : alt?.results;
  // 只保留中文区 / 英文区别名：TMDB 别名里有大量小语种译名（实测立陶宛语、西班牙语…），
  // 拿去查索引必是 0 结果而且单次能慢 4~5 秒。按 iso_3166_1 过滤。
  const PREFERRED_REGIONS = new Set(["CN", "TW", "HK", "SG", "US", "GB", "AU", "CA", ""]);
  const usableAlt = (Array.isArray(altList) ? altList : []).filter((a) => {
    const region = String(a?.iso_3166_1 || "").toUpperCase();
    return PREFERRED_REGIONS.has(region);
  });
  // 先收中文别名（区名/台名常被索引站使用），再收英文别名，最多 12 个
  for (const a of usableAlt) if (/[\u4e00-\u9fff]/.test(String(a?.title || ""))) push(a.title);
  for (const a of usableAlt) push(a?.title);

  const date = type === "movie" ? det.release_date : det.first_air_date;
  const year = date ? Number(String(date).slice(0, 4)) : 0;

  let season = 0;
  if (type === "tv") {
    const latest = Number(det.last_episode_to_air?.season_number) || 0;
    const total = Number(det.number_of_seasons) || 0;
    season = seasonParam || latest || total || 1;
    season = clampInt(season, 1, 60, 1);
  }

  return {
    mediaType: type,
    title: String(primary || original || "").trim(),
    originalTitle: String(original || "").trim(),
    titles: titles.slice(0, 12),
    year: year >= 1900 && year <= 2100 ? year : 0,
    releaseDate: date ? String(date).slice(0, 10) : "",
    season,
    seasonsAvailable: (det.seasons || [])
      .map((s) => Number(s?.season_number))
      .filter((n) => n >= 1 && n <= 60),
  };
}

/* ── 检索主流程 ─────────────────────────────────────────────────── */

/**
 * @returns {{ok:true, payload:object} | {ok:false, status:number, error:string}}
 */
async function runSearch(env, { type, tmdbId, season, refresh }) {
  const token = env.TMDB_API_READ_ACCESS_TOKEN;
  if (!token) return { ok: false, status: 503, error: "tmdb_not_configured" };

  const target = await buildTarget(type, tmdbId, token, season);
  if (!target) return { ok: false, status: 502, error: "tmdb_unavailable" };

  const cacheKey = seasonKey(type, tmdbId, target.season);
  const nowIso = new Date().toISOString();
  const deadline = Date.now() + GW_TOTAL_BUDGET_MS;

  // 上映日期预判（北京时区）：还没上映 → 索引里不可能有资源，直接给提示，不打网关；
  // 刚上映（≤21 天）→ 打上 "recent" 提示（索引收录有延迟）。
  const todayCN = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const relDate = target.releaseDate || "";
  const emptyPayload = (note) => ({
    v: CACHE_VERSION,
    type,
    tmdbId,
    season: target.season,
    title: target.title,
    titleEn: target.originalTitle,
    year: target.year || null,
    fetchedAt: nowIso,
    gateway: null,
    queries: [],
    stats: { raw: 0, matched: 0, otherSeason: 0, queries: 0 },
    items: [],
    otherSeason: [],
    seasonsAvailable: target.seasonsAvailable,
    note,
  });
  if (relDate && relDate > todayCN) {
    const payload = emptyPayload("unreleased");
    await kvPut(env, cacheKey, payload, 86400);
    await kvPut(env, latestKey(type, tmdbId), payload, 86400);
    return { ok: true, payload };
  }
  const daysSinceRelease = relDate ? Math.floor((Date.parse(todayCN) - Date.parse(relDate)) / 86400000) : null;
  const note = daysSinceRelease != null && daysSinceRelease <= 21 ? "recent" : null;

  const queries = buildQueryVariants(target);
  const merged = new Map(); // name -> { raw, base }
  const usedQueries = [];
  const errors = [];
  let gatewayBase = "";

  const runQuery = async (q, roundDeadline, perTryMs) => {
    const res = await gwSearch(q, roundDeadline, perTryMs);
    usedQueries.push(q);
    if (!res.ok) {
      errors.push(res.error);
      return 0;
    }
    gatewayBase = gatewayBase || res.base;
    let added = 0;
    for (const raw of res.items) {
      if (!raw || typeof raw !== "object") continue;
      const key = String(raw.name || raw.title || "");
      if (!key || merged.has(key)) continue;
      merged.set(key, { raw, base: res.base });
      added++;
    }
    return added;
  };

  // 首轮：主查询（中文名 + 原名）并行发出；单次网关查询有时会慢到 4~5s（实测零结果的别名查询），
  // 所以不能串行累加，并行取最大值。
  await Promise.all(queries.map((q) => runQuery(q, deadline, GW_TIMEOUT_MS)));

  const rankNow = () => rankCandidates(target, [...merged.values()].map((x) => x.raw), { limit: MAX_ITEMS });
  let ranked = rankNow();

  // 首轮命中不足 → 补查询（别名 / 冒号前半 / 剧集"第N季"），并行 + 较短超时上限
  if (ranked.items.length < MIN_ACCEPTED_FOR_NO_EXTRA && Date.now() < deadline) {
    const extra = [...alternateQueries(target, usedQueries), ...fallbackQueries(target, usedQueries)].slice(0, 4);
    if (extra.length) {
      const round2Deadline = Math.min(deadline, Date.now() + GW_ROUND2_TIMEOUT_MS);
      await Promise.all(extra.map((q) => runQuery(q, round2Deadline, GW_ROUND2_TIMEOUT_MS)));
      ranked = rankNow();
    }
  }

  // 网关一个都没成功 + 没有任何候选 → 明确报不可用（由前端显示"来源暂不可用"）
  const anyOk = usedQueries.length > errors.length;
  if (!anyOk && !merged.size) {
    return { ok: false, status: 502, error: "gateway_unavailable" };
  }

  // 补齐缺失的 magnet（搜索响应通常已带；缺了才 resolve，最多 MAX_RESOLVES 条，并行）
  let resolves = 0;
  const fillMagnet = async (item) => {
    if (item.magnet || resolves >= MAX_RESOLVES) return item;
    const hit = merged.get(item.name);
    if (!hit?.raw?.ref || !hit.base) return item;
    resolves++;
    const magnet = await gwResolve(hit.raw.ref, hit.base, Date.now() + GW_TIMEOUT_MS);
    return magnet ? { ...item, magnet } : item;
  };
  const items = await Promise.all(ranked.items.map(fillMagnet));
  const otherSeason = await Promise.all(ranked.otherSeason.map(fillMagnet));

  const payload = {
    v: CACHE_VERSION,
    type,
    tmdbId,
    season: target.season,
    title: target.title,
    titleEn: target.originalTitle,
    year: target.year || null,
    fetchedAt: nowIso,
    gateway: gatewayBase || null,
    queries: usedQueries,
    stats: { ...ranked.stats, queries: usedQueries.length },
    items: items.map(({ ...rest }) => rest),
    otherSeason,
    seasonsAvailable: target.seasonsAvailable,
    note,
  };

  // 空结果只缓存 2 天（新片随时可能被索引收录），有结果缓存 7 天
  const ttl = items.length || otherSeason.length ? KV_TTL_SECONDS : 2 * 86400;
  await kvPut(env, cacheKey, payload, ttl);
  await kvPut(env, latestKey(type, tmdbId), payload, ttl);
  return { ok: true, payload };
}

/* ── HTTP 入口 ──────────────────────────────────────────────────── */

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin");
    const corsHeaders = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Max-Age": "86400",
    };
    if (origin && !ALLOWED_ORIGINS.includes(origin)) {
      return new Response(JSON.stringify({ error: "Forbidden Origin" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

    const url = new URL(request.url);
    const path = url.pathname;
    const json = (body, status = 200) =>
      Response.json(body, { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });

    if (request.method === "GET" && path === "/resources/health") {
      const results = [];
      for (const base of GATEWAYS) {
        const t0 = Date.now();
        let row = { base, ok: false, ms: 0, count: 0, status: 0, error: "" };
        try {
          const res = await fetchWithTimeout(
            `${base}/v1/search`,
            { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "沙丘2" }) },
            GW_TIMEOUT_MS
          );
          row.ms = Date.now() - t0;
          row.status = res.status;
          if (res.ok) {
            const data = await res.json();
            row.ok = Array.isArray(data?.items);
            row.count = Array.isArray(data?.items) ? data.items.length : 0;
          } else {
            row.error = `http_${res.status}`;
          }
        } catch (e) {
          row.ms = Date.now() - t0;
          row.error = e && e.name === "AbortError" ? "timeout" : "fetch_failed";
        }
        results.push(row);
      }
      return json({ ok: results.some((r) => r.ok), worker: "resources", gateways: results });
    }

    // 详情页 peek：只读 KV，不触达网关
    if (request.method === "GET" && path === "/resources/cache") {
      const type = url.searchParams.get("type");
      const tmdbId = clampInt(url.searchParams.get("tmdbId"), 1, 100000000);
      if (type !== "movie" && type !== "tv") return json({ ok: false, error: "invalid_type" }, 400);
      if (!tmdbId) return json({ ok: false, error: "invalid_tmdb_id" }, 400);
      const season = clampInt(url.searchParams.get("season"), 1, 60);
      const hit = await peekCache(env, type, tmdbId, season);
      if (!hit) return json({ ok: true, cached: false, items: [], otherSeason: [] });
      return json({ ...hit, ok: true, cached: true });
    }

    // 主动检索
    if (request.method === "POST" && path === "/resources/search") {
      let body = null;
      try {
        body = await request.json();
      } catch (_) {
        body = null;
      }
      if (!body || typeof body !== "object") return json({ ok: false, error: "invalid_request" }, 400);
      const type = body.type;
      const tmdbId = clampInt(body.tmdbId, 1, 100000000);
      if (type !== "movie" && type !== "tv") return json({ ok: false, error: "invalid_type" }, 400);
      if (!tmdbId) return json({ ok: false, error: "invalid_tmdb_id" }, 400);
      const seasonReq = clampInt(body.season, 1, 60);
      const refresh = body.refresh === true;

      // 先看缓存（refresh=false 时命中直接返回；refresh=true 时做 60s 节流）
      const existing = await peekCache(env, type, tmdbId, seasonReq);
      if (existing) {
        const age = Date.now() - Date.parse(existing.fetchedAt || 0);
        if (!refresh || (Number.isFinite(age) && age >= 0 && age < REFRESH_MIN_INTERVAL_MS)) {
          return json({ ...existing, ok: true, cached: true, throttled: refresh && age < REFRESH_MIN_INTERVAL_MS });
        }
      }

      try {
        const result = await runSearch(env, { type, tmdbId, season: seasonReq, refresh });
        if (!result.ok) return json({ ok: false, error: result.error }, result.status);
        return json({ ...result.payload, ok: true, cached: false });
      } catch (e) {
        return json({ ok: false, error: "internal_error" }, 500);
      }
    }

    if (request.method === "GET") {
      return json({ status: "ok", worker: "resources" });
    }
    return json({ error: "Method not allowed" }, 405);
  },
};
