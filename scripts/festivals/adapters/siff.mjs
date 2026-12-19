#!/usr/bin/env node
/**
 * SIFF 上海国际电影节 — Adapter
 *
 * 数据源（2026-12 实测）：
 *   1) 官方排片表页 https://www.siff.com/page/paipian
 *      页面内联 JS 变量 `paipiandataUrl` 指向官方排片 JSON feed
 *      （2026: https://www.siff.com/files/2026/cndata-20260603-001.json，1677 场 / 388 片 / 46 影院）
 *   2) 备用官方导出：https://www.siff.com/schedule/paipianexportcn（Excel，未接入本适配器）
 *
 * JSON 字段：cinema / cinemaAddress / hallsName / date("6月13日") / stime / etime /
 *            filmId / nameCn / nameEn / director / country / length("108分钟") /
 *            group(单元) / synopsis / liveActivity(见面会) / showType / id(场次唯一号)
 *
 * 注意：feed URL 带日期版本号，每次从 /page/paipian 动态提取（忽略被 // 注释掉的旧变量）；
 *      date 无年份 → 用届次年份补全；时区 Asia/Shanghai。
 */

import { clean, nowIso } from "../lib.mjs";

const SITE = "https://www.siff.com";
const SCHEDULE_PAGE = `${SITE}/page/paipian`;

export const meta = {
  id: "siff",
  officialHost: "siff.com",
  entryPages: ["/page/paipian"],
};

/** 从排片页内联 JS 提取当前生效的 paipiandataUrl（跳过 // 注释行） */
export function extractDataUrl(html) {
  for (const line of String(html || "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("//")) continue;
    const m = t.match(/var\s+paipiandataUrl\s*=\s*['"]([^'"]+)['"]/);
    if (m && m[1]) return m[1];
  }
  return null;
}

function normTime(s) {
  const m = String(s || "").trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  if (h > 23) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** "6月13日" → "2026-06-13"（届次年补全） */
export function parseSiffDate(raw, year) {
  const m = String(raw || "").match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (!m) return null;
  const mm = Number(m[1]), dd = Number(m[2]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function runtimeMinutes(length) {
  const m = String(length || "").match(/(\d+)\s*分/);
  return m ? Number(m[1]) : null;
}

/** 官方排片 JSON → raw（films + items + sections） */
export function parseFeed(jsonText, edition) {
  const rows = JSON.parse(jsonText);
  if (!Array.isArray(rows)) throw new Error("SIFF feed is not a JSON array");
  const films = new Map();
  const sectionMap = new Map(); // sectionName → cIdx
  let sectionCounter = 0;
  const cIdxOf = (name) => {
    const n = clean(name) || "展映";
    if (!sectionMap.has(n)) sectionMap.set(n, ++sectionCounter);
    return sectionMap.get(n);
  };
  const items = [];
  let skipped = 0;
  for (const row of rows) {
    const date = parseSiffDate(row.date, edition.year);
    const localTime = normTime(row.stime);
    const filmId = Number(row.filmId);
    if (!date || !localTime || !Number.isFinite(filmId) || filmId <= 0) {
      skipped++;
      continue;
    }
    const cinema = clean(row.cinema);
    const hall = clean(row.hallsName);
    const venueName = hall ? `${cinema} · ${hall}` : cinema;
    const titleCn = clean(row.nameCn), titleEn = clean(row.nameEn);
    const title = titleCn || titleEn;
    if (!venueName || !title) {
      skipped++;
      continue;
    }
    const groupName = clean(row.group) || null;
    const cIdx = cIdxOf(groupName);
    if (!films.has(filmId)) {
      const runtime = runtimeMinutes(row.length);
      films.set(filmId, {
        idx: filmId,
        cIdx,
        title,
        director: clean(row.director) || null,
        country: clean(row.country) || null,
        sectionName: groupName,
        officialUrl: SCHEDULE_PAGE,
        ...(clean(row.synopsis) ? { synopsis: clean(row.synopsis) } : {}),
        ...(runtime != null ? { runtime } : {}),
      });
    }
    items.push({
      kind: "SCREENING",
      filmIdx: filmId,
      cIdx,
      title,
      date,
      localTime,
      venueName,
      code: row.id ? String(row.id) : null,
      qa: String(row.liveActivity || "").trim() === "1" || /见面会/.test(String(row.showType || "")),
      officialSourceUrl: SCHEDULE_PAGE,
    });
  }
  return {
    films: [...films.values()],
    items,
    sections: [...sectionMap].map(([name, cIdx]) => ({ cIdx, name })),
    rowCount: rows.length,
    skipped,
  };
}

export async function fetchEdition({ edition, fetchText, log = () => {} }) {
  const fetchedAt = nowIso();
  const warnings = [];
  const sources = [];

  log(`[siff] schedule page: ${SCHEDULE_PAGE}`);
  const pageRes = await fetchText(SCHEDULE_PAGE, { label: "paipian page" });
  sources.push({
    kind: "SCHEDULE",
    label: "Official schedule page (/page/paipian)",
    url: SCHEDULE_PAGE,
    httpStatus: pageRes.status || null,
    ok: pageRes.ok,
    fetchedAt,
  });
  if (!pageRes.ok) throw new Error(`siff schedule page failed: ${pageRes.error || pageRes.status}`);

  const dataUrlRaw = extractDataUrl(pageRes.body);
  if (!dataUrlRaw) throw new Error("siff: paipiandataUrl not found in /page/paipian");
  const dataUrl = new URL(dataUrlRaw, SITE + "/").toString();
  log(`[siff] schedule feed: ${dataUrl}`);
  const feedRes = await fetchText(dataUrl, { label: "schedule feed" });
  sources.push({
    kind: "SCHEDULE",
    label: "Official schedule JSON feed (linked from /page/paipian)",
    url: dataUrl,
    httpStatus: feedRes.status || null,
    ok: feedRes.ok,
    fetchedAt,
  });
  if (!feedRes.ok) throw new Error(`siff schedule feed failed: ${feedRes.error || feedRes.status} (${dataUrl})`);
  sources.push({
    kind: "OFFICIAL_SITE",
    label: "SIFF official site",
    url: SITE + "/",
    httpStatus: null,
    ok: true,
    fetchedAt,
  });

  const parsed = parseFeed(feedRes.body, edition);
  log(`[siff] films=${parsed.films.length} screenings=${parsed.items.length} (raw rows ${parsed.rowCount}, skipped ${parsed.skipped})`);
  if (!parsed.items.length) warnings.push("SIFF feed parsed 0 screenings");
  if (parsed.skipped) warnings.push(`SIFF feed skipped ${parsed.skipped} malformed row(s)`);

  const byDay = new Map();
  for (const it of parsed.items) byDay.set(it.date, (byDay.get(it.date) || 0) + 1);
  const days = [...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([date, items]) => ({ date, items }));

  return {
    films: parsed.films,
    items: parsed.items,
    sections: parsed.sections,
    sources,
    days,
    warnings,
    fetchedAt,
  };
}
