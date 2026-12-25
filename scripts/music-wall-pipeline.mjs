#!/usr/bin/env node
/**
 * Music Wall daily pipeline (Rex 2026-12-22; link resolver 2026-12-23).
 * Fetches the configured public sources (RSS feeds, Modern Jazz Today WP REST
 * albums, Apple Music most-played albums chart JSON), keeps per-source
 * identity, dedups works across sources, accumulates history, resolves direct
 * platform links + Apple 30s previews (scripts/music-wall-resolver.mjs), and
 * writes public/api/music-wall.json + music-wall-sources.json.
 *
 * Isolation: each source is fetched/parsed independently. A failed source keeps
 * its previous records (stale) and logs the failure without touching others.
 * No private API / cookie / paid service; only public RSS / public REST / chart JSON.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";
import { MUSIC_WALL_SOURCES, SOURCE_BY_ID } from "../config/music-wall.config.js";
import { makeWorkId, todayStr, musicTextKey } from "../src/utils/musicWall.js";
import {
  parseRss,
  classifyItem,
  mergeWallData,
  inferGenres,
  inferThemes,
  detectWorkType,
  stripHtml,
  mjtAlbumToItem,
  appleChartToItems,
  appleChartKey,
} from "./music-wall-lib.mjs";
import { resolveWorkLinks, summarizeLinks } from "./music-wall-resolver.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const API_DIR = join(ROOT, "public", "api");
const DATA_PATH = join(API_DIR, "music-wall.json");
const SOURCES_PATH = join(API_DIR, "music-wall-sources.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function readJson(path, fallback) {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback; } catch { return fallback; }
}

async function fetchText(url, { timeout = 15000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: "follow",
      // Keep headers minimal: Bandcamp's edge returns a JS challenge when
      // UA + Accept are combined from a datacenter client.
      headers: { "User-Agent": UA },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Fallback transport (curl is available on GitHub ubuntu runners + local). */
function fetchViaCurl(url, timeoutSec = 20) {
  return execFileSync("curl", ["-sSL", "--max-time", String(timeoutSec), "-A", UA, url], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: (timeoutSec + 5) * 1000,
  });
}

async function fetchRssText(url) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const xml = await fetchText(url);
      if (/<rss|<feed/i.test(xml)) return xml;
      lastErr = new Error("response is not RSS/Atom (bot challenge?)");
    } catch (e) {
      lastErr = e;
    }
    try {
      const xml = fetchViaCurl(url);
      if (/<rss|<feed/i.test(xml)) return xml;
      lastErr = new Error(/just a moment|client challenge|cf-challenge/i.test(xml) ? "bot challenge HTML (Cloudflare)" : "curl response is not RSS/Atom");
    } catch (e) {
      lastErr = e;
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 700 + attempt * 500));
  }
  throw lastErr || new Error("fetch failed");
}

/** JSON fetch with retries + curl fallback (MJT REST / Apple chart JSON). */
async function fetchJson(url) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const txt = await fetchText(url);
      if (/^\s*[\[{]/.test(txt)) return JSON.parse(txt);
      lastErr = new Error(/just a moment|client challenge|cf-challenge/i.test(txt) ? "bot challenge HTML" : "response is not JSON");
    } catch (e) {
      lastErr = e;
    }
    try {
      const txt = fetchViaCurl(url);
      if (/^\s*[\[{]/.test(txt)) return JSON.parse(txt);
      lastErr = new Error(/just a moment|client challenge|cf-challenge/i.test(txt) ? "bot challenge HTML (Cloudflare)" : "curl response is not JSON");
    } catch (e) {
      lastErr = e;
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 800 + attempt * 600));
  }
  throw lastErr || new Error("fetch failed");
}

function sourceUrls(source) {
  return [
    ...(source.feeds || []).map((f) => f.url),
    ...(source.restAlbums ? [source.restAlbums] : []),
    ...((source.charts || []).map((c) => c.url)),
  ];
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length || 1) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

function decodeHtmlAttr(s) {
  return stripHtml(s);
}

/** Public article metadata (title / og:description / og:image) — no LLM, no paywall bypass. */
async function fetchPageMeta(url) {
  try {
    const html = await fetchText(url, { timeout: 12000 });
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
    const meta = (prop) => {
      const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i")) ||
        html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, "i"));
      return m ? decodeHtmlAttr(m[1]) : "";
    };
    const jsonld = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n");
    return {
      title: decodeHtmlAttr(title),
      ogTitle: meta("og:title"),
      description: meta("og:description") || meta("description"),
      image: meta("og:image") || meta("twitter:image"),
      jsonld,
    };
  } catch (e) {
    return null;
  }
}

const BOILERPLATE = /^The post .+ appeared first on .+\.?$/i;

async function enrichCollected(sourceId, collected, linkMetaCache) {
  const getMeta = async (url) => {
    if (!url) return null;
    if (!linkMetaCache.has(url)) linkMetaCache.set(url, await fetchPageMeta(url));
    return linkMetaCache.get(url);
  };

  if (sourceId === "pitchfork") {
    const workItems = collected.filter((c) => c.kind === "work" && c.work && !c.work.artist);
    await mapLimit(workItems, 5, async (c) => {
      const meta = await getMeta(c.article.url);
      if (meta?.title) {
        const m = meta.title.match(/^(.+?):\s*(.+?)\s+Album Review\s*\|\s*Pitchfork/i);
        if (m) {
          c.work.artist = m[1].trim();
          c.work.title = m[2].trim();
        }
      }
      // Fallback: og:title often "artistslug: Album" or "Artist: Album"
      if (!c.work.artist && meta?.ogTitle) {
        const m = meta.ogTitle.match(/^(.+?):\s*(.+)$/);
        if (m) { c.work.artist = m[1].trim(); c.work.title = m[2].trim(); }
      }
      if (c.work.artist) c.work.id = makeWorkId(c.work.artist, c.work.title);
      const text = `${c.work.artist} ${c.work.title} ${c.article.excerpt} ${(c.article.sourceCategories || []).join(" ")}`;
      c.work.autoTags = inferGenres(text);
      c.work.themes = inferThemes(text, c.article.sourceCategories);
      if (!c.work.cover && meta?.image) {
        c.work.cover = meta.image;
        c.work.sources[0].image = meta.image;
      }
    });
  }

  if (sourceId === "stereogum") {
    const items = collected.filter((c) => (c.kind === "work" || c.kind === "special") && c.article);
    await mapLimit(items, 4, async (c) => {
      const meta = await getMeta(c.article.url);
      if (!meta) return;
      if (meta.description && !BOILERPLATE.test(meta.description)) {
        c.article.excerpt = meta.description.slice(0, 280);
        if (c.kind === "work" && c.work) {
          c.work.sources[0].excerpt = c.article.excerpt;
          const text = `${c.work.artist} ${c.work.title} ${meta.description} ${(c.article.sourceCategories || []).join(" ")}`;
          c.work.workType = detectWorkType(`${c.work.title} ${meta.description}`, "single");
          c.work.autoTags = inferGenres(text);
          c.work.themes = inferThemes(text, c.article.sourceCategories);
        } else if (c.kind === "special" && c.article) {
          const text = `${c.article.title} ${meta.description} ${(c.article.sourceCategories || []).join(" ")}`;
          c.article.autoTags = inferGenres(text);
          c.article.themes = inferThemes(text, c.article.sourceCategories);
        }
      }
      if (!c.article.image && meta.image) c.article.image = meta.image;
      if (c.kind === "work" && c.work && !c.work.cover && meta.image) {
        c.work.cover = meta.image;
        c.work.sources[0].image = meta.image;
      }
    });
  }

  if (sourceId === "bandcamp") {
    // RSS descriptions usually carry the article image; fill missing covers only.
    const missing = collected.filter((c) => c.kind === "work" && c.work && !c.work.cover);
    await mapLimit(missing, 4, async (c) => {
      const meta = await getMeta(c.article.url);
      if (meta?.image) {
        c.work.cover = meta.image;
        c.work.sources[0].image = meta.image;
      }
    });
  }

  if (sourceId === "modernjazztoday") {
    // Covers come from the REST `_embedded` featured media; page meta is only
    // a fallback for any album where the embedded image is missing.
    const missing = collected.filter((c) => c.kind === "work" && c.work && !c.work.cover);
    await mapLimit(missing, 3, async (c) => {
      const meta = await getMeta(c.article.url);
      if (meta?.image) {
        c.work.cover = meta.image;
        c.work.sources[0].image = meta.image;
      }
    });
  }
  return collected;
}

async function fetchSource(source, today, existing, previousSource, linkMetaCache) {
  const startedAt = new Date().toISOString();
  const prevSuccess = previousSource?.lastSuccessAt || null;
  const errors = [];

  let itemsByFeed = [];
  let liveOk = false;
  for (const feed of source.feeds || []) {
    try {
      const xml = await fetchRssText(feed.url);
      const parsed = parseRss(xml);
      if (!parsed.length) throw new Error("feed has 0 items");
      itemsByFeed.push(...parsed.map((it) => ({ it, feed })));
    } catch (e) {
      errors.push(`${feed.url} — ${e.message || "fetch failed"}`);
    }
  }
  // Modern Jazz Today: weekly Featured Release albums via the public WP REST API.
  if (source.restAlbums) {
    try {
      const arr = await fetchJson(source.restAlbums);
      const list = Array.isArray(arr) ? arr : [];
      if (!list.length) throw new Error("REST returned 0 albums");
      for (const album of list) {
        const it = mjtAlbumToItem(album);
        if (it) itemsByFeed.push({ it, feed: { section: "Featured Release" } });
      }
    } catch (e) {
      errors.push(`${source.restAlbums} — ${e.message || "fetch failed"}`);
    }
  }
  // Apple Music: public most-played albums charts across storefronts. The same
  // album charting in several regions is recorded once (first region wins).
  const chartSeen = new Set();
  for (const chart of source.charts || []) {
    try {
      const json = await fetchJson(chart.url);
      const items = appleChartToItems(json, chart.label || String(chart.region || "").toUpperCase(), today);
      if (!items.length) throw new Error("chart has 0 items");
      for (const it of items) {
        const key = appleChartKey(it);
        if (chartSeen.has(key)) continue;
        chartSeen.add(key);
        itemsByFeed.push({ it, feed: { section: `Most-Played Albums · ${chart.label}` } });
      }
    } catch (e) {
      errors.push(`${chart.url} — ${e.message || "fetch failed"}`);
    }
  }
  if (itemsByFeed.length) liveOk = true;

  // Quietus fallback: live fetch blocked AND no records in existing data yet
  let usedSeed = false;
  if (!liveOk && source.seedFile) {
    const hasExistingForSource = (existing?.works || []).some((w) => (w.sources || []).some((s) => s.source === source.id)) ||
      (existing?.specials || []).some((s) => s.source === source.id);
    if (!hasExistingForSource) {
      const seed = readJson(join(ROOT, source.seedFile), null);
      if (seed?.items?.length) {
        itemsByFeed.push(...seed.items.map((it) => ({ it: { ...it, description: it.description || "", categories: it.categories || [], image: it.image || "", pubDate: it.pubDate || "", author: it.author || "", link: it.link, title: it.title }, feed: { section: "All" } })));
        usedSeed = true;
        errors.push(`live fetch failed (${errors.join("; ") || "blocked"}) — using verified RSS snapshot captured ${seed.capturedAt}`);
      }
    }
  }

  const collected = [];
  if (liveOk || usedSeed) {
    for (const { it, feed } of itemsByFeed) {
      try {
        const c = classifyItem(source.id, it, feed.section, today);
        // Respect paywall/subscriber-only links: keep no full/extra content (skip entirely)
        if (c.article && /\/subscriber-area\/|\/subscribers\/?/i.test(c.article.url)) continue;
        collected.push(c);
      } catch (e) {
        errors.push(`parse item failed: ${e.message}`);
      }
    }
    await enrichCollected(source.id, collected, linkMetaCache);
  }

  const ok = liveOk || usedSeed;
  const workCount = collected.filter((c) => c.kind === "work").length;
  const status = {
    id: source.id,
    name: source.name,
    home: source.home,
    feedUrls: sourceUrls(source),
    status: liveOk ? "ok" : usedSeed ? "fallback" : (prevSuccess ? "stale" : "error"),
    lastAttemptAt: startedAt,
    lastSuccessAt: liveOk ? startedAt : (usedSeed ? readJson(join(ROOT, source.seedFile), {})?.capturedAt || prevSuccess : prevSuccess),
    itemCount: itemsByFeed.length,
    workCount,
    articleCount: collected.filter((c) => c.kind === "special" || c.kind === "news").length,
    errors,
    usedSeed,
  };
  return { collected, status };
}

/* ───────────── 中文汉化（2026-12-25，Rex：A+B，取消本地 Ollama） ─────────────
 * 音乐墙的乐评/来源标题/摘要/栏目名都是 RSS 英文原文。这里把**去重后**的待译文本
 * 通过 Worker 的 /intelligence/translate-texts（DeepSeek）批量翻成简体中文，
 * 结果按原文 FNV-1a 存进 doc.zhMap；前端中文界面查表取译文（src/utils/musicWall.js
 * 的 musicText），缺译文/英文界面一律回退原文。
 * 增量：命中的 key 不再重复翻译；每次运行有请求预算，历史积压会在多日里自动追平。
 */
const WORKER_BASE_URL = process.env.WORKER_BASE_URL || "https://api.bloodyrex.xyz";
const ZH_MAX_REQUESTS = Number(process.env.MUSIC_ZH_MAX_REQUESTS || 90);
const ZH_BATCH_SIZE = 12;

const hasCjk = (t) => /[\u3400-\u9fff]/.test(String(t || ""));

function needsZh(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length < 3 || t.length > 1500) return false;
  if (/^https?:\/\//i.test(t)) return false;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  const cjk = (t.match(/[\u3400-\u9fff]/g) || []).length;
  return latin >= 6 && latin > cjk * 2;
}

/** 按展示优先级收集待译文本：作品 → 来源记录 → 特别企划 → 文章 */
function collectMusicTexts(doc) {
  const out = [];
  const seen = new Set();
  const push = (text) => {
    if (typeof text !== "string") return; // work.review 是布尔标记，不是文本
    const t = text.replace(/\s+/g, " ").trim();
    if (!needsZh(t)) return;
    const key = musicTextKey(t);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ key, text: t });
  };
  for (const w of doc.works || []) {
    push(w.review); push(w.highlight); push(w.summary);
    for (const src of w.sources || []) { push(src.articleTitle); push(src.excerpt); push(src.sourceCategory); }
  }
  for (const sp of doc.specials || []) { push(sp.title); push(sp.excerpt); push(sp.sourceCategory); }
  for (const a of doc.articles || []) { push(a.title); push(a.excerpt); push(a.sourceCategory); }
  return out;
}

async function translateBatchRemote(texts, { timeout = 60000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(`${WORKER_BASE_URL}/intelligence/translate-texts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data?.translations)) throw new Error("bad response");
    return data.translations;
  } finally {
    clearTimeout(timer);
  }
}

export async function applyMusicTranslations(doc, { maxRequests = ZH_MAX_REQUESTS, batchSize = ZH_BATCH_SIZE } = {}) {
  if (!doc || typeof doc !== "object") return { translated: 0, pending: 0, requests: 0, failed: 0 };
  const zhMap = (doc.zhMap && typeof doc.zhMap === "object") ? doc.zhMap : {};
  // zhSkip：纯专有名词（专辑名/艺人名，模型按规则保留原文）——记下来避免每次重复请求
  const zhSkip = new Set(Array.isArray(doc.zhSkip) ? doc.zhSkip : []);
  const wanted = collectMusicTexts(doc);
  const wantedKeys = new Set(wanted.map((x) => x.key));
  for (const k of Object.keys(zhMap)) if (!wantedKeys.has(k)) delete zhMap[k]; // 清掉不再被引用的旧译文
  for (const k of [...zhSkip]) if (!wantedKeys.has(k) || hasCjk(zhMap[k])) zhSkip.delete(k);

  const pending = wanted.filter((x) => !hasCjk(zhMap[x.key]) && !zhSkip.has(x.key));
  // 按「条数 ≤ batchSize 且总字符 ≤ ZH_MAX_BATCH_CHARS」组批，避免长摘要把 DeepSeek 输出顶爆
  const batches = [];
  let cur = [], curChars = 0;
  for (const item of pending) {
    const len = item.text.length;
    if (cur.length && (cur.length >= batchSize || curChars + len > 3600)) {
      batches.push(cur); cur = []; curChars = 0;
    }
    cur.push(item); curChars += len;
  }
  if (cur.length) batches.push(cur);

  let translated = 0, requests = 0, failed = 0;
  for (const batch of batches) {
    if (requests >= maxRequests) break;
    requests++;
    try {
      const out = await translateBatchRemote(batch.map((b) => b.text));
      let ok = 0;
      batch.forEach((b, idx) => {
        const zh = String(out[idx] || "").trim();
        if (zh && hasCjk(zh)) { zhMap[b.key] = zh; translated++; ok++; return; }
        // 模型返回了非空结果但没有中文 → 视为专有名词（保留原文），记入 zhSkip 不再重试
        if (zh) { zhSkip.add(b.key); ok++; }
      });
      if (!ok) failed++;
    } catch (e) {
      failed++;
      console.warn(`  zh batch ${requests} failed: ${e.message}`);
      if (failed >= 3) break; // 连续失败就收手，留给下一次运行
    }
  }
  doc.zhMap = zhMap;
  if (zhSkip.size) doc.zhSkip = [...zhSkip]; else delete doc.zhSkip;
  return { translated, pending: pending.length, requests, failed, mapSize: Object.keys(zhMap).length, skipped: zhSkip.size };
}

export async function runMusicWallPipeline({ now = new Date() } = {}) {
  const today = todayStr(now);
  const nowIso = now.toISOString();
  mkdirSync(API_DIR, { recursive: true });
  const existing = readJson(DATA_PATH, { works: [], specials: [], articles: [] });
  const prevSourcesDoc = readJson(SOURCES_PATH, { sources: {}, failures: [] });
  const prevSources = prevSourcesDoc.sources || {};
  const linkMetaCache = new Map();

  const results = [];
  for (const source of MUSIC_WALL_SOURCES) {
    try {
      const r = await fetchSource(source, today, existing, prevSources[source.id], linkMetaCache);
      results.push({ source, ...r });
    } catch (e) {
      results.push({
        source,
        collected: [],
        status: {
          id: source.id, name: source.name, home: source.home,
          feedUrls: sourceUrls(source),
          status: prevSources[source.id]?.lastSuccessAt ? "stale" : "error",
          lastAttemptAt: nowIso,
          lastSuccessAt: prevSources[source.id]?.lastSuccessAt || null,
          itemCount: 0, workCount: 0, articleCount: 0,
          errors: [String(e.message || e)], usedSeed: false,
        },
      });
    }
  }

  const collected = results.flatMap((r) => r.collected);

  const merged = mergeWallData({ existing, collected, today });

  // Direct platform links + Apple previews (cached on each work; budgeted).
  let linkStats = { resolved: 0, apple: 0, preview: 0, netease: 0, failed: 0, examined: 0 };
  try {
    linkStats = await resolveWorkLinks(merged.works, { today });
  } catch (e) {
    console.warn("Music Wall link resolver failed:", e.message);
  }
  const linkSummary = summarizeLinks(merged.works);
  // Recompute sourceTags/categories are unaffected by links; category counts below.
  const categoryCounts = {};
  for (const w of merged.works) for (const c of w.categories || []) categoryCounts[c] = (categoryCounts[c] || 0) + 1;

  const sourcesMap = {};
  const failures = [...(prevSourcesDoc.failures || [])];
  for (const r of results) {
    const totalWorks = merged.works.filter((w) => (w.sources || []).some((s) => s.source === r.source.id)).length;
    sourcesMap[r.source.id] = { ...r.status, totalWorks };
    if (r.status.errors?.length) {
      failures.push({ at: nowIso, source: r.source.id, errors: r.status.errors.slice(0, 4) });
    }
  }
  const sourcesDoc = {
    updated: nowIso,
    sources: sourcesMap,
    failures: failures.slice(-40),
  };

  const wallsDoc = {
    updated: today,
    updatedAt: nowIso,
    schemaVersion: 1,
    stats: {
      works: merged.works.length,
      specials: merged.specials.length,
      articles: merged.articles.length,
      newWorks: merged.newWorks,
      updatedWorks: merged.updatedWorks,
      bySource: Object.fromEntries(results.map((r) => [r.source.id, {
        status: r.status.status,
        itemCount: r.status.itemCount,
        workCount: r.status.workCount,
      }])),
      links: { ...linkStats, ...linkSummary },
      categories: categoryCounts,
    },
    works: merged.works,
    specials: merged.specials,
    articles: merged.articles,
  };

  // 中文汉化（增量；失败不影响数据落盘）——先继承上一版的 zhMap/zhSkip，只补新文本
  if (existing?.zhMap && typeof existing.zhMap === "object") wallsDoc.zhMap = existing.zhMap;
  if (Array.isArray(existing?.zhSkip)) wallsDoc.zhSkip = existing.zhSkip;
  try {
    const zh = await applyMusicTranslations(wallsDoc);
    console.log(`· music zh: +${zh.translated} translated / ${zh.pending} pending / ${zh.requests} requests / map=${zh.mapSize}`);
  } catch (e) {
    console.warn("Music Wall translation failed:", e.message);
  }

  writeFileSync(DATA_PATH, JSON.stringify(wallsDoc, null, 2) + "\n", "utf8");
  writeFileSync(SOURCES_PATH, JSON.stringify(sourcesDoc, null, 2) + "\n", "utf8");
  return { wallsDoc, sourcesDoc };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain && process.argv.includes("--translate-only")) {
  // 只跑汉化：读现有 music-wall.json → 增量翻译 → 写回（不重新抓源）
  (async () => {
    const t0 = Date.now();
    const doc = readJson(DATA_PATH, null);
    if (!doc) { console.error("music-wall.json not found"); process.exit(1); }
    const zh = await applyMusicTranslations(doc);
    writeFileSync(DATA_PATH, JSON.stringify(doc, null, 2) + "\n", "utf8");
    console.log(`OK music zh-only — +${zh.translated} translated, ${zh.requests} requests, ${zh.pending - zh.translated} pending, map=${zh.mapSize} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  })().catch((e) => { console.error("translate-only failed:", e); process.exit(1); });
} else if (isMain) {
  const t0 = Date.now();
  runMusicWallPipeline()
    .then(({ wallsDoc, sourcesDoc }) => {
      console.log(`OK music-wall — ${wallsDoc.stats.works} works (+${wallsDoc.stats.newWorks} new / ${wallsDoc.stats.updatedWorks} updated), ${wallsDoc.stats.specials} specials, ${wallsDoc.stats.articles} articles in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      const lk = wallsDoc.stats.links || {};
      console.log(`  links: apple=${lk.apple ?? 0} preview=${lk.preview ?? 0} netease=${lk.netease ?? 0} checked=${lk.checked ?? 0}/${lk.total ?? 0} missingBoth=${lk.missingBoth ?? 0} (this run resolved=${lk.resolved ?? 0})`);
      for (const [id, s] of Object.entries(sourcesDoc.sources)) {
        console.log(`· ${id}: ${s.status} items=${s.itemCount} works=${s.workCount}${s.errors?.length ? ` errors=${s.errors.join(" | ").slice(0, 160)}` : ""}`);
      }
    })
    .catch((e) => {
      console.error("Music Wall pipeline failed:", e);
      process.exit(1);
    });
}
