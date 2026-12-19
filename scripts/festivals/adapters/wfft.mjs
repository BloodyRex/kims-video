#!/usr/bin/env node
/**
 * World Film Festival in Tokyo（欧亚国际电影节 / 第 3 届 2026-12-15~26）— Adapter
 *
 * 数据源：https://eurasia-film.com/schedule-en.html（WordPress 静态页，约 89 KB；robots 仅禁 /wp-admin/）
 *   <section class="sv2-day" id="day-MMDD"> 日期分区（13 个）
 *     <div class="sv2-row">  场次行（137 行）
 *       .sv2-time 时间（"16:15" 或 "12:00〜15:45" 取开始时间）
 *       影片行：<strong><a href="film-xxx-en.html">片名</a></strong>
 *               <span class="sv2-meta">"15 min · 🇯🇵 Japan · Michelle Michiko"</span>
 *               <span class="sv2-fest">单元徽标</span>
 *       活动行：<span class="sv2-event">…</span> 或无链接的 <strong>●Talk…</strong>
 *   场地：dayhead 的 "… · Venue"；12/16–25 无场地标注的分区默认 Sasazuka BBS Theater。
 */

import { clean, nowIso } from "../lib.mjs";

const SITE = "https://eurasia-film.com";
const SCHED_URL = `${SITE}/schedule-en.html`;
const TZ_VENUE_FALLBACK = "Sasazuka BBS Theater";

export const meta = {
  id: "wfft",
  officialHost: "eurasia-film.com",
  entryPages: ["/schedule-en.html"],
};

function normTime(s) {
  const m = String(s || "").match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  if (h > 23) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** "15 min · 🇯🇵 Japan · Michelle Michiko" → { runtime, country, director } */
export function parseMeta(text) {
  const parts = String(text || "").split("·").map((s) => s.trim()).filter(Boolean);
  let runtime = null, country = null, director = null;
  if (parts[0] && /min/i.test(parts[0])) {
    const n = parseInt(parts[0], 10);
    if (Number.isFinite(n)) runtime = n;
  }
  if (parts[1]) country = parts[1].replace(/[^\p{L}\p{M} .'&-]/gu, "").trim() || null;
  if (parts.length >= 3) director = parts.slice(2).join(" · ").trim() || null;
  return { runtime, country, director };
}

/** 官方排期页 → raw */
export function parseSchedule(html, edition) {
  const sections = String(html || "").split('<section class="sv2-day"').slice(1);
  const films = new Map(); // href slug → film
  const sectionMap = new Map();
  let sectionCounter = 0;
  const items = [];
  let rowSeq = 0;
  let parsedSections = 0;

  for (const sec of sections) {
    const rows = sec.split('<div class="sv2-row">').slice(1);
    if (!rows.length) continue;
    const idM = sec.match(/^[^>]*id="day-(\d{2})(\d{2})"/);
    if (!idM) continue;
    const date = `${edition.year}-${idM[1]}-${idM[2]}`;
    parsedSections++;

    const headM = sec.match(/<h4 class="sv2-dayhead"[^>]*>([\s\S]*?)<\/h4>/);
    const head = headM ? clean(headM[1].replace(/<span[\s\S]*?<\/span>/g, " ")) : "";
    let venueName = null;
    if (/Shibuya Shidax/i.test(head)) venueName = "Shibuya Shidax Culture Hall";
    else if (/DMM/i.test(head)) venueName = "DMM HQ, Roppongi";
    else if (/BBS Theater/i.test(head)) venueName = TZ_VENUE_FALLBACK;
    else {
      const dot = head.indexOf("·");
      if (dot >= 0) venueName = head.slice(dot + 1).split("—")[0].trim() || null;
    }
    if (!venueName) venueName = TZ_VENUE_FALLBACK;

    for (const row of rows) {
      rowSeq++;
      const timeRaw = clean((row.match(/<span class="sv2-time">([\s\S]*?)<\/span>/) || [])[1] || "");
      let localTime = normTime(timeRaw);
      if (!localTime) {
        // 少数议程行把时间写在正文里（如 closing 日 "Doors 15:30 / Start 16:00"）；无任何时间的说明行跳过
        const tm = clean(row).match(/\b(\d{1,2}):(\d{2})\b/);
        if (tm) localTime = normTime(tm[0]);
      }
      if (!localTime) continue;
      const linkM = row.match(/<a href="(film-[^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      const metaM = row.match(/<span class="sv2-meta">([\s\S]*?)<\/span>/);
      const festM = row.match(/<span class="sv2-fest">([\s\S]*?)<\/span>/);
      const eventM = row.match(/<span class="sv2-event">([\s\S]*?)<\/span>/);
      if (linkM) {
        const href = linkM[1];
        const title = clean(linkM[2]).replace(/^[★●\s]+/, "").trim();
        if (!title) continue;
        const slug = href.replace(/^film-/, "").replace(/-en\.html$/, "");
        let f = films.get(slug);
        if (!f) {
          const meta = parseMeta(clean(metaM ? metaM[1] : ""));
          const fest = clean(festM ? festM[1] : "") || null;
          let cIdx = null;
          if (fest) {
            if (!sectionMap.has(fest)) sectionMap.set(fest, ++sectionCounter);
            cIdx = sectionMap.get(fest);
          }
          f = {
            idx: films.size + 1,
            cIdx,
            title,
            director: meta.director,
            country: meta.country,
            sectionName: fest,
            officialUrl: `${SITE}/${href}`,
            ...(meta.runtime != null ? { runtime: meta.runtime } : {}),
          };
          films.set(slug, f);
        }
        items.push({
          kind: "SCREENING",
          filmIdx: f.idx,
          cIdx: f.cIdx,
          title,
          date,
          localTime,
          venueName,
          code: `r${rowSeq}`,
          officialSourceUrl: SCHED_URL,
        });
      } else {
        const rawTitle = clean((eventM && eventM[1]) || (row.match(/<strong>([\s\S]*?)<\/strong>/) || [])[1] || "");
        const title = rawTitle.replace(/^[★●\s]+/, "").trim();
        if (!title) continue;
        items.push({
          kind: "EVENT",
          title,
          date,
          localTime,
          venueName,
          code: `r${rowSeq}`,
          officialSourceUrl: SCHED_URL,
        });
      }
    }
  }
  return {
    films: [...films.values()],
    items,
    sections: [...sectionMap].map(([name, cIdx]) => ({ cIdx, name })),
    parsedSections,
    totalSections: sections.length,
    rowCount: rowSeq,
  };
}

export async function fetchEdition({ edition, fetchText, log = () => {} }) {
  const fetchedAt = nowIso();
  const warnings = [];
  const sources = [];
  log(`[wfft] schedule page: ${SCHED_URL}`);
  const res = await fetchText(SCHED_URL, { label: "schedule" });
  sources.push({
    kind: "SCHEDULE",
    label: "Official schedule (all days, static HTML)",
    url: SCHED_URL,
    httpStatus: res.status || null,
    ok: res.ok,
    fetchedAt,
  });
  if (!res.ok) throw new Error(`wfft schedule failed: ${res.error || res.status}`);
  sources.push({
    kind: "OFFICIAL_SITE",
    label: "World Film Festival in Tokyo official site",
    url: `${SITE}/world-film-festival-tokyo-2026-en.html`,
    httpStatus: null,
    ok: true,
    fetchedAt,
  });

  const parsed = parseSchedule(res.body, edition);
  log(`[wfft] sections=${parsed.parsedSections} rows=${parsed.rowCount} films=${parsed.films.length} items=${parsed.items.length}`);
  if (!parsed.items.length) warnings.push("wfft parsed 0 entries");
  if (!parsed.films.length) warnings.push("wfft parsed 0 films");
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
