#!/usr/bin/env node
/**
 * JCC 迦太基电影节（Carthage Film Festival / Journées Cinématographiques de Carthage）— Adapter
 *
 * 数据源：官方场次页 https://jcc.tn/en/page/projections（服务端直出 HTML，约 1 MB）
 *   每个场次是一个 `<div class="projection-card" data-film-id data-film-title
 *   data-salle-id data-salle-name data-projection-date>`：
 *     .projection-time / .projection-film-title / .projection-detail-item（Durée / Réalisateur /
 *     场地 / Sous-titres）/ .projection-badge（单元）
 *   2026（第 37 届，12/12–19）实测：340 场 / 168 片 / 15 场地 / 7 天（12/13–12/19）。
 *   robots.txt: User-agent: * / Disallow:（全站允许）。
 */

import { clean, nowIso } from "../lib.mjs";

const SITE = "https://jcc.tn";
const PROJ_URL = `${SITE}/en/page/projections`;
const FILMS_URL = `${SITE}/en/films`;

export const meta = {
  id: "jcc",
  officialHost: "jcc.tn",
  entryPages: ["/en/page/projections"],
};

function normTime(s) {
  const m = String(s || "").match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  if (h > 23) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** "1h 25min" / "45min" / "2h" → minutes */
export function parseRuntime(text) {
  const s = String(text || "");
  const h = s.match(/(\d+)\s*h/i);
  const m = s.match(/(\d+)\s*min/i);
  if (h || m) return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  return null;
}

function detailText(block, label) {
  const re = new RegExp(`<strong>\\s*${label}\\s*:?\\s*<\\/strong>\\s*([\\s\\S]*?)<\\/span>`, "i");
  const m = block.match(re);
  return m ? clean(m[1]) : "";
}

/** 官方场次页 → raw */
export function parseProjections(html) {
  const src = String(html || "");
  // 只取服务端直出的场次卡片（内联 JS 模板里也有 class="projection-card" 字符串，不能按 class 直接 split）
  const cardRe = /<div class="projection-card[^"]*"[^>]*data-film-id="(\d+)"[^>]*>/g;
  const starts = [];
  let mm;
  while ((mm = cardRe.exec(src))) starts.push({ index: mm.index, filmId: Number(mm[1]) });
  const chunks = starts.map((s, i) => ({
    filmId: s.filmId,
    html: src.slice(s.index, starts[i + 1]?.index ?? src.length),
  }));
  const films = new Map();
  const sectionMap = new Map();
  let sectionCounter = 0;
  const cIdxOf = (name) => {
    const n = clean(name) || "Sélection";
    if (!sectionMap.has(n)) sectionMap.set(n, ++sectionCounter);
    return sectionMap.get(n);
  };
  const items = [];
  let skipped = 0;
  chunks.forEach(({ html: block, filmId }, i) => {
    const attr = (name) => {
      const m = block.match(new RegExp(`${name}="([^"]*)"`));
      return m ? clean(m[1]) : "";
    };
    const dateRaw = attr("data-projection-date");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : null;
    const timeM = block.match(/class="projection-time"[^>]*>([\s\S]*?)<\/span>/);
    const localTime = normTime(timeM ? timeM[1] : "");
    const venueName = attr("data-salle-name");
    const titleM = block.match(/class="projection-film-title"[^>]*>([\s\S]*?)<\/h4>/);
    const title = clean(titleM ? titleM[1] : "") || attr("data-film-title");
    if (!date || !localTime || !venueName || !title) {
      skipped++;
      return;
    }
    const badgeM = block.match(/class="projection-badge"[^>]*>([\s\S]*?)<\/span>/);
    const badge = badgeM ? clean(badgeM[1]) : "";
    const director = detailText(block, "Réalisateur") || null;
    const runtime = parseRuntime(detailText(block, "Durée"));
    const subM = block.match(/Sous-titres\s*:\s*([^<]+)/i);
    const subtitle = subM ? clean(subM[1]) : null;
    let cIdx = null;
    const sectionName = badge || null;
    if (sectionName) cIdx = cIdxOf(sectionName);
    const code = `p${i + 1}`;
    if (filmId > 0) {
      if (!films.has(filmId)) {
        films.set(filmId, {
          idx: filmId,
          cIdx,
          title: attr("data-film-title") || title,
          director,
          country: null,
          sectionName,
          officialUrl: FILMS_URL,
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
        code,
        subtitle,
        officialSourceUrl: PROJ_URL,
      });
    } else {
      items.push({
        kind: "TBA",
        cIdx,
        title,
        date,
        localTime,
        venueName,
        code,
        subtitle,
        officialSourceUrl: PROJ_URL,
      });
    }
  });
  return {
    films: [...films.values()],
    items,
    sections: [...sectionMap].map(([name, cIdx]) => ({ cIdx, name })),
    cardCount: chunks.length,
    skipped,
  };
}

export async function fetchEdition({ edition, fetchText, log = () => {} }) {
  const fetchedAt = nowIso();
  const warnings = [];
  const sources = [];
  log(`[jcc] screenings page: ${PROJ_URL}`);
  const res = await fetchText(PROJ_URL, { label: "projections" });
  sources.push({
    kind: "SCHEDULE",
    label: "Official screenings (all projections, server-rendered)",
    url: PROJ_URL,
    httpStatus: res.status || null,
    ok: res.ok,
    fetchedAt,
  });
  if (!res.ok) throw new Error(`jcc projections failed: ${res.error || res.status}`);
  sources.push({
    kind: "PROGRAMME",
    label: "Official films list",
    url: FILMS_URL,
    httpStatus: null,
    ok: true,
    fetchedAt,
  });
  sources.push({
    kind: "OFFICIAL_SITE",
    label: "JCC official site",
    url: SITE + "/en/home",
    httpStatus: null,
    ok: true,
    fetchedAt,
  });

  const parsed = parseProjections(res.body);
  log(`[jcc] cards=${parsed.cardCount} films=${parsed.films.length} items=${parsed.items.length} (skipped ${parsed.skipped})`);
  if (!parsed.items.length) warnings.push("JCC projections page parsed 0 entries");
  if (parsed.skipped) warnings.push(`JCC skipped ${parsed.skipped} malformed card(s)`);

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
