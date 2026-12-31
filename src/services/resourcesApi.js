// 影视资源检索 API（Cloudflare Worker: /resources/*）
// 所有调用带超时；错误用 error.code 传回给 UI 显示对应文案。
const apiBaseUrl = "https://api.bloodyrex.xyz";

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function makeError(code, status) {
  const err = new Error(code);
  err.code = code;
  err.status = status || 0;
  return err;
}

/** 详情页 peek：只读 KV 缓存（不触达外部网关）。没缓存时返回 { cached:false } */
export async function peekResources({ type, tmdbId, season = 0 }) {
  const params = new URLSearchParams({ type, tmdbId: String(tmdbId) });
  if (season) params.set("season", String(season));
  const res = await fetchWithTimeout(`${apiBaseUrl}/resources/cache?${params.toString()}`, { method: "GET" }, 8000);
  if (!res.ok) throw makeError(`http_${res.status}`, res.status);
  return res.json();
}

/** 主动检索：refresh=true 强制绕过缓存（Worker 侧还有 60s 节流） */
export async function searchResources({ type, tmdbId, season = 0, refresh = false }) {
  const body = { type, tmdbId: Number(tmdbId) };
  if (season) body.season = Number(season);
  if (refresh) body.refresh = true;
  const res = await fetchWithTimeout(
    `${apiBaseUrl}/resources/search`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    25000
  );
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  if (!res.ok || data?.ok === false) {
    throw makeError(data?.error || `http_${res.status}`, res.status);
  }
  return data;
}

/** 诊断（B）：只读 KV 缓存与统计，解释「为什么是这些结果 / 为什么少了几条」 */
export async function fetchResourceDiagnostics({ type, tmdbId, season = 0 }) {
  const params = new URLSearchParams({ type, tmdbId: String(tmdbId) });
  if (season) params.set("season", String(season));
  const res = await fetchWithTimeout(
    `${apiBaseUrl}/resources/diagnostics?${params.toString()}`,
    { method: "GET" },
    8000
  );
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  if (!res.ok || data?.ok === false) {
    throw makeError(data?.error || `http_${res.status}`, res.status);
  }
  return data;
}

/** 懒校验（Phase E）：展开其余条目时按 id 校验链接可用性（最多 10 条），返回 [{id, linkState, linkSummary}] */
export async function checkResources({ type, tmdbId, season = 0, ids = [] }) {
  const body = { type, tmdbId: Number(tmdbId), ids: Array.isArray(ids) ? ids.slice(0, 10) : [] };
  if (season) body.season = Number(season);
  const res = await fetchWithTimeout(
    `${apiBaseUrl}/resources/check`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    12000
  );
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  if (!res.ok || data?.ok === false) {
    throw makeError(data?.error || `http_${res.status}`, res.status);
  }
  return data;
}
