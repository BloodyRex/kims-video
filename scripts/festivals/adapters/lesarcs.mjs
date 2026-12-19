#!/usr/bin/env node
/**
 * Les Arcs Film Festival（法国莱萨尔克）— Adapter
 *
 * 数据源（2026-12 实测）：官方无公开 JSON。
 *   1) /en/guide（All films）→ 121 个影片链接 /en/guide/film/<slug>
 *   2) 每个影片页（服务端直出，约 60 KB）：
 *        h1#intro-titre-small / h2#talentsRealisateur / h3#nationaliteFilm /
 *        #info-duree（"94 mn"）/ .catFilm（单元）
 *        Screenings 列表：<li class="list-group-item list-group-item-action">
 *          日期 "Saturday Dec 12, 2026" + 时间 18:30→20:04 + <span class="badge">场地</span>
 *          + 可选备注 <span class="text-success nowrap">Panel discussion with guests</span>
 *   排片格 /en/guide-n/ticketing-program 只渲染当天（闭幕日 4 场），不作来源。
 *
 * 全量刷新 = 1 次列表页 + N 次影片页（2026: 122 请求）；任何一页失败即抛错，
 * 由 run.mjs 保留上一份有效数据（宁缺毋滥）。
 */

import { clean, nowIso, slugify } from "../lib.mjs";

const SITE = "https://lesarcs-filmfest.com";
const GUIDE_URL = `${SITE}/en/guide`;
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 站点（o2switch / FestiCiné）对非浏览器 UA 发起的连发请求直接 429
// （实测 KimVideo 自定义 UA 第 2 页即 429，浏览器 UA 连续 200）。因此显式带浏览器 UA/头；
// 并保持逐页间隔 ≥800ms，遇到 429 指数退避重试（10s/20s/30s...）。
const PAGE_GAP_MS = 800;
const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
};

export const meta = {
  id: "lesarcs",
  officialHost: "lesarcs-filmfest.com",
  entryPages: ["/en/guide"],
};

export function parseFilmLinks(html) {
  return [...new Set([...String(html || "").matchAll(/href="(\/en\/guide\/film\/[a-z0-9-]+)"/gi)].map((m) => m[1]))];
}

/** 官方影片页 → { title, director, country, runtime, sectionName, screenings[] } */
export function parseFilmPage(html) {
  const h = String(html || "");
  const titleM = h.match(/<h1[^>]*id="intro-titre-small"[^>]*>\s*<small>([\s\S]*?)<\/small>/) || h.match(/<h1[^>]*>\s*<small>([\s\S]*?)<\/small>/);
  const title = titleM ? clean(titleM[1]) : null;

  const catM = h.match(/<div class="catFilm[\s\S]*?<\/div>/);
  let sectionName = null;
  if (catM) {
    const smalls = [...catM[0].matchAll(/<small[^>]*>([\s\S]*?)<\/small>/g)].map((m) => clean(m[1])).filter(Boolean);
    sectionName = smalls[0] || null;
  }

  const dirM = h.match(/<h2[^>]*id="talentsRealisateur"[^>]*>([\s\S]*?)<\/h2>/);
  const director = dirM ? clean(dirM[1].replace(/<h2[^>]*>/gi, " ")) || null : null;

  const countryM = h.match(/<h3[^>]*id="nationaliteFilm"[^>]*>([\s\S]*?)<\/h3>/);
  const country = countryM ? clean(countryM[1].replace(/<span/gi, " <span")) || null : null;

  const runtimeM = h.match(/id="info-duree"[^>]*>([\s\S]*?)<\/span>/);
  const runtimeNum = runtimeM ? (clean(runtimeM[1]).match(/(\d+)/) || [])[1] : null;
  const runtime = runtimeNum ? Number(runtimeNum) : null;

  const screenings = [];
  const si = h.indexOf(">Screenings</a>");
  if (si >= 0) {
    const rest = h.slice(si);
    const end = rest.indexOf("</ul>");
    const block = end > 0 ? rest.slice(0, end) : rest;
    const lis = block.split('<li class="list-group-item list-group-item-action">').slice(1);
    for (const li of lis) {
      const text = clean(li);
      const dm = text.match(/([A-Z][a-z]{2,8})\s+(\d{1,2}),\s*(\d{4})/);
      if (!dm) continue;
      const mo = MONTHS[dm[1].slice(0, 3).toLowerCase()];
      if (!mo) continue;
      const date = `${dm[3]}-${String(mo).padStart(2, "0")}-${String(dm[2]).padStart(2, "0")}`;
      const tM = li.match(/<i class="fa me-1 fal fa-clock"><\/i>\s*(\d{1,2}:\d{2})/) || text.match(/\b(\d{1,2}:\d{2})\b/);
      if (!tM) continue;
      const [hh, mm] = tM[1].split(":");
      const localTime = `${String(hh).padStart(2, "0")}:${mm}`;
      const venueM = li.match(/<span class="badge[^"]*">([\s\S]*?)<\/span>/);
      const venueName = venueM ? clean(venueM[1]) : null;
      if (!venueName) continue;
      const noteM = li.match(/<span class="text-success nowrap">([\s\S]*?)<\/span>/);
      const note = noteM ? clean(noteM[1]) : "";
      screenings.push({ date, localTime, venueName, note });
    }
  }
  return { title, director, country, runtime, sectionName, screenings };
}

export async function fetchEdition({ edition, fetchText, log = () => {} }) {
  const fetchedAt = nowIso();
  const warnings = [];
  const sources = [];
  const RETRYABLE = /(429|5\d{2}|timeout|socket|ECONN|fetch failed)/i;
  const getWithBackoff = async (url, label) => {
    let res = await fetchText(url, { label, headers: BROWSER_HEADERS });
    for (let attempt = 1; attempt <= 6 && !res.ok && RETRYABLE.test(res.error || ""); attempt++) {
      log(`[lesarcs] ${res.error} on ${label} — backoff ${10 * attempt}s (${attempt}/6)`);
      await sleep(10000 * attempt);
      res = await fetchText(url, { label, headers: BROWSER_HEADERS });
    }
    return res;
  };

  log(`[lesarcs] all films guide: ${GUIDE_URL}`);
  const guideRes = await getWithBackoff(GUIDE_URL, "all films");
  sources.push({
    kind: "PROGRAMME",
    label: "Official all-films guide",
    url: GUIDE_URL,
    httpStatus: guideRes.status || null,
    ok: guideRes.ok,
    fetchedAt,
  });
  if (!guideRes.ok) throw new Error(`lesarcs guide failed: ${guideRes.error || guideRes.status}`);
  const links = parseFilmLinks(guideRes.body);
  if (!links.length) throw new Error("lesarcs: no film links found in /en/guide");
  log(`[lesarcs] film pages to fetch: ${links.length}`);

  const films = [];
  const items = [];
  const sectionMap = new Map();
  let sectionCounter = 0;
  let pageFetched = 0;

  for (let i = 0; i < links.length; i++) {
    const url = SITE + links[i];
    if (i > 0) await sleep(PAGE_GAP_MS);
    const res = await getWithBackoff(url, `film ${links[i]}`);
    if (!res.ok) throw new Error(`lesarcs film page failed: ${links[i]} — ${res.error || res.status}`);
    const parsed = parseFilmPage(res.body);
    pageFetched++;
    if (!parsed.title) {
      warnings.push(`no title parsed: ${links[i]}`);
      continue;
    }
    let cIdx = null;
    if (parsed.sectionName) {
      if (!sectionMap.has(parsed.sectionName)) sectionMap.set(parsed.sectionName, ++sectionCounter);
      cIdx = sectionMap.get(parsed.sectionName);
    }
    const idx = films.length + 1;
    films.push({
      idx,
      cIdx,
      title: parsed.title,
      director: parsed.director,
      country: parsed.country,
      sectionName: parsed.sectionName,
      officialUrl: url,
      ...(parsed.runtime != null ? { runtime: parsed.runtime } : {}),
    });
    for (const s of parsed.screenings) {
      // 只保留本届日期窗口内的场次（避免往年/特别场次混入）
      if (s.date < edition.startDate || s.date > edition.endDate) continue;
      items.push({
        kind: "SCREENING",
        filmIdx: idx,
        cIdx,
        title: parsed.title,
        date: s.date,
        localTime: s.localTime,
        venueName: s.venueName,
        code: `f${idx}-${slugify(s.venueName) || "v"}`,
        qa: /panel|discussion|q\s*&\s*a|guests/i.test(s.note || ""),
        officialSourceUrl: url,
      });
    }
    if ((i + 1) % 25 === 0 || i + 1 === links.length) log(`[lesarcs] fetched ${i + 1}/${links.length}`);
  }

  sources.push({
    kind: "SCHEDULE",
    label: `Official film pages — Screenings (${pageFetched} pages)`,
    url: GUIDE_URL,
    httpStatus: 200,
    ok: true,
    fetchedAt,
  });
  sources.push({
    kind: "OFFICIAL_SITE",
    label: "Les Arcs Film Festival official site",
    url: SITE + "/",
    httpStatus: null,
    ok: true,
    fetchedAt,
  });

  log(`[lesarcs] films=${films.length} screenings=${items.length}`);
  if (!items.length) warnings.push("Les Arcs parsed 0 screenings");
  const byDay = new Map();
  for (const it of items) byDay.set(it.date, (byDay.get(it.date) || 0) + 1);
  const days = [...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([date, itemsCount]) => ({ date, items: itemsCount }));

  return {
    films,
    items,
    sections: [...sectionMap].map(([name, cIdx]) => ({ cIdx, name })),
    sources,
    days,
    warnings,
    fetchedAt,
  };
}
