#!/usr/bin/env node
/**
 * Editorial RSS → movie / TV recommendations pipeline (Rex 2026-12-23).
 *
 * Runs inside scripts/fetch-intelligence-data.js BEFORE the movies/tv sections
 * are filtered / old-work-gated / weekly-locked:
 *   1. fetch enabled editorial RSS sources independently (timeout + retries +
 *      curl fallback, per-source status/errors, one failing feed never blocks
 *      the others);
 *   2. extract one clear work candidate per article from title/summary;
 *   3. resolve candidates to TMDB (movie/tv, strict exact-title match + media
 *      hint, zh metadata; cached in state), attach the resolved card fields;
 *   4. merge every mention into an accumulated state file, dedupe by
 *      mediaType:tmdbId and by article URL, keep all RSS source records;
 *   5. re-classify every work daily by TMDB date (This Week / Upcoming /
 *      Now Playing·Ongoing, Monday week) and drop invalid/expired works;
 *   6. return the state so the intelligence pipeline can merge active works
 *      into movies.json / tv.json before weekly continuity locks them.
 *
 * State: public/api/rss-intel.json (works + resolved TMDB cache);
 *        public/api/rss-intel-sources.json (per-source fetch status).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { execFileSync } from "child_process";
import {
  INTEL_RSS_SOURCES,
  INTEL_RSS_POLICY,
  activeRssSourceIds,
} from "../config/intel-rss.config.js";
import { OLD_WORK_POLICY } from "../config/old-work-policy.js";
import { parseRss, toIsoDate } from "./music-wall-lib.mjs";
import {
  extractRssWorkCandidates,
  cleanRssText,
  mergeRssSource,
  rssWorkKey,
  rssIndependentMentions,
  scoreRssWork,
  classifyRssWork,
  rssWeekBounds,
  normRssTitle,
} from "./intel-rss-lib.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const RSS_STATE_FILE = "rss-intel.json";
export const RSS_SOURCES_FILE = "rss-intel-sources.json";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(path, fallback) {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback; } catch { return fallback; }
}

function writeJsonIfChanged(path, obj) {
  const next = JSON.stringify(obj, null, 2) + "\n";
  let prev = null;
  try { if (existsSync(path)) prev = readFileSync(path, "utf8"); } catch {}
  if (prev === next) return false;
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, next, "utf8");
  return true;
}

async function fetchText(url, { timeout = INTEL_RSS_POLICY.fetchTimeoutMs } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function fetchViaCurl(url, timeoutSec = 20) {
  return execFileSync("curl", ["-sSL", "--max-time", String(timeoutSec), "-A", UA, url], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: (timeoutSec + 5) * 1000,
  });
}

async function fetchFeedText(url) {
  let lastErr = null;
  for (let attempt = 0; attempt < INTEL_RSS_POLICY.fetchRetries; attempt++) {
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
    if (attempt < INTEL_RSS_POLICY.fetchRetries - 1) await sleep(700 + attempt * 600);
  }
  throw lastErr || new Error("fetch failed");
}

async function fetchResolve(workerBase, query, hint, year) {
  const q = new URLSearchParams({ title: query, hint: hint || "any" });
  if (year) q.set("year", String(year));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), INTEL_RSS_POLICY.resolveTimeoutMs);
  try {
    const res = await fetch(`${workerBase}/intelligence/rss-resolve?${q.toString()}`, {
      signal: ctl.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`rss-resolve HTTP ${res.status}`);
    const data = await res.json();
    if (!data || typeof data.found !== "boolean") throw new Error("rss-resolve invalid response");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function ageDays(dateStr, today) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(dateStr || ""))) return Infinity;
  const then = Date.parse(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  const now = Date.parse(`${String(today).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(then) || !Number.isFinite(now)) return Infinity;
  return Math.floor((now - then) / 86400000);
}

function cacheFresh(entry, today) {
  if (!entry) return false;
  const age = ageDays(entry.checkedAt, today);
  return entry.found ? age < INTEL_RSS_POLICY.resolvedTtlDays : age < INTEL_RSS_POLICY.notFoundRetryDays;
}

function resolveCacheKey(hint, query, year) {
  return `${hint || "any"}|${normRssTitle(query)}|${year || ""}`;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit || 1, items.length || 1)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

function mergeIntoWork(worksByKey, resolved, source, article, kind, today) {
  const mt = resolved.mediaType;
  const item = resolved.item;
  if (!["movie", "tv"].includes(mt) || !item || item.tmdbId == null) return null;
  const key = rssWorkKey(mt, item.tmdbId);
  let work = worksByKey.get(key);
  const firstSeen = work?.firstSeen || today;
  const rssSources = work?.rssSources ? [...work.rssSources] : [];
  work = {
    ...(work || {}),
    ...item,
    mediaType: mt,
    tmdbId: item.tmdbId,
    key,
    firstSeen,
    lastSeen: today,
    rssSources,
  };
  const record = {
    sourceId: source.id,
    sourceName: source.name,
    quality: source.quality,
    kind,
    articleTitle: cleanRssText(article.title),
    url: article.link,
    publishedAt: toIsoDate(article.pubDate) || `${today}T00:00:00.000Z`,
    firstSeen: today,
  };
  mergeRssSource(work, record, today);
  work.rssMentions = rssIndependentMentions(work);
  work.rssScore = scoreRssWork(work, today).score;
  worksByKey.set(key, work);
  return work;
}

/**
 * Collect RSS → resolve → merge state. Never throws on a single feed failure.
 * @returns {{ state: object, sourcesDoc: object, changed: boolean }}
 */
export async function collectIntelRss({
  today,
  apiDir,
  workerBase = process.env.WORKER_BASE_URL || "https://api.bloodyrex.xyz",
  env = process.env,
  sources = INTEL_RSS_SOURCES,
  log = console.log,
} = {}) {
  if (!today) today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  const nowIso = new Date().toISOString();
  const statePath = join(apiDir, RSS_STATE_FILE);
  const sourcesPath = join(apiDir, RSS_SOURCES_FILE);
  const prevState = readJson(statePath, { works: [], resolved: {} });
  const prevSourcesDoc = readJson(sourcesPath, { sources: {}, failures: [] });

  const worksByKey = new Map();
  for (const w of prevState.works || []) {
    if (w && w.key) worksByKey.set(w.key, { ...w });
  }
  const resolvedCache = { ...(prevState.resolved || {}) };
  const activeIds = activeRssSourceIds(env, sources);
  const activeSet = new Set(activeIds);

  // 1) Fetch all configured sources independently (concurrently, isolated).
  const fetched = await Promise.all(sources.map(async (source) => {
    const enabled = activeSet.has(source.id);
    if (!enabled) {
      return {
        source,
        disabled: true,
        items: [],
        reason: source.enabled === false ? (source.disabledReason || "disabled") : "disabled by env/config",
      };
    }
    try {
      const xml = await fetchFeedText(source.feed);
      const items = parseRss(xml);
      if (!items.length) throw new Error("feed has 0 items");
      return { source, items };
    } catch (e) {
      return { source, error: e.message || String(e), items: [] };
    }
  }));

  // 2) Extract article work candidates per source.
  const articles = [];
  const statuses = {};
  const failures = [...(prevSourcesDoc.failures || [])];
  for (const f of fetched) {
    const s = f.source;
    const prev = prevSourcesDoc.sources?.[s.id] || {};
    const st = {
      id: s.id,
      name: s.name,
      home: s.home,
      feed: s.feed,
      media: s.media,
      quality: s.quality,
      enabled: activeSet.has(s.id),
      status: "ok",
      lastAttemptAt: nowIso,
      lastSuccessAt: prev.lastSuccessAt || null,
      itemCount: 0,
      extractedCount: 0,
      matchedCount: 0,
      newWorks: 0,
      errors: [],
      usedFallback: false,
    };
    if (f.disabled) {
      st.status = "disabled";
      st.errors = [f.reason || "disabled"];
      statuses[s.id] = st;
      continue;
    }
    if (f.error) {
      st.status = prev.lastSuccessAt ? "stale" : "error";
      st.errors = [f.error];
      st.itemCount = 0;
      statuses[s.id] = st;
      failures.push({ at: nowIso, source: s.id, errors: [f.error].slice(0, 4) });
      log(`[RSS] ${s.id}: ${st.status} — ${f.error}`);
      continue;
    }
    st.lastSuccessAt = nowIso;
    st.itemCount = f.items.length;
    const minYear = Number(today.slice(0, 4)) - 1;
    for (const item of f.items) {
      if (!item || !item.link) continue;
      const ext = extractRssWorkCandidates(item, s);
      if (!ext) continue;
      const candidates = ext.candidates.filter((c) => !(c.year && c.year < minYear));
      if (!candidates.length) continue;
      st.extractedCount++;
      articles.push({ source: s, item, kind: ext.kind, candidates, status: st });
    }
    statuses[s.id] = st;
  }

  // 3) Resolve candidates to TMDB via Worker (cached + budgeted + concurrency).
  let budgetUsed = 0;
  const inflight = new Map();
  const resolveErrors = [];
  const results = await mapLimit(articles, INTEL_RSS_POLICY.resolveConcurrency, async (article) => {
    for (const cand of article.candidates) {
      const hint = article.source.media || "any";
      const key = resolveCacheKey(hint, cand.query, cand.year);
      let entry = resolvedCache[key];
      if (entry && cacheFresh(entry, today)) {
        if (entry.found && entry.item) return { article, resolved: entry };
        continue;
      }
      if (entry && cacheFresh(entry, today) && !entry.found) continue;
      let promise = inflight.get(key);
      if (!promise) {
        promise = (async () => {
          if (budgetUsed >= INTEL_RSS_POLICY.resolveBudgetPerRun) return null;
          budgetUsed++;
          try {
            const res = await fetchResolve(workerBase, cand.query, hint, cand.year);
            const rec = {
              checkedAt: today,
              query: cand.query,
              hint,
              found: !!res.found,
              mediaType: res.mediaType || null,
              item: res.found ? res.item : null,
              reason: res.found ? "" : (res.reason || "not-found"),
            };
            resolvedCache[key] = rec;
            return rec;
          } catch (e) {
            resolveErrors.push({ query: cand.query, error: e.message || String(e) });
            return null;
          }
        })();
        inflight.set(key, promise);
      }
      entry = await promise;
      if (entry?.found && entry.item) return { article, resolved: entry };
    }
    return null;
  });

  // 4) Merge resolved articles into accumulated works.
  let newWorks = 0;
  for (const r of results) {
    if (!r) continue;
    const { article, resolved } = r;
    const existed = worksByKey.has(rssWorkKey(resolved.mediaType, resolved.item?.tmdbId));
    const work = mergeIntoWork(worksByKey, resolved, article.source, article.item, article.kind, today);
    if (!work) continue;
    article.status.matchedCount++;
    if (!existed) { article.status.newWorks++; newWorks++; }
  }
  for (const err of resolveErrors.slice(0, 8)) {
    failures.push({ at: nowIso, source: "rss-resolve", errors: [`${err.query}: ${err.error}`] });
  }

  // 5) Re-score / re-classify every accumulated work; prune invalid/expired.
  const bounds = rssWeekBounds(today);
  let dropped = 0;
  const working = [];
  for (const w of worksByKey.values()) {
    w.rssSources = Array.isArray(w.rssSources) ? w.rssSources : [];
    if (!w.rssSources.length) { dropped++; continue; }
    w.rssMentions = rssIndependentMentions(w);
    w.rssScore = scoreRssWork(w, today).score;
    w.rssIndependent = w.rssMentions;
    const bucket = classifyRssWork(w, today);
    if (!bucket) {
      dropped++;
      // A newly-resolved work that fails classification (e.g. stale old series)
      // must not inflate its source's newWorks stat.
      if (w.firstSeen === today) {
        for (const sid of new Set(w.rssSources.map((s) => s.sourceId).filter(Boolean))) {
          if (statuses[sid]?.newWorks > 0) {
            statuses[sid].newWorks--;
            statuses[sid].droppedNewWorks = (statuses[sid].droppedNewWorks || 0) + 1;
          }
        }
      }
      continue;
    }
    w.bucket = bucket;
    if (w.mediaType === "tv") {
      // Keep oldSeries explicit for cards; old-work policy tags too.
      w.oldSeries = !!w.oldSeries || false;
      if (!w.oldSeries) {
        // revisit via imported helper semantics: classify already enforced policy
      }
    }
    working.push(w);
  }
  working.sort((a, b) =>
    (b.rssScore || 0) - (a.rssScore || 0) ||
    String(b.firstSeen || "").localeCompare(String(a.firstSeen || "")) ||
    String(a.key).localeCompare(String(b.key))
  );
  const kept = working.slice(0, INTEL_RSS_POLICY.maxWorks);

  // Prune resolved cache (TTL + cap).
  const cacheEntries = Object.entries(resolvedCache)
    .filter(([, v]) => v && cacheFresh(v, today))
    .sort((a, b) => String(b[1].checkedAt || "").localeCompare(String(a[1].checkedAt || "")));
  const resolvedOut = Object.fromEntries(cacheEntries.slice(0, INTEL_RSS_POLICY.maxResolvedCache));

  const byBucket = {};
  for (const w of kept) byBucket[w.bucket] = (byBucket[w.bucket] || 0) + 1;
  const state = {
    updated: today,
    weekStart: bounds?.weekStart || "",
    activeSourceIds: activeIds,
    stats: {
      works: kept.length,
      movie: kept.filter((w) => w.mediaType === "movie").length,
      tv: kept.filter((w) => w.mediaType === "tv").length,
      buckets: byBucket,
      droppedThisRun: dropped,
      newWorksThisRun: newWorks,
      resolvedCallsThisRun: budgetUsed,
    },
    resolved: resolvedOut,
    works: kept,
  };
  const sourcesDoc = {
    updated: nowIso,
    sources: statuses,
    failures: failures.slice(-40),
  };

  const changedState = writeJsonIfChanged(statePath, state);
  const changedSources = writeJsonIfChanged(sourcesPath, sourcesDoc);
  const okCount = Object.values(statuses).filter((s) => s.status === "ok").length;
  log(`[RSS] ${kept.length} works (${state.stats.movie} movie / ${state.stats.tv} tv), ${okCount}/${statuses && Object.keys(statuses).length} sources ok, ${budgetUsed} resolutions this run`);
  for (const s of Object.values(statuses)) {
    log(`  · ${s.id}: ${s.status} items=${s.itemCount} extracted=${s.extractedCount} matched=${s.matchedCount}${s.errors?.length ? ` — ${s.errors[0].slice(0, 100)}` : ""}`);
  }
  return { state, sourcesDoc, changed: changedState || changedSources };
}

/** One-off CLI: collect only (does not merge into movies/tv). */
const isMain = process.argv[1] && new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") === process.argv[1].replace(/\\/g, "/");
if (isMain) {
  const __dirname = new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  collectIntelRss({ apiDir: join(__dirname, "..", "public", "api") }).catch((e) => {
    console.error("RSS pipeline failed:", e);
    process.exit(1);
  });
}
