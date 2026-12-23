/**
 * Pure helpers for the movie / TV editorial RSS pipeline (Rex 2026-12-23).
 * No network / fs: extraction, TMDB matching, category classification,
 * cross-source merging, ranking and feed injection are unit-testable.
 */
import {
  OLD_WORK_POLICY,
  shiftYmd,
  isMovieAllowed,
  isTvRecommendable,
  isOldSeries,
  tagOldSeries,
} from "../config/old-work-policy.js";
import { INTEL_RSS_SOURCE_BY_ID } from "../config/intel-rss.config.js";

/* ── Text / title helpers ─────────────────────────────────────────── */

export function cleanRssText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#8217;|&#039;|&apos;|’|‘|‚|‛/g, "'")
    .replace(/&#8220;|&#8221;|&quot;|“|”|„|‟/g, '"')
    .replace(/&#8211;|&#8212;|–|—/g, "-")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalize a work title for exact TMDB comparison (case/diacritics/punctuation-insensitive). */
export function normRssTitle(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/[’‘‛`´]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[^a-z0-9\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, "");
}

/** Normalize straight-quote title for pattern parsing. */
function asciiQuotes(title) {
  return cleanRssText(title).replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"');
}

const REJECT_TITLE_RE = new RegExp([
  "\\btop\\s*\\d+\\b",
  "\\bbest\\b.{0,40}\\b(?:of\\s*)?20\\d{2}\\b",
  "\\bbest of\\b",
  "\\bmost[- ]read\\b",
  "\\byear in review\\b",
  "\\bpodcast\\b",
  "\\binterview\\b",
  "\\broundtable\\b",
  "\\bconversation\\b",
  "\\bdiscusses\\b",
  "\\bq&a\\b",
  "\\bobituar(?:y|ies)\\b",
  "\\bdies at \\d+\\b",
  "\\b(?:box[- ]office|boxoffice)\\b",
  "\\bline[- ]?up\\b",
  "\\bawards?\\s+(?:race|season|campaign|show|ceremony|talk)\\b",
  "\\brenewed\\b",
  "\\brenews?\\b",
  "\\bcancel(?:l)?ed\\b",
  "\\bcancels?\\b",
  "\\brecap\\b",
  "\\bround[- ]?up\\b",
  "\\bsave the dates?\\b",
  "\\bwhat to watch\\b",
  "\\beverything we know\\b",
  "\\bdead at\\b",
  "\\branked\\b",
  "\\bexplained\\b",
  "\\bfirst look\\b",
  "\\bset photos?\\b",
  "\\bdeleted scenes?\\b",
  "\\bposters?\\b",
  "\\bsoundtracks?\\b",
  "\\bnew to streaming\\b",
  "\\bstreaming (?:guide|calendar|lineup|roundup)\\b",
  "\\bweekend watch\\b",
  "\\bcriterion (?:channel|collection)\\b",
  "\\branking\\b",
  "\\branked\\b",
  "\\bthings to watch\\b",
  "\\bmovies to watch\\b",
  "\\btrailer roundup\\b",
  "\\breview roundup\\b",
  "\\b(?:film|movie|tv|series) festival (?:lineup|report|dispatch|recap)\\b",
].join("|"), "i");
const HARSH_CATEGORIES_RE = /^(?:podcasts?|interviews?|news|awards|box office)$/i;

function stripOuterQuotes(s) {
  return cleanRssText(s).replace(/^[\s'"]+|[\s'"]+$/g, "").trim();
}

function plausibleWorkTitle(s) {
  const t = cleanRssText(s).replace(/^[\s'"]+/, "").replace(/[\s'"′’]+$/, "").trim();
  if (t.length < 2 || t.length > 90) return "";
  if (!/[a-z0-9\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/i.test(t)) return "";
  if (/^(?:film|movie|tv|series|show|review|trailer|video|watch|the film|this film)$/i.test(t)) return "";
  return t;
}

function cleanTrailerPhrase(rest) {
  let s = cleanRssText(rest);
  // "Director Name's Film Title Embraces ..." → drop director possessive prefix
  s = s.replace(/^(?:[A-Z][\w.-]*\s+){1,6}[A-Z][\w.-]*'s\s+/, "");
  // "Slamdance Selection The LeMieurs, Arriving..." → drop festival/selection prefix
  s = s.replace(/^(?:Official\s+|Exclusive\s+|First\s+|New\s+)*(?:Slamdance|Sundance|Cannes|Venice|Berlinale|SXSW|Tribeca|TIFF|BFI|Fantasia|Fantastic Fest|Locarno|Karlovy Vary|San Sebastián|Telluride|New York Film Festival|NYFF|Annecy|Rotterdam|Doclisboa|IDFA|Sheffield DocFest)\s+(?:Film\s+)?(?:Selection|Premiere|Competition|Competition Selection\s*)?\s*/i, "");
  s = s.replace(/^(?:(?:Official|Exclusive|World|North American|U\.?S\.?)\s+)*(?:Selection|Premiere)\s+/i, "");
  // Cut at trailing clause / verb after the film title
  const cut = s.search(/,|\s+(?:Embraces|Arrives|Reveals|Is|Will|Takes|Drops|Gets|Hits|Sets|Confirms|Unveils|Brings|Delivers|Marks|Follows|Chronicles|Lands|Opens|Shows|Teases|Has|Comes|Returns|Recalls|Continues|Starring|Featuring|From|Dazzles|Explores|Promises|Tackles|Reunites|Announces|Gives|Makes|Brings|Puts|Sends|Turns|Leads|Releases|Launches|Debuts|Streams|Opens|Set|Gets)\b/i);
  if (cut > 1) s = s.slice(0, cut).trim();
  return stripOuterQuotes(s);
}

/**
 * Extract candidate work title(s) from one parsed RSS item.
 * Returns { kind: "review"|"trailer"|"criticism", candidates:[{query,year}] } or null.
 */
export function extractRssWorkCandidates(item, source) {
  if (!item || !item.title) return null;
  const rawTitle = cleanRssText(item.title);
  if (!rawTitle) return null;
  const cats = (item.categories || []).map((c) => cleanRssText(c)).filter(Boolean);
  const titleQ = asciiQuotes(rawTitle);
  const lc = titleQ.toLowerCase();
  const catL = cats.map((c) => c.toLowerCase());

  const hasReviewWord = /\breview\b/i.test(titleQ);
  const hasTrailerWord = /\btrailer\b/i.test(titleQ);
  const hasReviewCat = catL.some((c) => c === "review" || c === "reviews" || c === "criticism" || c === "film reviews" || c === "tv reviews");
  const hasTrailerCat = catL.some((c) => c === "trailer" || c === "trailers");
  const hardCat = catL.some((c) => HARSH_CATEGORIES_RE.test(c));

  if (REJECT_TITLE_RE.test(rawTitle)) return null;
  if (hardCat && !hasReviewWord && !hasTrailerWord && !hasTrailerCat) return null;

  let kind = null;
  if (hasReviewWord || hasReviewCat) kind = "review";
  else if (hasTrailerWord || hasTrailerCat) kind = "trailer";
  else if (source?.allowSummaryExtraction) kind = "criticism";
  else if (source?.premiereNews) {
    const descPreview = cleanRssText(item.description || item.content || "");
    if (/\b(?:trailer|teaser) for\b/i.test(descPreview)) kind = "trailer";
    else if (/\b(?:premiere|premieres|premiered|debuts?|sets? (?:a )?(?:premiere|return|release)|return date|first look|arrives?)\b/i.test(titleQ)) kind = "premiere";
  }
  if (!kind) return null;

  const found = [];
  const push = (q, year) => {
    const clean = plausibleWorkTitle(q);
    if (!clean) return;
    if (!found.some((x) => normRssTitle(x.query) === normRssTitle(clean))) found.push({ query: clean, year: normalizeYear(year) });
  };

  // 1) Leading quoted film title: 'Mr. Irrelevant' Review / "Title" Trailer /
  //    'One Plus One' Exclusive Trailer. A quote followed by "&"/another quoted
  //    title is a multi-work roundup → rejected earlier by the pattern below.
  if (/^(['"]).+?\1\s*(?:&|and)\s*['"]/i.test(titleQ)) return null;
  const leadRe = (q) => new RegExp(`^${q}(.{2,120}?)${q}(?=\\s*(?:(?:Exclusive|Official|New|First|Final|Teaser|Red\\s+Band|Green\\s+Band)\\s+)*(?:Review|Trailer)\\b)`, "i");
  let m = titleQ.match(leadRe("'")) || titleQ.match(/^'(.{2,120}?)'\s*[:|\-–—]/);
  if (m && (!m[0].includes(":") || /review|trailer/i.test(titleQ))) push(m[1]);
  if (!found.length) {
    m = titleQ.match(leadRe('"')) || titleQ.match(/^"(.{2,120}?)"\s*[:|\-–—]/);
    if (m && (!m[0].includes(":") || /review|trailer/i.test(titleQ))) push(m[1]);
  }
  // 2) Review markers
  if (kind === "review" && !found.length) {
    const patterns = [
      /^Review:\s*(.{2,120}?)(?:\s*[:|-]|$)/i,
      /^(?:Film|Movie|TV|Series|Show)\s+Review:\s*(.{2,120}?)(?:\s*[:|-]|$)/i,
      /^Review\s+of\s+(.{2,120}?)(?:\s*[:|-]|$)/i,
      /^(.{2,110}?)\s+Review\b\s*(?:[:|-]|$)/i,
    ];
    for (const re of patterns) {
      m = titleQ.match(re);
      if (m) { push(m[1]); if (found.length) break; }
    }
  }

  // 3) Trailer markers
  if (kind === "trailer" && !found.length) {
    // Premiere/trailer news often uses a descriptive headline ("... Debuts
    // Stunning Season 2 Trailer") while the summary names the show:
    // "releases the trailer for 3 Body Problem Season 2". Prefer that name.
    if (source?.premiereNews) {
      const descEarly = cleanRssText(item.description || item.content || "");
      m = descEarly.match(/\b(?:trailer|teaser) for\s+(?:the\s+)?(.{2,80}?)(?=\s+Season\s+\d+|\s*[,.;:!?]|\s+(?:premieres?|debuts?|arrives?|is\b|comes?\b|returns?\b))/i);
      if (m) push(m[1].replace(/\s+Season\s+\d+.*$/i, ""));
    }
    if (!found.length) {
      const patterns = [
        /^(.{2,110}?)\s+Trailer\b\s*(?:[:|-]|$)/i,
        /^(?:Exclusive\s+|First\s+|New\s+|Official\s+|Final\s+)*Trailer\s+for\s+(.+)$/i,
        /^(?:Watch|See)\s+(?:the\s+)?(?:first\s+)?Trailer\s+for\s+(.+)$/i,
      ];
      for (const re of patterns) {
        m = titleQ.match(re);
        if (m) {
          const cand = re.source.includes("for") ? cleanTrailerPhrase(m[1]) : m[1];
          if (!(source?.premiereNews && /\b(?:season\s+\d+|debuts?|releases?|stuns?|teases?|watch)\b/i.test(cand))) {
            push(cand);
            if (found.length) break;
          }
        }
      }
    }
  }

  // 4) Double-quoted work title inside a criticism/essay title (MUBI etc.)
  if (!found.length && (source?.allowSummaryExtraction || kind === "criticism")) {
    m = titleQ.match(/"([^"]{2,110})"/);
    if (m) push(m[1]);
  }

  // 4b) Premiere/trailer news feeds (TVLine, Collider TV): quoted show title
  //     in headline, or "<site> releases the trailer for Show Season 2" in summary.
  if (!found.length && source?.premiereNews) {
    const desc = cleanRssText(item.description || item.content || "");
    const quoteRe = /(?:^|[\s:([\-])(['"])([^'"\n]{2,70})\1(?=$|[\s,.:;!?)\]-])/g;
    let qm;
    while ((qm = quoteRe.exec(titleQ))) {
      const q = qm[2].replace(/\s+Season\s+\d+.*$/i, "").replace(/\s+\([^)]*\)\s*$/, "").trim();
      if (!q || /^(?:season|episode|part|the|a|an|new)$/i.test(q)) continue;
      push(q);
      if (found.length) break;
    }
    if (!found.length && (kind === "trailer" || kind === "premiere")) {
      const tm = desc.match(/\b(?:trailer|teaser) for\s+(?:the\s+)?(.{2,80}?)(?=\s+Season\s+\d+|\s*[,.;:!?]|\s+(?:premieres?|debuts?|arrives?|is\b|comes?\b|returns?\b))/i);
      if (tm) push(tm[1].replace(/\s+Season\s+\d+.*$/i, ""));
    }
    if (!found.length && kind === "premiere") {
      const pm = desc.match(/\b(?:premiere|debut|return) of\s+(?:the\s+)?(.{2,80}?)(?=\s+Season\s+\d+|\s*[,.;:!?]|\s+(?:premieres?|debuts?|arrives?|is\b|comes?\b|returns?\b))/i);
      if (pm) push(pm[1]);
    }
  }

  // 5) Summary / description fallback (title + summary both allowed)
  if (!found.length && (source?.allowSummaryExtraction || kind === "review" || kind === "trailer")) {
    const desc = cleanRssText(item.description || item.content || "");
    // "Film Title (Director, 2026)" pattern
    m = desc.match(/([A-Z][^.!?\n]{1,70}?)\s*\(([^()]{2,50}),\s*(19\d{2}|20\d{2})\)/);
    if (m) {
      const q = stripOuterQuotes(m[1]);
      push(q, m[3]);
    }
    if (!found.length && kind !== "criticism") {
      m = desc.match(/"([^"]{2,100})"/);
      if (m) push(m[1]);
    }
  }

  for (const c of found) {
    if (!c.year) {
      const ym = cleanRssText(`${rawTitle} ${item.description || ""}`).match(new RegExp(`${c.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^.]{0,40}?\\b(19\\d{2}|20\\d{2})\\b`, "i"));
      if (ym) c.year = normalizeYear(ym[1]);
    }
  }
  return found.length ? { kind, candidates: found.slice(0, 2) } : null;
}

function normalizeYear(y) {
  const n = Number(y);
  return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null;
}

/* ── TMDB matching (pure; used by Worker + tests) ─────────────────── */

/**
 * Pick the best TMDB search result for an extracted RSS title.
 * Exact normalized title match is mandatory; source media hint is strict when
 * movie/tv; recent releases are preferred; year hint wins ties.
 */
export function pickRssTmdbCandidate(query, hint = "any", year = null, results = [], today = "") {
  const nq = normRssTitle(query);
  if (!nq) return null;
  const refToday = today || new Date().toISOString().slice(0, 10);
  const todayMs = Date.parse(`${refToday}T00:00:00Z`);
  const wantYear = normalizeYear(year);
  let best = null;
  for (const r of results || []) {
    if (!r) continue;
    const mediaType = r.media_type || hint;
    if (mediaType !== "movie" && mediaType !== "tv") continue;
    if (hint === "movie" || hint === "tv") {
      if (mediaType !== hint) continue;
    }
    const date = String((mediaType === "movie" ? r.release_date : r.first_air_date) || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const names = [r.title || r.name, r.original_title || r.original_name].map(normRssTitle).filter(Boolean);
    if (!names.includes(nq)) continue;
    const rd = Date.parse(`${date}T00:00:00Z`);
    let score = 100;
    if (wantYear) score += Math.abs(Number(date.slice(0, 4)) - wantYear) <= 1 ? 40 : -30;
    const ageDays = Number.isFinite(todayMs) && Number.isFinite(rd) ? Math.round((todayMs - rd) / 86400000) : 9999;
    // Recent/upcoming window (old-work policy forbids >1y without re-release).
    if (ageDays >= -550 && ageDays <= OLD_WORK_POLICY.movieOldDays) score += 30;
    else if (ageDays < -550) score += 5;
    // Small tie-breakers: popularity and rating — never enough to beat a recent match.
    score += Math.min(8, Math.log10(1 + (Number(r.popularity) || 0)) * 2.5);
    score += Math.min(4, Number(r.vote_average) || 0) * 0.5;
    if (!best || score > best.score) best = { mediaType, candidate: r, score, ageDays };
  }
  return best;
}

/* ── Work merge / scoring / classification ─────────────────────────── */

export function rssWorkKey(mediaType, tmdbId) {
  return `${mediaType}:${tmdbId}`;
}

/** Merge one RSS article mention into a work's source list (dedup by URL). */
export function mergeRssSource(work, record, today) {
  if (!work) return work;
  const sources = Array.isArray(work.rssSources) ? [...work.rssSources] : [];
  const idx = sources.findIndex((s) => s.url && record.url && s.url === record.url);
  if (idx >= 0) {
    const old = sources[idx];
    sources[idx] = {
      ...old,
      ...record,
      firstSeen: old.firstSeen || record.firstSeen || today,
    };
  } else {
    sources.push({ ...record, firstSeen: record.firstSeen || today });
  }
  sources.sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
  work.rssSources = sources.slice(0, 24);
  work.rssMentions = new Set(work.rssSources.map((s) => s.sourceId)).size;
  return work;
}

/** Independent-source count for a work (same source repeated ≠ extra independent mentions). */
export function rssIndependentMentions(work) {
  return new Set((work?.rssSources || []).map((s) => s.sourceId).filter(Boolean)).size;
}

/**
 * Editorial ranking score:
 *  · source quality (best source dominates, secondary sources add a little)
 *  · independent source diversity (logarithmic — not a linear mention count)
 *  · article freshness (exponential decay; latest article per work)
 *  · review/criticism bonus over trailers
 */
export function scoreRssWork(work, today = "", sourcesOverride = null) {
  const srcList = (work?.rssSources || []).filter((s) => s && s.sourceId);
  const bySource = new Map();
  for (const s of srcList) {
    const cfg = sourcesOverride?.[s.sourceId] || INTEL_RSS_SOURCE_BY_ID[s.sourceId];
    const q = Number(s.quality ?? cfg?.quality ?? 5) || 0;
    const prev = bySource.get(s.sourceId);
    if (!prev || q > prev.quality) bySource.set(s.sourceId, { quality: q, kind: s.kind || "" });
  }
  const qualities = [...bySource.values()].map((x) => x.quality).sort((a, b) => b - a);
  const independent = qualities.length;
  const qualityScore = (qualities[0] || 0) * 3
    + (qualities[1] || 0) * 0.75
    + (qualities[2] || 0) * 0.5;
  const diversityScore = Math.min(14, Math.log2(1 + independent) * 8);
  const latest = srcList.reduce((max, s) => {
    const t = Date.parse(s.publishedAt || "");
    return Number.isFinite(t) && t > max ? t : max;
  }, 0);
  let freshnessScore = 0;
  if (latest) {
    const ref = Date.parse(`${today}T00:00:00Z`);
    const age = Number.isFinite(ref) ? Math.max(0, (ref - latest) / 86400000) : 14;
    freshnessScore = 24 * Math.exp(-Math.max(0, age) / 10);
  }
  const kinds = srcList.map((s) => s.kind);
  const reviewBonus = kinds.includes("review") ? 5 : (kinds.includes("criticism") ? 4 : (kinds.includes("trailer") ? 2 : 0));
  const score = qualityScore + diversityScore + freshnessScore + reviewBonus;
  return {
    score: Math.round(score * 10) / 10,
    quality: qualities[0] || 0,
    independent,
    qualityScore: Math.round(qualityScore * 10) / 10,
    diversityScore: Math.round(diversityScore * 10) / 10,
    freshnessScore: Math.round(freshnessScore * 10) / 10,
    reviewBonus,
  };
}

/** Monday-based week bounds in Beijing date space (reuses weekly-continuity convention). */
export function rssWeekBounds(today = "") {
  const d = new Date(`${String(today || "").slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const startMs = d.getTime() - dow * 86400000;
  const weekStart = new Date(startMs).toISOString().slice(0, 10);
  return { weekStart, weekEnd: shiftYmd(weekStart, 6), dow };
}

/**
 * Mutual-exclusive category for a work on `today`:
 *   movie → releasedThisWeek | upcoming | nowPlaying
 *   tv    → premieresThisWeek | upcoming | ongoing
 * Returns null when no valid TMDB date / old-work policy rejects it.
 *   · date inside current Mon–Sun week → This Week
 *   · date after Sunday → Upcoming
 *   · date before Monday → Now Playing / Ongoing (subject to old-work policy)
 */
export function classifyRssWork(work, today = "") {
  if (!work || work.tmdbId == null || !today) return null;
  const mediaType = work.mediaType;
  const date = String(work.releaseDate || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const bounds = rssWeekBounds(today);
  if (!bounds) return null;
  if (mediaType === "movie") {
    if (!isMovieAllowed(work, today)) return null;
    if (date > bounds.weekEnd) return "upcoming";
    if (date >= bounds.weekStart) return "releasedThisWeek";
    return "nowPlaying";
  }
  if (mediaType === "tv") {
    if (!isTvRecommendable(work, today)) return null;
    if (date > bounds.weekEnd) return "upcoming";
    if (date >= bounds.weekStart) return "premieresThisWeek";
    return "ongoing";
  }
  return null;
}

export const RSS_BUCKETS = {
  movies: ["releasedThisWeek", "upcoming", "nowPlaying"],
  tv: ["premieresThisWeek", "upcoming", "ongoing"],
};

function rssCardFromWork(work, today) {
  const card = {
    tmdbId: work.tmdbId,
    title: work.title,
    titleEn: work.titleEn || "",
    originalLanguage: work.originalLanguage || "",
    originCountry: Array.isArray(work.originCountry) ? work.originCountry : [],
    year: work.year || (work.releaseDate || "").slice(0, 4),
    releaseDate: work.releaseDate || "",
    poster: work.poster || "",
    rating: work.rating || 0,
    genre: Array.isArray(work.genre) ? work.genre : [],
    summary: work.summary || "",
    summaryEn: work.summaryEn || "",
  };
  if (work.mediaType === "movie") {
    if (work.reRelease) card.reRelease = true;
    if (work.originalReleaseDate) card.originalReleaseDate = work.originalReleaseDate;
  } else {
    for (const k of ["nextAirDate", "season", "episode", "latestAirDate", "oldSeries"]) {
      if (work[k] !== undefined && work[k] !== null && work[k] !== "") card[k] = work[k];
    }
    if (isOldSeries(card, today)) card.oldSeries = true;
  }
  if (work.releaseDate && work.releaseDate > today) {
    card.daysUntil = Math.ceil((Date.parse(`${work.releaseDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  }
  card.firstSeen = work.firstSeen || today;
  card.rssFirstSeen = work.firstSeen || today;
  card.rssSources = (work.rssSources || []).map((s) => ({ ...s }));
  card.rssMentions = rssIndependentMentions(card);
  card.rssScore = scoreRssWork(card, today).score;
  return card;
}

const RSS_MERGE_FIELDS = ["rssSources", "rssMentions", "rssScore", "rssFirstSeen"];

function mergeRssMetaIntoExisting(card, work, today) {
  if (!card) return card;
  card.rssSources = Array.isArray(card.rssSources) ? card.rssSources : [];
  for (const s of work.rssSources || []) mergeRssSource(card, s, today);
  card.rssMentions = rssIndependentMentions(card);
  card.rssScore = scoreRssWork(card, today).score;
  card.rssFirstSeen = [card.rssFirstSeen, work.firstSeen].filter(Boolean).sort()[0] || today;
  if (!card.firstSeen) card.firstSeen = work.firstSeen || today;
  return card;
}

/**
 * Merge RSS works into a fresh movies.json / tv.json payload BEFORE the
 * pipeline's filter/old-work/weekly-continuity steps. Mutates `data`.
 *  · only active-source mentions count; works with no active source are skipped
 *  · each TMDB work is unique across all three buckets (existing card wins its
 *    current bucket; only RSS metadata is attached to it)
 *  · new RSS cards are inserted at the front of their bucket, ranked by score
 */
export function applyRssWorksToFeed(data, file, works, today, activeSourceIds = null) {
  const kind = file === "movies.json" ? "movies" : file === "tv.json" ? "tv" : null;
  const mediaType = kind === "movies" ? "movie" : kind === "tv" ? "tv" : null;
  const buckets = kind ? RSS_BUCKETS[kind] : null;
  const stats = { added: 0, merged: 0, skipped: 0, byBucket: {} };
  if (!data || !buckets || !Array.isArray(works)) return stats;
  const active = activeSourceIds ? new Set(activeSourceIds) : null;

  // Index existing items by TMDB id across all buckets of this file.
  const existingById = new Map();
  for (const key of buckets) {
    if (!Array.isArray(data[key])) data[key] = [];
    for (const it of data[key]) {
      if (!it || it.tmdbId == null) continue;
      const id = String(it.tmdbId);
      if (!existingById.has(id)) existingById.set(id, { item: it, bucket: key });
    }
  }

  const incoming = {};
  for (const key of buckets) incoming[key] = [];
  const promoted = new Set(); // existing RSS-covered cards moved into the ranked editorial block

  for (const rawWork of works) {
    if (!rawWork || rawWork.mediaType !== mediaType || rawWork.tmdbId == null) continue;
    // Only active-source records are visible.
    const sources = (rawWork.rssSources || []).filter((s) => s && s.sourceId && (!active || active.has(s.sourceId)));
    if (!sources.length) { stats.skipped++; continue; }
    const work = { ...rawWork, rssSources: sources };
    const bucket = classifyRssWork(work, today);
    if (!bucket) { stats.skipped++; continue; }
    const id = String(work.tmdbId);
    const ex = existingById.get(id);
    if (ex) {
      mergeRssMetaIntoExisting(ex.item, work, today);
      // Promote the RSS-covered existing card into the editorial ranking block
      // (within its existing bucket) so RSS quality/freshness ordering applies.
      if (!promoted.has(id)) {
        promoted.add(id);
        incoming[ex.bucket].push(ex.item);
      }
      stats.merged++;
      continue;
    }
    const card = rssCardFromWork({ ...work, rssSources: sources }, today);
    // Guarantee a single copy inside its target bucket too.
    if (incoming[bucket].some((x) => String(x.tmdbId) === id)) { stats.skipped++; continue; }
    incoming[bucket].push(card);
    existingById.set(id, { item: card, bucket });
    stats.added++;
  }

  for (const key of buckets) {
    if (!incoming[key].length) continue;
    incoming[key].sort((a, b) =>
      (b.rssScore || 0) - (a.rssScore || 0) ||
      String(b.rssFirstSeen || "").localeCompare(String(a.rssFirstSeen || "")) ||
      String(a.tmdbId).localeCompare(String(b.tmdbId))
    );
    // Drop any stale duplicates inside the same bucket before prepending.
    const seen = new Set();
    const base = (data[key] || []).filter((it) => {
      if (!it || it.tmdbId == null) return false;
      const k = String(it.tmdbId);
      if (seen.has(k) || promoted.has(k) || incoming[key].some((x) => String(x.tmdbId) === k)) return false;
      seen.add(k);
      return true;
    });
    data[key] = [...incoming[key], ...base];
    stats.byBucket[key] = incoming[key].length;
  }
  // Final mutual-exclusivity enforcement (keep first occurrence by bucket order:
  // thisWeek → upcoming → nowPlaying/Ongoing).
  const seen = new Set();
  for (const key of buckets) {
    data[key] = (data[key] || []).filter((it) => {
      if (!it || it.tmdbId == null) return false;
      const k = String(it.tmdbId);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  return stats;
}

/**
 * Final feed-wide uniqueness + category guard for movies.json / tv.json.
 * Mutates sections in place: one card per tmdbId across the three buckets;
 * RSS-covered cards win and move to their TMDB-date bucket; non-RSS
 * duplicates keep the valid date-classified copy (or earliest date); RSS
 * cards are sorted to the front by editorial score, other cards keep order.
 */
export function normalizeIntelSections(data, file, today) {
  const mediaType = file === "movies.json" ? "movie" : file === "tv.json" ? "tv" : null;
  const buckets = mediaType === "movie" ? RSS_BUCKETS.movies : mediaType === "tv" ? RSS_BUCKETS.tv : null;
  const stats = { dropped: 0, moved: 0 };
  if (!data || !buckets) return stats;
  let seq = 0;
  const groups = new Map();
  for (const key of buckets) {
    if (!Array.isArray(data[key])) data[key] = [];
    for (const item of data[key]) {
      if (!item || item.tmdbId == null) continue;
      const id = String(item.tmdbId);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ item, key, seq: seq++ });
    }
  }
  const picked = [];
  for (const cards of groups.values()) {
    const hasRss = (it) => Array.isArray(it.rssSources) && it.rssSources.length > 0;
    const rssCards = cards.filter((c) => hasRss(c.item));
    let pick;
    let bucket;
    if (cards.length === 1) {
      pick = cards[0].item;
      bucket = cards[0].key;
      // Natural-week guard for every single card too (TMDB + RSS + festival):
      // legacy weekly-lock / festival entries must not sit in the wrong bucket.
      const cls = classifyRssWork({ ...pick, mediaType }, today);
      if (cls && cls !== bucket) { bucket = cls; stats.moved++; }
    } else if (rssCards.length) {
      rssCards.sort((a, b) =>
        (b.item.rssSources.length - a.item.rssSources.length) ||
        ((b.item.rssScore || 0) - (a.item.rssScore || 0)) ||
        (a.seq - b.seq)
      );
      pick = rssCards[0].item;
      const cls = classifyRssWork({ ...pick, mediaType }, today);
      bucket = cls || rssCards[0].key;
      if (bucket !== rssCards[0].key) stats.moved++;
      for (const other of rssCards.slice(1)) {
        mergeRssMetaIntoExisting(pick, { rssSources: other.item.rssSources, firstSeen: other.item.rssFirstSeen || other.item.firstSeen || today }, today);
      }
      stats.dropped += cards.length - 1;
    } else {
      const annotated = cards.map((c) => ({ ...c, cls: classifyRssWork({ ...c.item, mediaType }, today) }));
      const matching = annotated.filter((c) => c.cls && c.cls === c.key);
      const pool = matching.length ? matching : annotated;
      pool.sort((a, b) =>
        String(a.item.releaseDate || "").localeCompare(String(b.item.releaseDate || "")) ||
        (a.seq - b.seq)
      );
      pick = pool[0].item;
      bucket = pool[0].cls || pool[0].key;
      if (bucket !== pool[0].key) stats.moved++;
      stats.dropped += cards.length - 1;
    }
    if (Array.isArray(pick.rssSources) && pick.rssSources.length) {
      pick.rssMentions = rssIndependentMentions(pick);
      pick.rssScore = scoreRssWork(pick, today).score;
      pick.rssFirstSeen = pick.rssFirstSeen || pick.firstSeen || today;
    }
    picked.push({ item: pick, bucket, seq: cards[0].seq });
  }
  for (const key of buckets) {
    const items = picked.filter((p) => p.bucket === key);
    const rss = items.filter((p) => Array.isArray(p.item.rssSources) && p.item.rssSources.length)
      .sort((a, b) => (b.item.rssScore || 0) - (a.item.rssScore || 0) || a.seq - b.seq);
    const std = items.filter((p) => !(Array.isArray(p.item.rssSources) && p.item.rssSources.length))
      .sort((a, b) => a.seq - b.seq);
    data[key] = [...rss, ...std].map((p) => p.item);
  }
  return stats;
}

export { tagOldSeries };
