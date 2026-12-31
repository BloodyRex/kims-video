// ═══════════════════════════════════════════════════════════════════
// Kim's Video — Resources Worker（影视资源检索）
// Routes: GET  /resources/cache   （只读 KV，详情页打开时 peek，不触达网关）
//         POST /resources/search  （主动检索：TMDB 标题 → PanSou + Cue 并发 → 匹配/排序 → 链接校验 → KV 缓存）
//         POST /resources/check   （懒校验：展开其余条目时按 id 校验链接可用性）
//         GET  /resources/diagnostics （诊断：查询词 / 各来源耗时 / 被剔除失效链接 / 来源质量 / 最近事件）
//         GET  /resources/health  （Cue 网关镜像 + PanSou 健康探针 + 链接校验统计 + 来源质量）
//         GET  /resources/douban/wish （豆瓣公开「想看/在看/看过」片单读取：首页「转移数据 → 豆瓣想看导入」用；
//                                       支持 start 游标分页，每次最多 4 页，返回 nextStart 供前端循环读取完整片单）
//
// 数据来源（双引擎，统一匹配/排序/去重/缓存）：
//   · PanSou（主）：自部署 Go 服务，POST {PANSOU_API_BASE}/api/search（网盘分享链接 + 磁力）
//                   + POST /api/check/links（网盘链接可用性校验，Phase E）
//   · Cue（补充）：公开检索网关 POST /v1/search、/v1/resolve（磁力）
// 只接受 tmdbId + 媒体类型（关键词由服务端从 TMDB 取），不开放任意关键词代理。
// 资源结果只写入 KV（res: 前缀），不写 public/api/*.json，不碰收藏库。
// ═══════════════════════════════════════════════════════════════════

import {
  buildQueryVariants,
  alternateQueries,
  fallbackQueries,
  rankCandidates,
  normalizeLink,
  originPenalty,
  isBlockedOrigin,
} from "../scripts/resource-match.mjs";
import {
  DOUBAN_STATUSES,
  DOUBAN_MAX_PAGES,
  DOUBAN_MAX_ITEMS,
  DOUBAN_PAGE_SIZE,
  isValidDoubanUid,
  doubanWishUrl,
  parseDoubanWishHtml,
} from "../scripts/douban-wish.mjs";

const GATEWAYS = ["https://cue-api.nyork.cn", "https://cue.mukicheung.com"];
const GW_TIMEOUT_MS = 6000; // 首轮单次网关请求上限
const GW_ROUND2_TIMEOUT_MS = 4000; // 补查询轮：宁可不等也不能让首轮结果等太久
const GW_TOTAL_BUDGET_MS = 16000; // 一次检索里所有外部请求的总预算（含 Phase E 链接校验）
const MIN_ACCEPTED_FOR_NO_EXTRA = 1; // 首轮已有命中就不再发补查询（0 命中才补，避免无谓的长尾延迟）
const KV_TTL_SECONDS = 7 * 24 * 3600; // 结果缓存 7 天
const REFRESH_MIN_INTERVAL_MS = 60 * 1000; // 手动刷新节流
const MAX_ITEMS = 30;
const MERGED_MAX_ITEMS = 50; // 单家失败时并入旧缓存结果后的上限
const MAX_RESOLVES = 10;
const CACHE_VERSION = 3; // v3：链接有效性（linkState/linkSummary/linkCheckedAt）；读缓存回退 v2 → v1
// PanSou：Go 服务首次查未命中缓存时要等插件/频道聚合（实测 ~4.5s），给足 9s；
// 若首次空返回（异步插件"先响应再回填"），稍等后重查一次（此时命中 PanSou 自己的缓存，~0.4s）。
const PANSOU_TIMEOUT_MS = 9000;
const PANSOU_RETRY_AFTER_MS = 1200;
const PANSOU_RETRY_TIMEOUT_MS = 4000;
const PANSOU_HEALTH_TIMEOUT_MS = 5000;
const PANSOU_STATUS_KEY = "res:pansou:status";
const SEARCH_STATS_KEY = "res:stats:v1"; // 各 Provider 搜索成功/失败累计（健康检查输出最近成功率）

// ── Phase E：链接可用性校验 ──────────────────────────────────────────
// PanSou /api/check/links 支持检测的平台（其它平台会返回 unsupported → 记为 unknown）
const CHECKABLE_DISKS = new Set(["quark", "baidu", "aliyun", "115", "uc", "xunlei", "tianyi", "123", "mobile"]);
const CHECK_TOP_N_DEFAULT = 8; // 每次检索只校验排序后头部 N 条网盘链接（可用 env RESOURCE_CHECK_TOP_N 调整）
const CHECK_TOP_N_MAX = 15;
const CHECK_TIMEOUT_MS = 4000; // 单条校验请求超时
const CHECK_CONCURRENCY = 6; // 校验并发上限（PanSou 单批是串行检测，拆单条并发更快）
const CHECK_IDS_MAX = 10; // POST /resources/check 单次最多校验条数
const CHECK_TOTAL_BUDGET_MS = 9000; // 懒校验接口 / 缓存重检的总预算
const LINK_CACHE_PREFIX = "res:link:"; // 单条链接校验结果缓存：{state, summary, checkedAt}
const LINK_TTL_OK_SECONDS = 6 * 3600; // 有效 / 失效缓存 6 小时
const LINK_TTL_UNKNOWN_SECONDS = 30 * 60; // 未确认只缓存 30 分钟（便于下次重试）
const LINK_RECHECK_AFTER_MS = 6 * 3600 * 1000; // 缓存结果里的校验时间超过 6h → 命中缓存时顺带重检
const LINK_STATS_KEY = "res:linkstats:v1"; // 链接校验统计（按小时分桶）+ origins 来源质量表（健康检查 / 排序降权）
const LINK_STATE_RANK = { ok: 0, unchecked: 1, unknown: 2 }; // 展示排序：已验证 > 未校验 > 未确认（bad 已剔除）

// ── A/B：来源质量反馈闭环 + 诊断 ────────────────────────────────────
const ORIGINS_MAX = 150; // 来源质量表最多保留的 origin 数（超出按校验样本量截断）
const EVENTS_KEY = "res:events:v1"; // 诊断事件环（来源失败 / 检索失败；最近 30 条，14 天过期）
const EVENTS_MAX = 30;
const DROPPED_MAX = 30; // 结果里保留的「已剔除失效链接」明细上限（诊断展示用）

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

/* ── PanSou 网盘搜索（自部署 Go 服务，HTTP API；主搜索来源） ────────── */

function sleep(ms) {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)));
}

/** PANSOU_API_BASE 支持逗号分隔多个地址（主备切换，最多 3 个）；未配置 → 该来源关闭 */
export function pansouBases(env) {
  const raw = String(env.PANSOU_API_BASE || "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => /^https?:\/\//i.test(s))
    .slice(0, 3);
}

/** PanSou 认证（可选）：静态 token（PANSOU_TOKEN）优先；否则用 PANSOU_USER/PANSOU_PASS
 *  调 /api/auth/login 换 JWT 并缓存在 KV（过期前续期）。都没配 → 空 token（实例未开认证）。 */
async function pansouToken(env) {
  const direct = String(env.PANSOU_TOKEN || "").trim();
  if (direct) return direct;
  const user = String(env.PANSOU_USER || "").trim();
  const pass = String(env.PANSOU_PASS || "").trim();
  if (!user || !pass) return "";
  const cached = await kvGet(env, "res:pansou:token");
  if (cached && cached.token && Number(cached.exp || 0) > Date.now() + 60000) return String(cached.token);
  for (const base of pansouBases(env)) {
    try {
      const res = await fetchWithTimeout(
        `${base}/api/auth/login`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pass }) },
        6000
      );
      if (!res.ok) continue;
      const d = await res.json();
      const token = String(d?.token || "");
      if (!token) continue;
      const rawExp = Number(d?.expires_at) || 0;
      const expMs = rawExp ? (rawExp < 1e12 ? rawExp * 1000 : rawExp) : Date.now() + 3600 * 1000;
      const ttl = Math.max(300, Math.min(86400, Math.floor((expMs - Date.now()) / 1000) - 60));
      await kvPut(env, "res:pansou:token", { token, exp: expMs }, ttl);
      return token;
    } catch (_) {}
  }
  return "";
}

/** 把 PanSou merged_by_type 摊平成统一候选：{name, link, magnet, disk, pwd, datetime, source, provider} */
export function pansouItems(data) {
  const out = [];
  const seen = new Set();
  const mb = data && data.merged_by_type && typeof data.merged_by_type === "object" ? data.merged_by_type : {};
  for (const [disk, arr] of Object.entries(mb)) {
    if (!Array.isArray(arr)) continue;
    for (const x of arr) {
      const url = String(x?.url || "").trim();
      if (!url || url.length > 600) continue;
      // 丢弃 PanSou 的 others 分类（实测是 1lou.me 这类论坛附件页，不是可直接打开的网盘分享链接）
      if (!/^magnet:/i.test(url) && !/^ed2k:/i.test(url) && String(disk || "").toLowerCase() === "others") continue;
      const k = url.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      const isMag = /^magnet:/i.test(url);
      out.push({
        name: String(x?.note || x?.title || "").trim().slice(0, 300) || url,
        link: url,
        magnet: isMag ? url : "",
        disk: isMag ? "magnet" : String(disk || "").toLowerCase(),
        pwd: String(x?.password || "").trim().slice(0, 24),
        datetime: typeof x?.datetime === "string" ? x.datetime : "",
        source: String(x?.source || "").slice(0, 60),
        provider: "pansou",
      });
    }
  }
  return out;
}

/** 单次 PanSou 搜索。响应同时兼容 {code,message,data:{...}} 信封 与 顶层 {total,merged_by_type} */
async function pansouSearch(base, kw, token, timeoutMs) {
  try {
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetchWithTimeout(
      `${base}/api/search`,
      { method: "POST", headers, body: JSON.stringify({ kw, res: "merge", src: "all" }) },
      timeoutMs
    );
    if (!res.ok) return { ok: false, items: [], error: `http_${res.status}`, status: res.status };
    const raw = await res.json();
    if (!raw || typeof raw !== "object") return { ok: false, items: [], error: "bad_payload" };
    const data = raw.data && typeof raw.data === "object" ? raw.data : raw;
    if (!data.merged_by_type && !Array.isArray(data.results)) return { ok: false, items: [], error: "bad_payload" };
    return { ok: true, items: pansouItems(data) };
  } catch (e) {
    return { ok: false, items: [], error: e && e.name === "AbortError" ? "timeout" : "fetch_failed" };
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

/** 记录每个 Provider 本次搜索的成败（一次读 + 一次写，避免两家并发各写一次互相覆盖）
 *  outcomes: { pansou?: boolean, cue?: boolean }，undefined 表示该来源未启用/未参与 */
async function recordSearchOutcomes(env, outcomes) {
  const nowIso = new Date().toISOString();
  const prev = (await kvGet(env, SEARCH_STATS_KEY)) || {};
  const next = { ...prev, updatedAt: nowIso };
  for (const [provider, ok] of Object.entries(outcomes || {})) {
    if (typeof ok !== "boolean") continue;
    const cur = prev[provider] && typeof prev[provider] === "object" ? prev[provider] : {};
    next[provider] = {
      ok: (Number(cur.ok) || 0) + (ok ? 1 : 0),
      fail: (Number(cur.fail) || 0) + (ok ? 0 : 1),
      lastRunAt: nowIso,
      lastOkAt: ok ? nowIso : cur.lastOkAt || null,
      lastFailAt: ok ? cur.lastFailAt || null : nowIso,
    };
  }
  await kvPut(env, SEARCH_STATS_KEY, next, 30 * 86400);
}

/* ── Phase E：链接可用性校验（PanSou /api/check/links） ───────────── */

/** 本次检索校验头部多少条（env RESOURCE_CHECK_TOP_N，1..15，默认 8） */
function checkTopN(env) {
  const v = Number(env?.RESOURCE_CHECK_TOP_N);
  if (Number.isFinite(v) && v >= 1) return Math.min(CHECK_TOP_N_MAX, Math.trunc(v));
  return CHECK_TOP_N_DEFAULT;
}

/** 该条目能否做链接校验：只认 http(s) 网盘链接且平台在 PanSou 检测范围内；磁力 / ed2k / 其它 → null */
export function checkableLink(item) {
  if (!item || typeof item !== "object") return null;
  const link = String(item.link || "").trim();
  if (!link || link.length > 600) return null;
  if (/^(magnet|ed2k):/i.test(link) || !/^https?:\/\//i.test(link)) return null;
  const disk = String(item.disk || "").trim().toLowerCase();
  if (!CHECKABLE_DISKS.has(disk)) return null;
  return { link, disk, pwd: String(item.pwd || "").trim().slice(0, 24) };
}

/** PanSou check 状态归一：ok → ok；bad → bad；uncertain / unsupported / locked / 其它 → unknown（不误杀） */
export function normalizeCheckState(state) {
  const s = String(state || "").trim().toLowerCase();
  if (s === "ok") return "ok";
  if (s === "bad") return "bad";
  return "unknown";
}

/** 并发上限 map（简单 worker 池，不用一次性 Promise.all 打满子请求） */
async function mapLimit(list, limit, fn) {
  const arr = Array.isArray(list) ? list : [];
  let next = 0;
  const size = Math.min(Math.max(1, Math.trunc(limit) || 1), arr.length);
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < arr.length) {
        const i = next++;
        await fn(arr[i], i);
      }
    })
  );
}

/** 单条链接校验：逐个 PanSou 镜像尝试（单条请求 + 短超时；失败/超时 → unknown，绝不当成 bad） */
async function pansouCheckLink(bases, token, entry, deadline) {
  let last = "check_unavailable";
  for (const base of bases) {
    const left = deadline - Date.now();
    if (left < 250) return { state: "unknown", summary: "budget_exhausted" };
    try {
      const headers = { "Content-Type": "application/json", Accept: "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      const payload = { items: [{ disk_type: entry.disk, url: entry.link }] };
      if (entry.pwd) payload.items[0].password = entry.pwd;
      const res = await fetchWithTimeout(
        `${base}/api/check/links`,
        { method: "POST", headers, body: JSON.stringify(payload) },
        Math.min(CHECK_TIMEOUT_MS, left)
      );
      if (!res.ok) {
        last = `http_${res.status}`;
        continue;
      }
      const raw = await res.json();
      const data = raw && typeof raw === "object" ? (raw.data && typeof raw.data === "object" ? raw.data : raw) : null;
      const row = Array.isArray(data?.results) ? data.results[0] : null;
      if (!row || typeof row !== "object") {
        last = "bad_payload";
        continue;
      }
      return { state: normalizeCheckState(row.state), summary: String(row.summary || "").slice(0, 80) };
    } catch (e) {
      last = e && e.name === "AbortError" ? "timeout" : "fetch_failed";
    }
  }
  return { state: "unknown", summary: last };
}

/** 累计链接校验成败（按小时分桶，保留最近 26h；一次读 + 一次写）
 *  originCounts（可选）：{ [origin]: {ok,bad,unknown} } —— 本次新鲜校验的来源明细，合并进 origins 表
 *  （来源质量表供排序降权 / 屏蔽 与诊断用；只统计真实发起了校验的结果，KV 缓存命中不重复计数） */
async function recordLinkStats(env, counts, atIso, originCounts) {
  const add = Number(counts?.ok) || 0;
  const bad = Number(counts?.bad) || 0;
  const unknown = Number(counts?.unknown) || 0;
  if (!add && !bad && !unknown) return;
  const hour = Math.floor(Date.now() / 3600000);
  const prev = (await kvGet(env, LINK_STATS_KEY)) || {};
  const merge = (a, b) => ({
    ok: (Number(a?.ok) || 0) + (Number(b?.ok) || 0),
    bad: (Number(a?.bad) || 0) + (Number(b?.bad) || 0),
    unknown: (Number(a?.unknown) || 0) + (Number(b?.unknown) || 0),
  });
  const hourly = {};
  const prevHourly = prev.hourly && typeof prev.hourly === "object" ? prev.hourly : {};
  for (const [h, v] of Object.entries(prevHourly)) {
    if (Number(h) >= hour - 25 && v && typeof v === "object") hourly[h] = v;
  }
  hourly[String(hour)] = merge(hourly[String(hour)], { ok: add, bad, unknown });
  const totals = merge(prev.totals, { ok: add, bad, unknown });
  // 来源质量表：按 origin 累计 ok/bad/unknown（键名来自 PanSou source，如 plugin:melost / tg:xxx）
  const origins =
    prev.origins && typeof prev.origins === "object" && !Array.isArray(prev.origins) ? { ...prev.origins } : {};
  if (originCounts && typeof originCounts === "object") {
    for (const [o, c] of Object.entries(originCounts)) {
      const key = String(o || "").trim().slice(0, 80);
      if (!key || !c || typeof c !== "object") continue;
      const cur = origins[key] && typeof origins[key] === "object" ? origins[key] : {};
      const ok = (Number(cur.ok) || 0) + (Number(c.ok) || 0);
      const bd = (Number(cur.bad) || 0) + (Number(c.bad) || 0);
      const un = (Number(cur.unknown) || 0) + (Number(c.unknown) || 0);
      if (!ok && !bd && !un) continue;
      origins[key] = {
        ok,
        bad: bd,
        unknown: un,
        lastCheckAt: atIso,
        lastBadAt: (Number(c.bad) || 0) > 0 ? atIso : cur.lastBadAt || null,
      };
    }
    const keys = Object.keys(origins);
    if (keys.length > ORIGINS_MAX) {
      keys.sort((a, b) => {
        const sa = (Number(origins[a]?.ok) || 0) + (Number(origins[a]?.bad) || 0);
        const sb = (Number(origins[b]?.ok) || 0) + (Number(origins[b]?.bad) || 0);
        return sb - sa;
      });
      for (const k of keys.slice(ORIGINS_MAX)) delete origins[k];
    }
  }
  await kvPut(env, LINK_STATS_KEY, { totals, hourly, origins, lastCheckAt: atIso, updatedAt: atIso }, 30 * 86400);
}

/** 记录一条诊断事件（环状，保留最近 EVENTS_MAX 条；只在来源失败 / 检索失败时调用，避免额外写放大） */
async function recordEvent(env, event) {
  try {
    const prev = (await kvGet(env, EVENTS_KEY)) || {};
    const list = Array.isArray(prev.events) ? prev.events.slice(-(EVENTS_MAX - 1)) : [];
    list.push({ at: new Date().toISOString(), ...event });
    await kvPut(env, EVENTS_KEY, { events: list }, 14 * 86400);
  } catch (_) {}
}

/** 来源质量汇总（/resources/health 与诊断共用）：按样本量排序，标注是否降权 / 屏蔽 */
export function summarizeOrigins(origins, limit = 10) {
  if (!origins || typeof origins !== "object") return { tracked: 0, blocked: 0, top: [] };
  const rows = [];
  for (const [origin, s] of Object.entries(origins)) {
    if (!s || typeof s !== "object") continue;
    const ok = Number(s.ok) || 0;
    const bad = Number(s.bad) || 0;
    const total = ok + bad;
    rows.push({
      origin,
      ok,
      bad,
      unknown: Number(s.unknown) || 0,
      total,
      okRate: total ? Math.round((ok / total) * 1000) / 10 : null,
      penalty: originPenalty(s),
      blocked: isBlockedOrigin(s),
      lastCheckAt: s.lastCheckAt || null,
      lastBadAt: s.lastBadAt || null,
    });
  }
  rows.sort((a, b) => b.total - a.total || a.origin.localeCompare(b.origin));
  return { tracked: rows.length, blocked: rows.filter((r) => r.blocked).length, top: rows.slice(0, limit) };
}

/** /resources/health 用的链接校验汇总（最近 24 个小时桶） */
export function summarizeLinkStats(raw) {
  const hour = Math.floor(Date.now() / 3600000);
  const states = { ok: 0, bad: 0, unknown: 0 };
  if (raw && raw.hourly && typeof raw.hourly === "object") {
    for (const [h, v] of Object.entries(raw.hourly)) {
      if (Number(h) < hour - 23 || !v || typeof v !== "object") continue;
      states.ok += Number(v.ok) || 0;
      states.bad += Number(v.bad) || 0;
      states.unknown += Number(v.unknown) || 0;
    }
  }
  const total = states.ok + states.bad + states.unknown;
  return {
    lastCheckAt: raw?.lastCheckAt || null,
    okRate: total ? Math.round((states.ok / total) * 1000) / 10 : null,
    checked24h: total,
    states24h: states,
    totals: raw?.totals || null,
  };
}

/**
 * 校验一批资源的链接可用性（只查网盘链接，磁力/ed2k 跳过）。
 * 先读 KV res:link:* 缓存（force=true 强制重检），未命中再并发调 PanSou /api/check/links。
 * @returns {Promise<Map<string, {state:"ok"|"bad"|"unknown", summary:string, checkedAt:string}>>} key = normalizeLink(link)
 */
async function checkLinks(env, items, { force = false, deadline = 0 } = {}) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const result = new Map();
  const entries = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const c = checkableLink(item);
    if (!c) continue;
    const key = normalizeLink(c.link);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({ key, ...c, origin: String(item.origin || "").trim().slice(0, 80) });
  }
  if (!entries.length) return result;

  if (!force) {
    await Promise.all(
      entries.map(async (e) => {
        const hit = await kvGet(env, LINK_CACHE_PREFIX + e.key);
        if (hit && (hit.state === "ok" || hit.state === "bad" || hit.state === "unknown")) {
          result.set(e.key, { state: hit.state, summary: hit.summary || "", checkedAt: hit.checkedAt || nowIso });
        }
      })
    );
  }

  const pending = entries.filter((e) => !result.has(e.key));
  if (!pending.length) return result;

  const counts = { ok: 0, bad: 0, unknown: 0 };
  const bases = pansouBases(env);
  if (!bases.length) {
    // 没配 PanSou 就没有校验能力：一律记 unknown（保留展示，不误杀）
    for (const e of pending) {
      result.set(e.key, { state: "unknown", summary: "not_configured", checkedAt: nowIso });
      counts.unknown++;
    }
    await recordLinkStats(env, counts, nowIso);
    return result;
  }

  const budgetEnd = deadline || now + CHECK_TOTAL_BUDGET_MS;
  const token = await pansouToken(env);
  // 来源质量：按 origin 汇总本次新鲜校验结果（ok/bad/unknown），写进 res:linkstats:v1.origins
  const originCounts = {};
  await mapLimit(pending, CHECK_CONCURRENCY, async (e) => {
    let row;
    if (budgetEnd - Date.now() < 300) {
      row = { state: "unknown", summary: "budget_exhausted", checkedAt: nowIso };
    } else {
      const r = await pansouCheckLink(bases, token, e, budgetEnd);
      row = { state: r.state, summary: r.summary || "", checkedAt: nowIso };
    }
    result.set(e.key, row);
    counts[row.state] = (counts[row.state] || 0) + 1;
    if (e.origin) {
      const oc = originCounts[e.origin] || (originCounts[e.origin] = { ok: 0, bad: 0, unknown: 0 });
      oc[row.state] = (oc[row.state] || 0) + 1;
    }
    await kvPut(
      env,
      LINK_CACHE_PREFIX + e.key,
      row,
      row.state === "unknown" ? LINK_TTL_UNKNOWN_SECONDS : LINK_TTL_OK_SECONDS
    );
  });
  await recordLinkStats(env, counts, nowIso, originCounts);
  return result;
}

/** 按链接状态稳定排序：已验证 → 未校验 → 未确认（bad 在调用前已剔除） */
function orderByLinkState(list) {
  return (Array.isArray(list) ? list : [])
    .map((x, i) => ({ x, i, r: LINK_STATE_RANK[x?.linkState] ?? LINK_STATE_RANK.unchecked }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((o) => o.x);
}

/** 被剔除（bad）的条目明细：写进缓存结果 payload.dropped，供诊断面板解释「为什么少了几条」 */
function droppedRow(item, hit, nowIso) {
  return {
    name: String(item?.name || "").slice(0, 160),
    disk: String(item?.disk || ""),
    provider: item?.provider || "cue",
    origin: String(item?.origin || ""),
    link: String(item?.link || "").slice(0, 300),
    linkSummary: String(hit?.summary || item?.linkSummary || "").slice(0, 80),
    linkCheckedAt: hit?.checkedAt || item?.linkCheckedAt || nowIso,
  };
}

function mergeDropped(prevList, addList) {
  const out = [];
  const seen = new Set();
  for (const x of [...(Array.isArray(prevList) ? prevList : []), ...(Array.isArray(addList) ? addList : [])]) {
    if (!x || typeof x !== "object") continue;
    const k = String(x.link || "") || String(x.name || "");
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out.slice(-DROPPED_MAX);
}

/** 命中缓存时：结果里的链接校验时间超过 6h 就顺带重检头部条目（KV / PanSou 校验缓存优先），并写回 v3 缓存 */
async function revalidateCachedLinks(env, payload, type, tmdbId) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  if (!items.length) return payload;
  const last = Date.parse(payload.linkCheckedAt || "");
  if (Number.isFinite(last) && Date.now() - last < LINK_RECHECK_AFTER_MS) return payload;
  const targets = items.slice(0, checkTopN(env)).filter((x) => checkableLink(x));
  if (!targets.length) return payload;
  const t0 = Date.now();
  let checked;
  try {
    checked = await checkLinks(env, targets, { force: false, deadline: Date.now() + CHECK_TOTAL_BUDGET_MS });
  } catch (_) {
    return payload;
  }
  if (!checked || !checked.size) return payload;

  const nowIso = new Date().toISOString();
  const counts = { ok: 0, bad: 0, unknown: 0 };
  const kept = [];
  const newlyDropped = [];
  for (const it of items) {
    const c = checkableLink(it);
    const hit = c ? checked.get(normalizeLink(c.link)) : null;
    if (!hit) {
      kept.push(it.linkState ? it : { ...it, linkState: "unchecked" });
      continue;
    }
    if (hit.state === "bad") {
      counts.bad++;
      newlyDropped.push(droppedRow(it, hit, nowIso));
      continue; // 已确认失效 → 淘汰，不写回缓存
    }
    counts[hit.state] = (counts[hit.state] || 0) + 1;
    kept.push({ ...it, linkState: hit.state, linkSummary: hit.summary || "", linkCheckedAt: hit.checkedAt });
  }
  const ageS = Math.max(0, Math.floor((Date.now() - Date.parse(payload.fetchedAt || 0)) / 1000)) || 0;
  const ttl = Math.max(3600, KV_TTL_SECONDS - ageS);
  const next = {
    ...payload,
    v: CACHE_VERSION,
    items: orderByLinkState(kept),
    dropped: mergeDropped(payload.dropped, newlyDropped),
    linkCheckedAt: nowIso,
    linkCheck: { ...counts, checked: counts.ok + counts.bad + counts.unknown, dropped: counts.bad, ms: Date.now() - t0, topN: targets.length },
  };
  const id = payload.tmdbId || tmdbId;
  await kvPut(env, seasonKey(type, id, payload.season), next, ttl);
  await kvPut(env, latestKey(type, id), next, ttl);
  return next;
}

/** 旧缓存（v2 / v1）条目没有 linkState，统一按 unchecked 处理 */
function normalizeCachedPayload(hit) {
  if (!hit || typeof hit !== "object") return null;
  const fix = (list) =>
    Array.isArray(list) ? list.map((x) => (x && typeof x === "object" && !x.linkState ? { ...x, linkState: "unchecked" } : x)) : [];
  if (Array.isArray(hit.items)) hit.items = fix(hit.items);
  if (Array.isArray(hit.otherSeason)) hit.otherSeason = fix(hit.otherSeason);
  return hit;
}

/** peek：剧集只有在"没指定季号"（收藏条目往往没有季号）时才退回 latest；
 *  明确指定了季号就只认这一季的缓存 —— 否则 S1 的详情页会显示 S5 的结果。
 *  新旧缓存结构兼容：v3 没有时依次回退 v2、v1（旧条目没有链接校验字段，按 unchecked 处理）。 */
async function peekCache(env, type, tmdbId, season) {
  const tail =
    type === "tv" ? (season ? `tv:${tmdbId}:s${season}` : `tv:${tmdbId}:latest`) : `movie:${tmdbId}:latest`;
  const keys = [`res:v${CACHE_VERSION}:${tail}`, `res:v2:${tail}`, `res:v1:${tail}`];
  for (const k of keys) {
    const hit = await kvGet(env, k);
    if (hit) return normalizeCachedPayload(hit);
  }
  return null;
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
  if (!target) {
    await recordEvent(env, { kind: "search_failed", error: "tmdb_unavailable", type, tmdbId });
    return { ok: false, status: 502, error: "tmdb_unavailable" };
  }

  const cacheKey = seasonKey(type, tmdbId, target.season);
  const nowIso = new Date().toISOString();
  const startedAt = Date.now();
  const deadline = startedAt + GW_TOTAL_BUDGET_MS;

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
    linkCheckedAt: null,
    linkCheck: { checked: 0, ok: 0, bad: 0, unknown: 0, dropped: 0, ms: 0, topN: 0 },
    dropped: [],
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
  const usedQueries = [];
  const errors = [];
  const psBases = pansouBases(env);

  /* ── Cue（补充来源：磁力） ── */
  const cueMerged = new Map(); // name -> { raw, base }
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
      if (!key || cueMerged.has(key)) continue;
      cueMerged.set(key, { raw: { ...raw, provider: "cue" }, base: res.base });
      added++;
    }
    return added;
  };

  /* ── PanSou（主搜索来源：网盘分享链接 + 磁力） ── */
  const psItems = [];
  const psSeen = new Set();
  const psUsedQueries = [];
  const psErrors = [];
  let psOk = false;
  let psBase = "";
  let psRaw = 0;
  const runPansou = async (q, timeoutMs) => {
    if (!psBases.length) return 0;
    const tok = await pansouToken(env);
    let added = 0;
    for (const base of psBases) {
      const remaining = deadline - Date.now();
      if (remaining < 500) {
        psErrors.push("budget_exhausted");
        break;
      }
      let r = await pansouSearch(base, q, tok, Math.min(timeoutMs, remaining));
      if (r.ok && r.items.length === 0) {
        // 异步插件"先响应再回填"：首次可能空返回，稍等后重查一次（命中服务端缓存）
        const wait = Math.min(PANSOU_RETRY_AFTER_MS, Math.max(0, deadline - Date.now() - 800));
        if (wait > 0) {
          await sleep(wait);
          r = await pansouSearch(base, q, tok, Math.min(PANSOU_RETRY_TIMEOUT_MS, Math.max(800, deadline - Date.now())));
        }
      }
      if (!r.ok) {
        psErrors.push(`${base}:${r.error}`);
        continue; // 换下一个镜像
      }
      psOk = true;
      psBase = psBase || base;
      psUsedQueries.push(q);
      psRaw += r.items.length;
      for (const it of r.items) {
        const key = normalizeLink(it.link) || it.name;
        if (!key || psSeen.has(key)) continue;
        psSeen.add(key);
        psItems.push(it);
        added++;
      }
      break;
    }
    return added;
  };

  // 首轮：PanSou 与 Cue 并发（互不等待；单家超时/失败不影响另一家结果）
  // 各来源耗时单独计时（健康检查/排障用：providers.{pansou,cue}.ms）
  let cueMs = 0;
  let psMs = 0;
  const round1Start = Date.now();
  await Promise.all([
    Promise.all(queries.map((q) => runQuery(q, deadline, GW_TIMEOUT_MS))).then(() => {
      cueMs = Date.now() - round1Start;
    }),
    Promise.all(queries.map((q) => runPansou(q, PANSOU_TIMEOUT_MS))).then(() => {
      psMs = Date.now() - round1Start;
    }),
  ]);

  // 首轮前先取一次来源质量快照（只读 KV；拿不到就按无降权处理）
  let originSnapshot = null;
  try {
    originSnapshot = await kvGet(env, LINK_STATS_KEY);
  } catch (_) {}
  const originStats = originSnapshot?.origins && typeof originSnapshot.origins === "object" ? originSnapshot.origins : null;

  const buildQuery = () => [...[...cueMerged.values()].map((x) => x.raw), ...psItems];
  const rankNow = () =>
    rankCandidates(target, buildQuery(), {
      limit: MAX_ITEMS,
      // A：来源质量反馈闭环 —— 用 res:linkstats:v1.origins 里的累计校验结果给高失效率来源降权/屏蔽
      originStats,
    });
  let ranked = rankNow();

  // 首轮 0 命中 → 补查询（别名 / 冒号前半 / 剧集"第N季"）；两家并行 + 较短超时上限
  if (ranked.items.length < MIN_ACCEPTED_FOR_NO_EXTRA && Date.now() < deadline) {
    const seenQ = [...usedQueries, ...psUsedQueries];
    const extra = [...alternateQueries(target, seenQ), ...fallbackQueries(target, seenQ)].slice(0, 4);
    if (extra.length) {
      const round2Deadline = Math.min(deadline, Date.now() + GW_ROUND2_TIMEOUT_MS);
      const round2Start = Date.now();
      await Promise.all([
        Promise.all(extra.map((q) => runQuery(q, round2Deadline, GW_ROUND2_TIMEOUT_MS))).then(() => {
          cueMs += Date.now() - round2Start;
        }),
        Promise.all(extra.slice(0, 2).map((q) => runPansou(q, Math.max(2000, round2Deadline - Date.now() + 1500)))).then(() => {
          psMs += Date.now() - round2Start;
        }),
      ]);
      ranked = rankNow();
    }
  }

  // 两个来源都失败 + 没有任何候选 → 明确报不可用（由前端显示"来源暂不可用"）
  const cueOk = usedQueries.length > errors.length;
  const anyOk = cueOk || psOk;
  if (!anyOk && !cueMerged.size && !psItems.length) {
    await recordEvent(env, { kind: "search_failed", error: "gateway_unavailable", type, tmdbId });
    return { ok: false, status: 502, error: "gateway_unavailable" };
  }

  // 补齐缺失的 magnet（搜索响应通常已带；缺了才 resolve，最多 MAX_RESOLVES 条，并行）
  let resolves = 0;
  const fillMagnet = async (item) => {
    if (item.magnet || item.link || item.provider === "pansou" || resolves >= MAX_RESOLVES) return item;
    const hit = cueMerged.get(item.name);
    if (!hit?.raw?.ref || !hit.base) return item;
    resolves++;
    const magnet = await gwResolve(hit.raw.ref, hit.base, Date.now() + GW_TIMEOUT_MS);
    return magnet ? { ...item, magnet } : item;
  };
  const items = await Promise.all(ranked.items.map(fillMagnet));
  const otherSeasonRaw = await Promise.all(ranked.otherSeason.map(fillMagnet));

  // ── Phase E：链接可用性校验（只查排序后头部 N 条的网盘链接；磁力 / ed2k 跳过）──
  // 先读 KV res:link:* 缓存（refresh=true 强制重检），未命中再并发调 PanSou /api/check/links。
  // 状态：ok → 已验证；bad → 已确认失效，从列表剔除；unknown（uncertain/unsupported/超时）→ 保留但降级、前端标「未确认」。
  const checkStart = Date.now();
  const topN = checkTopN(env);
  const checkedMap = await checkLinks(env, items.slice(0, topN), {
    force: !!refresh,
    deadline: startedAt + GW_TOTAL_BUDGET_MS,
  });
  const checkMs = Date.now() - checkStart;
  const linkCounts = { ok: 0, bad: 0, unknown: 0 };
  const markLink = (item) => {
    const c = checkableLink(item);
    const hit = c ? checkedMap.get(normalizeLink(c.link)) : null;
    if (!hit) return item.linkState ? item : { ...item, linkState: "unchecked" };
    return { ...item, linkState: hit.state, linkSummary: hit.summary || "", linkCheckedAt: hit.checkedAt };
  };
  const marked = items.map(markLink);
  for (const it of marked) {
    if (it.linkState === "ok" || it.linkState === "bad" || it.linkState === "unknown") linkCounts[it.linkState]++;
  }
  const alive = marked.filter((x) => x.linkState !== "bad");
  // 被剔除的失效链接明细（诊断面板展示「为什么少了几条」）；随结果缓存一起写入
  const dropped = marked.filter((x) => x.linkState === "bad").map((x) => droppedRow(x, null, nowIso));
  const otherSeason = otherSeasonRaw.map(markLink);

  // 单家失败时不让失败方覆盖旧缓存里该来源的有效结果（任务书 §9.7）：
  // 把旧缓存中「本次失败来源」的条目带回并标 stale，避免一次抖动把之前搜到的资源清空。
  const failedProviders = [];
  if (psBases.length && !psOk) failedProviders.push("pansou");
  if (!cueOk) failedProviders.push("cue");
  const carried = [];
  if (failedProviders.length) {
    // 兼容部署切换期：v3 还没有时回退读 v2 旧缓存
    const prev = (await kvGet(env, cacheKey)) || (await kvGet(env, cacheKey.replace(/^res:v3:/, "res:v2:")));
    if (prev && Array.isArray(prev.items)) {
      const seenIds = new Set(alive.map((x) => x.id).filter(Boolean));
      const seenKeys = new Set(alive.map((x) => normalizeLink(x.link) || x.magnet || x.name));
      for (const old of prev.items) {
        if (!old || typeof old !== "object") continue;
        const prov = old.provider === "pansou" ? "pansou" : "cue";
        if (!failedProviders.includes(prov)) continue;
        const key = normalizeLink(old.link) || old.magnet || old.name;
        if ((old.id && seenIds.has(old.id)) || seenKeys.has(key)) continue;
        if (old.id) seenIds.add(old.id);
        seenKeys.add(key);
        carried.push({ ...old, linkState: old.linkState || "unchecked", stale: true });
      }
    }
  }
  // 已验证（ok）优先，其次未校验，最后未确认（unknown）；同档保持原匹配排序
  const allItems = orderByLinkState([...alive, ...carried]).slice(0, MERGED_MAX_ITEMS);

  const psError = psOk ? "" : psErrors[0] || (psBases.length ? "empty" : "not_configured");
  const countBy = (list, p) => list.filter((x) => (x.provider || "cue") === p).length;
  const staleBy = (list, p) => list.filter((x) => x.stale && (x.provider || "cue") === p).length;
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
    // 链接校验汇总：本次检索实际产出的各状态条数（不含 carried）与耗时
    linkCheckedAt: nowIso,
    linkCheck: {
      checked: linkCounts.ok + linkCounts.bad + linkCounts.unknown,
      ok: linkCounts.ok,
      bad: linkCounts.bad,
      unknown: linkCounts.unknown,
      dropped: linkCounts.bad,
      ms: Math.round(checkMs),
      topN,
    },
    // 来源标识：每个 item 自带 provider，这里再给一份按来源汇总（含响应耗时 ms 与继承旧结果的 stale 数）
    providers: {
      pansou: {
        configured: psBases.length > 0,
        ok: psOk,
        ms: psBases.length ? Math.round(psMs) : 0,
        checkMs: psBases.length ? Math.round(checkMs) : 0,
        base: psBase || null,
        raw: psRaw,
        matched: countBy(allItems, "pansou") + countBy(otherSeason, "pansou"),
        stale: staleBy(allItems, "pansou"),
        queries: psUsedQueries,
        error: psError,
      },
      cue: {
        ok: cueOk,
        ms: Math.round(cueMs),
        gateway: gatewayBase || null,
        raw: cueMerged.size,
        matched: countBy(allItems, "cue") + countBy(otherSeason, "cue"),
        stale: staleBy(allItems, "cue"),
        error: cueOk ? "" : errors[0] || "",
      },
    },
    stats: {
      ...ranked.stats,
      queries: usedQueries.length,
      pansouRaw: psRaw,
      stale: carried.length,
      linkDropped: linkCounts.bad,
      blocked: ranked.stats.blocked || 0,
    },
    dropped,
    items: allItems.map(({ ...rest }) => rest),
    otherSeason,
    seasonsAvailable: target.seasonsAvailable,
    note,
  };

  // PanSou 最近一次检索状态（健康检查 / 排障用；即使 ok 也记录成功时间）
  if (psBases.length) {
    const prev = await kvGet(env, PANSOU_STATUS_KEY);
    const status = {
      ...(prev && typeof prev === "object" ? prev : {}),
      lastRunAt: nowIso,
      lastOk: psOk,
      base: psBase || null,
      error: psError,
      ms: Math.round(psMs),
    };
    if (psOk) status.lastOkAt = nowIso;
    else {
      status.lastErrorAt = nowIso;
      status.lastError = psError;
      status.consecFails = (Number(prev?.consecFails) || 0) + 1;
    }
    if (psOk) status.consecFails = 0;
    await kvPut(env, PANSOU_STATUS_KEY, status, 7 * 86400);
  }
  // 各 Provider 搜索成败累计（/resources/health 输出最近成功率）
  await recordSearchOutcomes(env, {
    pansou: psBases.length ? psOk : undefined,
    cue: cueOk,
  });
  // 诊断事件（B）：只在来源失败时记一条，供 /resources/diagnostics 解释「为什么少了某家的结果」
  if (psBases.length && !psOk) {
    await recordEvent(env, { kind: "provider", provider: "pansou", error: psError, type, tmdbId });
  }
  if (!cueOk) {
    await recordEvent(env, { kind: "provider", provider: "cue", error: errors[0] || "empty", type, tmdbId });
  }

  // 空结果只缓存 2 天（新片随时可能被索引收录），有结果缓存 7 天
  const ttl = allItems.length || otherSeason.length ? KV_TTL_SECONDS : 2 * 86400;
  await kvPut(env, cacheKey, payload, ttl);
  await kvPut(env, latestKey(type, tmdbId), payload, ttl);
  return { ok: true, payload };
}

/* ── 豆瓣公开片单读取（首页「转移数据 → 豆瓣想看导入」）────────────
   只抓公开页面（movie.douban.com/people/<uid>/<status>），不带 Cookie、不登录。
   豆瓣对机房 IP 可能返回 403 / 安全验证 / 跳转登录：分别返回 blocked / not_public，
   前端据此提示「打开链接复制片名，改用文字导入」。成功结果缓存 10 分钟（Cache API，不占 KV 写额度）。 */
const DOUBAN_TIMEOUT_MS = 8000;
const DOUBAN_TOTAL_BUDGET_MS = 20000;
const DOUBAN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function fetchDoubanPage(uid, status, start, deadline, attempts) {
  let lastErr = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (Date.now() >= deadline) break;
    try {
      return await fetch(doubanWishUrl(uid, status, start), {
        headers: {
          "User-Agent": DOUBAN_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(Math.max(1500, Math.min(DOUBAN_TIMEOUT_MS, deadline - Date.now()))),
      });
    } catch (e) {
      lastErr = e;
      // 首屏偶发超时（豆瓣冷连接较慢）：等 300ms 重试一次
      if (attempt + 1 < attempts) await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw lastErr || new Error("timeout");
}

async function fetchDoubanWish(uid, status, maxPages, baseStart, ctx) {
  const pages = Math.max(1, Math.min(DOUBAN_MAX_PAGES, maxPages || DOUBAN_MAX_PAGES));
  const start0 = Math.max(0, Math.min(DOUBAN_MAX_ITEMS, Math.floor((baseStart || 0) / DOUBAN_PAGE_SIZE) * DOUBAN_PAGE_SIZE));
  // 缓存键按「起始位置 + 本次页数」分开存：前端游标循环读取各段，10 分钟内重复导入直接命中
  const cacheKey = new Request(
    `https://douban-wish-cache.bloodyrex.xyz/${encodeURIComponent(uid)}/${status}/s${start0}-p${pages}`
  );
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return { status: hit.status, body: await hit.json() };
  } catch (_) {}

  const deadline = Date.now() + DOUBAN_TOTAL_BUDGET_MS;
  const items = [];
  const seen = new Set();
  const startPage = start0 / DOUBAN_PAGE_SIZE;
  let total = null;
  let totalPages = null;
  let pagesFetched = 0;

  for (let page = 0; page < pages; page += 1) {
    if (Date.now() >= deadline) break;
    if (start0 + items.length >= DOUBAN_MAX_ITEMS) break;
    if (totalPages != null && startPage + page >= totalPages) break;
    const start = start0 + page * DOUBAN_PAGE_SIZE;
    let res;
    try {
      res = await fetchDoubanPage(uid, status, start, deadline, page === 0 ? 2 : 1);
    } catch (_) {
      if (page === 0) return { status: 502, body: { ok: false, error: "fetch_failed" } };
      break;
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = String(res.headers.get("location") || "").toLowerCase();
      if (/sec\.douban\.com|captcha|sorry/.test(loc)) return { status: 502, body: { ok: false, error: "blocked" } };
      if (/accounts\.douban\.com|passport|\/login/.test(loc)) return { status: 404, body: { ok: false, error: "not_public" } };
      return { status: 502, body: { ok: false, error: "fetch_failed" } };
    }
    if (res.status === 403 || res.status === 418 || res.status === 429) {
      return { status: 502, body: { ok: false, error: "blocked" } };
    }
    if (res.status === 404) return { status: 404, body: { ok: false, error: "not_found" } };
    if (!res.ok) {
      if (page === 0) return { status: 502, body: { ok: false, error: "fetch_failed" } };
      break;
    }
    const html = await res.text();
    const parsed = parseDoubanWishHtml(html);
    if (parsed.blocked) return { status: 502, body: { ok: false, error: "blocked" } };
    if (page === 0) {
      total = parsed.total;
      totalPages = parsed.totalPages;
      if (parsed.empty) break;
    }
    pagesFetched += 1;
    for (const it of parsed.items) {
      const key = it.doubanId ? `d:${it.doubanId}` : `t:${it.title}|${it.year || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(it);
      if (start0 + items.length >= DOUBAN_MAX_ITEMS) break;
    }
    if (start0 + items.length >= DOUBAN_MAX_ITEMS) break;
    if (!parsed.items.length) {
      // 空页（超出实际页数或解析不到条目）：不再往后翻，也不推进游标
      pagesFetched = Math.max(0, pagesFetched - 1);
      break;
    }
  }

  // 游标：本次读到的末尾位置 < 片单总数且未到总上限 → 还有下一页，前端继续请求
  const nextStart = start0 + pagesFetched * DOUBAN_PAGE_SIZE;
  const totalCount = total != null ? total : (totalPages || 1) * DOUBAN_PAGE_SIZE;
  const hasMore = pagesFetched > 0 && items.length > 0 && nextStart < totalCount && nextStart < DOUBAN_MAX_ITEMS;
  const body = {
    ok: true,
    uid,
    status,
    total,
    start: start0,
    nextStart: hasMore ? nextStart : null,
    items,
    pages: pagesFetched,
    totalPages,
  };
  try {
    const resp = new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=600" },
    });
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(caches.default.put(cacheKey, resp.clone()));
  } catch (_) {}
  return { status: 200, body };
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
      // PanSou 健康探针（/api/health 是公开接口，不走认证）
      const psBases = pansouBases(env);
      const pansouHealth = [];
      for (const base of psBases) {
        const t0 = Date.now();
        const row = { base, ok: false, ms: 0, status: 0, plugins: 0, channels: 0, auth: false, error: "" };
        try {
          const res = await fetchWithTimeout(
            `${base}/api/health`,
            { headers: { Accept: "application/json" } },
            PANSOU_HEALTH_TIMEOUT_MS
          );
          row.ms = Date.now() - t0;
          row.status = res.status;
          if (res.ok) {
            const d = await res.json();
            const body = d && typeof d === "object" ? (d.data && typeof d.data === "object" ? d.data : d) : null;
            row.ok = body?.status === "ok";
            row.plugins = Number(body?.plugin_count) || 0;
            row.channels = Number(body?.channels_count) || 0;
            row.auth = !!body?.auth_enabled;
            if (!row.ok) row.error = "unhealthy";
          } else {
            row.error = `http_${res.status}`;
          }
        } catch (e) {
          row.ms = Date.now() - t0;
          row.error = e && e.name === "AbortError" ? "timeout" : "fetch_failed";
        }
        pansouHealth.push(row);
      }
      const psStatus = await kvGet(env, PANSOU_STATUS_KEY);
      // 各 Provider 最近搜索成功率（来自 res:stats:v1，累计计数，30 天过期）
      const rawStats = await kvGet(env, SEARCH_STATS_KEY);
      // 链接校验统计（Phase E：res:linkstats:v1，最近 24 小时）
      const rawLinkStats = await kvGet(env, LINK_STATS_KEY);
      const summarizeStats = (s) => {
        if (!s || typeof s !== "object") return null;
        const ok = Number(s.ok) || 0;
        const fail = Number(s.fail) || 0;
        const total = ok + fail;
        return {
          ok,
          fail,
          total,
          successRate: total ? Math.round((ok / total) * 1000) / 10 : null,
          lastRunAt: s.lastRunAt || null,
          lastOkAt: s.lastOkAt || null,
          lastFailAt: s.lastFailAt || null,
        };
      };
      return json({
        ok: results.some((r) => r.ok) || pansouHealth.some((r) => r.ok),
        worker: "resources",
        gateways: results,
        pansou: { configured: psBases.length > 0, bases: pansouHealth, lastStatus: psStatus || null },
        searchStats: {
          pansou: summarizeStats(rawStats?.pansou),
          cue: summarizeStats(rawStats?.cue),
          updatedAt: rawStats?.updatedAt || null,
        },
        linkCheck: { configured: psBases.length > 0, ...summarizeLinkStats(rawLinkStats) },
        // A：来源质量表（来自 res:linkstats:v1.origins；高失效率来源会被排序降权 / 屏蔽）
        origins: summarizeOrigins(rawLinkStats?.origins, 10),
      });
    }

    // 诊断（B）：解释「为什么只搜到这些 / 为什么少了几条」；只读 KV，不触达外部来源
    if (request.method === "GET" && path === "/resources/diagnostics") {
      const type = url.searchParams.get("type");
      const tmdbId = clampInt(url.searchParams.get("tmdbId"), 1, 100000000);
      if (type !== "movie" && type !== "tv") return json({ ok: false, error: "invalid_type" }, 400);
      if (!tmdbId) return json({ ok: false, error: "invalid_tmdb_id" }, 400);
      const season = clampInt(url.searchParams.get("season"), 1, 60);
      const hit = await peekCache(env, type, tmdbId, season);
      const rawLinkStats = await kvGet(env, LINK_STATS_KEY);
      const originsAll =
        rawLinkStats?.origins && typeof rawLinkStats.origins === "object" && !Array.isArray(rawLinkStats.origins)
          ? rawLinkStats.origins
          : {};
      const rawEvents = await kvGet(env, EVENTS_KEY);
      const events = (Array.isArray(rawEvents?.events) ? rawEvents.events : [])
        .filter((e) => e && e.tmdbId === tmdbId && e.type === type)
        .slice(-12);
      const originInfo = (origin) => {
        const s = origin && originsAll[origin];
        if (!s || typeof s !== "object") return null;
        const ok = Number(s.ok) || 0;
        const bad = Number(s.bad) || 0;
        const total = ok + bad;
        return {
          origin,
          ok,
          bad,
          unknown: Number(s.unknown) || 0,
          total,
          okRate: total ? Math.round((ok / total) * 1000) / 10 : null,
          penalty: originPenalty(s),
          blocked: isBlockedOrigin(s),
          lastCheckAt: s.lastCheckAt || null,
          lastBadAt: s.lastBadAt || null,
        };
      };
      if (!hit) {
        return json({
          ok: true,
          cached: false,
          type,
          tmdbId,
          season: season || null,
          events,
        });
      }
      const items = (Array.isArray(hit.items) ? hit.items : []).map((x) => ({
        id: String(x.id || ""),
        name: String(x.name || "").slice(0, 160),
        disk: String(x.disk || ""),
        provider: x.provider || "cue",
        origin: String(x.origin || ""),
        linkState: x.linkState || "unchecked",
        linkSummary: String(x.linkSummary || ""),
        linkCheckedAt: x.linkCheckedAt || null,
        stale: !!x.stale,
        res: Number(x.res) || 0,
      }));
      const dropped = (Array.isArray(hit.dropped) ? hit.dropped : []).map((x) => ({
        name: String(x?.name || "").slice(0, 160),
        disk: String(x?.disk || ""),
        provider: x?.provider || "cue",
        origin: String(x?.origin || ""),
        linkSummary: String(x?.linkSummary || ""),
        linkCheckedAt: x?.linkCheckedAt || null,
      }));
      const usedOrigins = [...new Set([...items, ...dropped].map((x) => x.origin).filter(Boolean))];
      const originDetails = {};
      for (const o of usedOrigins) {
        const info = originInfo(o);
        if (info) originDetails[o] = info;
      }
      const blockedOrigins = Object.keys(originsAll)
        .filter((o) => isBlockedOrigin(originsAll[o]))
        .map((o) => originInfo(o))
        .filter(Boolean);
      return json({
        ok: true,
        cached: true,
        v: hit.v || null,
        type,
        tmdbId,
        season: hit.season ?? null,
        title: hit.title || "",
        titleEn: hit.titleEn || "",
        year: hit.year || null,
        fetchedAt: hit.fetchedAt || null,
        linkCheckedAt: hit.linkCheckedAt || null,
        note: hit.note || null,
        queries: Array.isArray(hit.queries) ? hit.queries : [],
        providers: hit.providers || null,
        linkCheck: hit.linkCheck || null,
        stats: hit.stats || null,
        items,
        dropped,
        originInfo: originDetails,
        blockedOrigins,
        events,
      });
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
        const throttled = refresh && Number.isFinite(age) && age >= 0 && age < REFRESH_MIN_INTERVAL_MS;
        if (!refresh || throttled) {
          // 命中缓存时：若链接校验结果已超过 6h，顺带按 KV / PanSou 校验缓存重检头部条目并写回 v3
          let payload = existing;
          try {
            payload = (await revalidateCachedLinks(env, existing, type, tmdbId)) || existing;
          } catch (_) {}
          return json({ ...payload, ok: true, cached: true, throttled });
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

    // 懒校验（Phase E）：展开「其余 N 条」时按 id 校验链接可用性；只写 res:link:*，不改主缓存条目
    if (request.method === "POST" && path === "/resources/check") {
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
      const season = clampInt(body.season, 1, 60);
      const ids = (Array.isArray(body.ids) ? body.ids : [])
        .map((x) => String(x || "").trim())
        .filter(Boolean)
        .slice(0, CHECK_IDS_MAX);
      if (!ids.length) return json({ ok: false, error: "invalid_ids" }, 400);

      const hit = await peekCache(env, type, tmdbId, season);
      if (!hit) return json({ ok: true, results: [], checked: 0 });
      const wantedIds = new Set(ids);
      const all = [...(Array.isArray(hit.items) ? hit.items : []), ...(Array.isArray(hit.otherSeason) ? hit.otherSeason : [])];
      const wanted = all.filter((x) => x && wantedIds.has(String(x.id || "")));
      let checkedMap = new Map();
      try {
        checkedMap = await checkLinks(env, wanted, { force: body.refresh === true, deadline: Date.now() + CHECK_TOTAL_BUDGET_MS });
      } catch (_) {}
      const results = wanted.map((x) => {
        const c = checkableLink(x);
        const row = c ? checkedMap.get(normalizeLink(c.link)) : null;
        return {
          id: String(x.id || ""),
          linkState: row ? row.state : x.linkState || "unchecked",
          linkSummary: row ? row.summary || "" : x.linkSummary || "",
        };
      });
      return json({ ok: true, results, checked: results.filter((r) => r.linkState !== "unchecked").length });
    }

    if (request.method === "GET" && path === "/resources/douban/wish") {
      const uid = String(url.searchParams.get("uid") || "").trim();
      const status = String(url.searchParams.get("status") || "wish").toLowerCase();
      const pages = clampInt(url.searchParams.get("pages"), 1, DOUBAN_MAX_PAGES, DOUBAN_MAX_PAGES);
      const startRaw = clampInt(url.searchParams.get("start"), 0, DOUBAN_MAX_ITEMS, 0);
      const start = Math.floor(startRaw / DOUBAN_PAGE_SIZE) * DOUBAN_PAGE_SIZE;
      if (!isValidDoubanUid(uid)) return json({ ok: false, error: "bad_uid" }, 400);
      if (!DOUBAN_STATUSES.includes(status)) return json({ ok: false, error: "bad_status" }, 400);
      const out = await fetchDoubanWish(uid, status, pages, start, ctx);
      return json(out.body, out.status);
    }

    if (request.method === "GET") {
      return json({ status: "ok", worker: "resources" });
    }
    return json({ error: "Method not allowed" }, 405);
  },
};
