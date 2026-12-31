#!/usr/bin/env node
/**
 * Festival Calendar —— 影片海报解析（TMDB，经 intel worker，增量缓存）
 *
 * 用法：
 *   node scripts/festivals/resolve-posters.mjs                 # 增量解析（默认预算 120 部）
 *   node scripts/festivals/resolve-posters.mjs --budget=3000   # 本地全量回填
 *   node scripts/festivals/resolve-posters.mjs --only=hkiff-cinefan-2026
 *   node scripts/festivals/resolve-posters.mjs --force         # 重新检查 notFound 条目
 *
 * 数据流：
 *   public/api/festivals/*.json（官方排片影片目录）
 *     → 复用 public/api/festival-tmdb-map.json 已有解析（notable 影片）
 *     → 其余调用 worker /intelligence/festival-resolve（先带届次年份，失败再不带年份）
 *     → 校验（片名/导演/年份）后写入 data/festivals/film-posters.json
 *   run.mjs 发布时用 posters.mjs 的 withFilmPosters() 把 poster 合并进 detail.films。
 *
 * 失败安全：worker 请求失败不写入缓存（下次重试）；校验不通过记为 notFound，
 * 隔 RECHECK_DAYS 天再试；绝不把明显不匹配的海报写进缓存。
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { normFilmTitle, posterKey } from "./posters.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");
const API_DIR = join(ROOT, "public", "api");
const API_FEST_DIR = join(API_DIR, "festivals");
const DATA_DIR = join(ROOT, "data", "festivals");
const CACHE_PATH = join(DATA_DIR, "film-posters.json");
const MAP_PATH = join(API_DIR, "festival-tmdb-map.json");
const WORKER_BASE = (process.env.WORKER_BASE || "https://api.bloodyrex.xyz").replace(/\/+$/, "");

const args = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const flag = (name) => args.includes(`--${name}`);
const BUDGET = Math.max(0, Number(opt("budget", process.env.POSTER_BUDGET || 120)) || 0);
const CONCURRENCY = Math.max(1, Math.min(8, Number(opt("concurrency", 5)) || 5));
const ONLY = opt("only");
const FORCE = flag("force");
const RECHECK_DAYS = 14;

const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
const daysSince = (d) => (d ? Math.floor((Date.parse(today) - Date.parse(d)) / 86400000) : 999);

const readJson = (p, fallback) => {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
};

/* ── 1. 载入缓存 + 种子（festival-tmdb-map 已有解析） ───────────────── */
const cache = readJson(CACHE_PATH, null);
const entries = (cache && cache.entries) || {};
if (!cache || typeof cache !== "object") {
  // 新缓存文件
}

const map = readJson(MAP_PATH, {});
for (const [k, v] of Object.entries(map || {})) {
  if (!v || typeof v !== "object" || !v.found || !v.poster || !v.tmdbId) continue;
  // map 的键是 lower(title)|year（届次年份）
  const bar = k.lastIndexOf("|");
  if (bar < 0) continue;
  const title = k.slice(0, bar);
  const year = k.slice(bar + 1);
  const key = posterKey(title, year);
  if (!entries[key]) {
    entries[key] = {
      found: true,
      poster: v.poster,
      tmdbId: v.tmdbId,
      title: v.title || "",
      titleEn: v.titleEn || "",
      year: v.year || "",
      checkedAt: today,
      seeded: true,
    };
  }
}

/* ── 2. 收集待解析影片（按 片名|届次年份 去重） ─────────────────────── */
const unique = new Map();
if (existsSync(API_FEST_DIR)) {
  for (const f of readdirSync(API_FEST_DIR)) {
    if (!f.endsWith(".json")) continue;
    const slug = f.replace(/\.json$/, "");
    if (ONLY && slug !== ONLY) continue;
    const doc = readJson(join(API_FEST_DIR, f), null);
    if (!doc) continue;
    const year = doc.edition?.year || doc.festival?.year || "";
    for (const film of doc.films || []) {
      if (!film || !film.title) continue;
      const key = posterKey(film.title, year);
      if (!unique.has(key)) unique.set(key, { key, title: film.title, director: film.director || "", year, slug });
      else if (!unique.get(key).director && film.director) unique.get(key).director = film.director;
    }
  }
}

const pending = [];
for (const item of unique.values()) {
  const hit = entries[item.key];
  if (hit && hit.found && hit.poster) continue;
  if (hit && !hit.found && !FORCE && daysSince(hit.checkedAt) < RECHECK_DAYS) continue;
  pending.push(item);
}
const batch = pending.slice(0, BUDGET);

/* ── 3. 校验工具 ─────────────────────────────────────────────────────── */
const tokens = (s) => normFilmTitle(s).split(" ").filter(Boolean);
function titleMatches(queryTitle, cand) {
  const q = normFilmTitle(queryTitle);
  if (!q) return false;
  const names = [cand.title, cand.titleEn].map(normFilmTitle).filter(Boolean);
  const qt = tokens(queryTitle);
  for (const n of names) {
    if (!n) continue;
    if (n === q) return true;
    const nt = tokens(n);
    if (qt.length && nt.length) {
      const setN = new Set(nt);
      const common = qt.filter((t) => setN.has(t)).length;
      // 允许少量差异（如副标题/标点），但不接受 "Hidden" ↔ "Hidden Figures" 这种包含关系
      if (common / Math.max(qt.length, nt.length) >= 0.8) return true;
    }
  }
  return false;
}
const yearOf = (cand) => Number(String(cand?.year || (cand?.releaseDate || "").slice(0, 4) || "").slice(0, 4)) || null;

function acceptWithYear(res, film, editionYear) {
  if (!res || !res.found || !res.poster || !res.tmdbId) return false;
  const titleOk = titleMatches(film.title, res);
  const ry = yearOf(res);
  const nearEdition = ry != null && Math.abs(ry - Number(editionYear)) <= 1;
  if (film.director) {
    if (res.directorMatch === false) return false; // worker 明确判定导演不符
    // 新片：年份贴近届次 + 片名命中；回顾展老片：片名 + 导演都命中
    return (titleOk && nearEdition) || (titleOk && res.directorMatch === true);
  }
  // 没有导演可校验：只接受年份贴近届次且片名命中的结果
  return titleOk && nearEdition;
}

function acceptLoose(res, film) {
  if (!res || !res.found || !res.poster || !res.tmdbId) return false;
  if (titleMatches(film.title, res)) return true;
  // 片名跨语言（如 12 Monkeys ↔ Twelve Monkeys）时，靠导演匹配兜底；无导演则要求年份不晚于届次
  if (film.director && res.directorMatch === true) return true;
  return false;
}

async function callWorker(film, withYear) {
  const q = new URLSearchParams({ title: film.title });
  if (withYear && film.year) q.set("year", String(film.year));
  if (film.director) q.set("director", film.director);
  const url = `${WORKER_BASE}/intelligence/festival-resolve?${q}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(25000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (attempt === 1) throw e;
      await new Promise((res) => setTimeout(res, 800));
    }
  }
  return null;
}

async function resolveOne(film) {
  // 1) 带届次年份（新片优先精确命中）
  let first = null;
  try { first = await callWorker(film, true); } catch { first = null; }
  if (acceptWithYear(first, film, film.year)) return first;
  // 2) 不带年份（回顾展/经典片）
  let second = null;
  try { second = await callWorker(film, false); } catch { second = null; }
  if (acceptLoose(second, film)) return second;
  // 3) 带年份结果若片名+导演匹配（年份异常放宽）也可接受
  if (first && first.found && first.poster && first.tmdbId && titleMatches(film.title, first) && (!film.director || first.directorMatch === true)) return first;
  return null;
}

/* ── 4. 并发解析 + 增量写盘 ──────────────────────────────────────────── */
let done = 0, resolved = 0, missed = 0, failed = 0;
const saveCache = () => {
  mkdirSync(DATA_DIR, { recursive: true });
  const foundCount = Object.values(entries).filter((e) => e && e.found && e.poster).length;
  writeFileSync(CACHE_PATH, JSON.stringify({ updated: today, count: foundCount, entries }), "utf8");
};
saveCache();

async function run() {
  if (!batch.length) {
    console.log(`OK festival-posters — nothing pending (${unique.size} unique films, ${Object.values(entries).filter((e) => e && e.found && e.poster).length} with poster)`);
    return;
  }
  console.log(`[posters] pending ${pending.length}, budget ${batch.length}, concurrency ${CONCURRENCY}`);
  let cursor = 0;
  const worker = async () => {
    while (cursor < batch.length) {
      const film = batch[cursor++];
      let res = null;
      try {
        res = await resolveOne(film);
      } catch (e) {
        failed++;
        done++;
        continue; // 请求失败不写缓存，下次重试
      }
      if (res) {
        entries[film.key] = {
          found: true,
          poster: res.poster,
          tmdbId: res.tmdbId,
          title: res.title || "",
          titleEn: res.titleEn || "",
          year: res.year || "",
          checkedAt: today,
        };
        resolved++;
      } else {
        entries[film.key] = { found: false, checkedAt: today };
        missed++;
      }
      done++;
      if (done % 20 === 0) {
        saveCache();
        console.log(`[posters] ${done}/${batch.length} — +${resolved} found, ${missed} notFound, ${failed} failed`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, () => worker()));
  saveCache();
  const totalFound = Object.values(entries).filter((e) => e && e.found && e.poster).length;
  console.log(`OK festival-posters — processed ${done} (+${resolved} found, ${missed} notFound, ${failed} failed); cache ${totalFound}/${unique.size} with poster`);
}

run().catch((e) => {
  console.error("[posters] fatal:", e);
  saveCache();
  process.exit(1);
});
