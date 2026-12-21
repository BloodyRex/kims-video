/**
 * Music Wall pipeline pure helpers: RSS parsing, source-specific classification,
 * work extraction, cross-source dedup/merge. No network or fs here (testable).
 */
import {
  MUSIC_GENRE_KEYWORDS,
  MUSIC_THEME_KEYWORDS,
  SOURCE_BY_ID,
  WORK_TYPE_IDS,
} from "../config/music-wall.config.js";
import { makeWorkId, normKeyPart, normText, fnv1a } from "../src/utils/musicWall.js";

export function decodeEntities(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ""; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ""; } })
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&hellip;/g, "…")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&lsquo;|&rsquo;/g, "’")
    .replace(/&ldquo;|&rdquo;/g, "“");
}

export function stripHtml(s) {
  return decodeEntities(String(s || ""))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTag(it, tag) {
  const m = it.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return m ? m[1] : "";
}

/** Minimal, dependency-free RSS 2.0 parser (enough for the four verified feeds). */
export function parseRss(xml) {
  const items = [...String(xml || "").matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  return items.map((it) => {
    const categories = [...it.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)]
      .map((m) => stripHtml(m[1]))
      .filter(Boolean);
    const thumb =
      (it.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i) || [])[1] ||
      (it.match(/<media:content[^>]+url=["']([^"']+)["']/i) || [])[1] ||
      (it.match(/<enclosure[^>]+url=["']([^"']+)["']/i) || [])[1] ||
      "";
    const rawDesc = getTag(it, "description") || getTag(it, "content:encoded") || "";
    const descPlain = stripHtml(rawDesc);
    const descImage = (rawDesc.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || "";
    return {
      title: stripHtml(getTag(it, "title")),
      link: stripHtml(getTag(it, "link")),
      guid: stripHtml(getTag(it, "guid")),
      pubDate: stripHtml(getTag(it, "pubDate")),
      description: descPlain,
      content: stripHtml(getTag(it, "content:encoded")),
      author: stripHtml(getTag(it, "dc:creator") || getTag(it, "author")),
      categories,
      image: decodeEntities(thumb || descImage || ""),
    };
  }).filter((x) => x.title && x.link);
}

export function toIsoDate(pubDate) {
  const t = Date.parse(pubDate || "");
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}

function hasKeyword(hay, kw) {
  const k = String(kw || "").toLowerCase().trim();
  if (!k) return false;
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, "i").test(hay);
}

export function inferGenres(text, extraText = "") {
  const hay = ` ${String(text || "").toLowerCase()} ${String(extraText || "").toLowerCase()} `;
  const out = [];
  for (const [genre, keywords] of Object.entries(MUSIC_GENRE_KEYWORDS)) {
    if (keywords.some((k) => hasKeyword(hay, k))) out.push(genre);
  }
  return out.slice(0, 6);
}

export function inferThemes(text, categories = []) {
  const hay = ` ${String(text || "").toLowerCase()} ${(categories || []).join(" ").toLowerCase()} `;
  const out = [];
  for (const [theme, keywords] of Object.entries(MUSIC_THEME_KEYWORDS)) {
    if (keywords.some((k) => hasKeyword(hay, k))) out.push(theme);
  }
  return [...new Set(out)];
}

export function detectWorkType(text, fallback = "album") {
  const t = ` ${String(text || "").toLowerCase()} `;
  if (/\b(soundtrack|original score|original motion picture|film score|game score|ost)\b/.test(t)) return "soundtrack";
  if (/\b(concept album|rock opera|song cycle)\b/.test(t)) return "concept";
  if (/\b(live album|live at|live recording|live from)\b/.test(t)) return "live";
  if (/\b(collaboration|collab|split|featuring)\b/.test(t)) return "collab";
  if (/\bep\b|e\.p\./.test(t)) return "ep";
  if (/\b(mixtape|lp|album|full-length|record)\b/.test(t)) return "album";
  if (/\b(single|song|track|cover of)\b/.test(t)) return "single";
  return WORK_TYPE_IDS.includes(fallback) ? fallback : "album";
}

/** Review feeds default to album; only explicit EP/soundtrack/live/concept override. */
export function reviewWorkType(title, text = "") {
  if (/\bEP\b|e\.p\./i.test(title)) return "ep";
  if (/\b(soundtrack|original score|film score|game score|original motion picture)\b/i.test(text)) return "soundtrack";
  if (/\b(live album|live at|live recording)\b/i.test(text)) return "live";
  if (/\bconcept album|rock opera\b/i.test(text)) return "concept";
  return "album";
}

function cleanTitle(s) {
  return decodeEntities(String(s || ""))
    .replace(/\s+/g, " ")
    .trim();
}

function extractQuoted(s) {
  const m = String(s || "").match(/[“"]([^”"]{2,90})[”"]/);
  return m ? cleanTitle(m[1]) : "";
}

function parseDashTitle(title) {
  const t = cleanTitle(title);
  const m = t.match(/^(.{2,80}?)\s+[–—-]\s+(.{1,120})$/);
  if (!m) return null;
  return { artist: cleanTitle(m[1]), title: cleanTitle(m[2]) };
}

function parseBandcampTitle(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  const m = t.match(/^(.{2,80}?),\s*[“"](.{1,140})[”"]\s*$/);
  if (!m) return null;
  return { artist: cleanTitle(m[1]), title: cleanTitle(m[2]) };
}

function genericCategorySet() {
  return new Set([
    "new music", "news", "interviews", "q&a", "columns", "lists", "features",
    "reviews", "reviews / albums", "reviews / tracks", "the pitch", "features",
  ]);
}

/** Build the canonical article record (all collected items keep source identity). */
export function buildArticleRecord(sourceId, item, sourceCategory) {
  const source = SOURCE_BY_ID[sourceId];
  const url = item.link;
  return {
    id: `art-${sourceId}-${fnv1a(url).toString(36)}`,
    source: sourceId,
    sourceName: source?.name || sourceId,
    sourceCategory: sourceCategory || item.categories?.[0] || "",
    sourceCategories: item.categories || [],
    title: cleanTitle(item.title),
    url,
    publishedAt: toIsoDate(item.pubDate),
    author: item.author || "",
    excerpt: String(item.description || "").slice(0, 280),
    image: item.image || "",
  };
}

function makeWorkFromExtraction({ sourceId, article, extracted, today }) {
  const source = SOURCE_BY_ID[sourceId];
  const text = `${extracted.title} ${extracted.artist} ${article.excerpt} ${(article.sourceCategories || []).join(" ")}`;
  const autoTags = extracted.autoTags || inferGenres(text);
  const themes = extracted.themes || inferThemes(text, article.sourceCategories);
  const workType = extracted.workType || detectWorkType(text, "album");
  if (workType === "soundtrack") themes.push("soundtrack");
  if (workType === "live") themes.push("live");
  if (workType === "collab") themes.push("collaboration");
  if (workType === "concept") themes.push("concept");
  const id = extracted.artist
    ? makeWorkId(extracted.artist, extracted.title)
    : makeWorkId(`unknown-${sourceId}`, extracted.title);
  const srcRecord = {
    source: sourceId,
    sourceName: source?.name || sourceId,
    sourceCategory: article.sourceCategory,
    sourceCategories: article.sourceCategories,
    articleTitle: article.title,
    url: article.url,
    publishedAt: article.publishedAt,
    author: article.author,
    excerpt: article.excerpt,
    image: article.image,
  };
  return {
    id,
    title: extracted.title,
    artist: extracted.artist || "",
    workType,
    releaseDate: extracted.releaseDate || "",
    year: (extracted.releaseDate || article.publishedAt || "").slice(0, 4),
    cover: extracted.cover || article.image || "",
    autoTags: [...new Set(autoTags)],
    themes: [...new Set(themes)],
    sourceTags: [...new Set([article.sourceCategory, ...(article.sourceCategories || [])].filter(Boolean))],
    sources: [srcRecord],
    editorialPick: !!extracted.editorialPick,
    review: !!extracted.review,
    firstSeen: (article.publishedAt || today).slice(0, 10),
    lastSeen: today,
  };
}

function specialRecord(article, today) {
  const text = `${article.title} ${article.excerpt} ${(article.sourceCategories || []).join(" ")}`;
  return {
    ...article,
    kind: "article",
    autoTags: inferGenres(text),
    themes: inferThemes(text, article.sourceCategories),
    firstSeen: (article.publishedAt || today).slice(0, 10),
    lastSeen: today,
  };
}

/** Classify one RSS item into work / special / news, preserving original fields. */
export function classifyItem(sourceId, item, feedSection = "All", today = new Date().toISOString().slice(0, 10)) {
  const cats = item.categories || [];
  const primary = cats[0] || feedSection || "";
  const text = `${item.title} ${item.description}`;
  const baseArticle = buildArticleRecord(sourceId, item, primary);

  if (sourceId === "bandcamp") {
    if (/album of the day/i.test(primary) || /album of the day/i.test(feedSection)) {
      const parsed = parseBandcampTitle(item.title);
      if (parsed) {
        return {
          kind: "work",
          article: baseArticle,
          work: makeWorkFromExtraction({
            sourceId, article: baseArticle, today,
            extracted: {
              artist: parsed.artist,
              title: parsed.title,
              workType: detectWorkType(parsed.title, "album"),
              editorialPick: true,
              review: true,
            },
          }),
        };
      }
    }
    return { kind: "special", article: specialRecord(baseArticle, today) };
  }

  if (sourceId === "pitchfork") {
    const isReview = /reviews?\s*\/\s*albums/i.test(primary) || /album reviews|best new music/i.test(feedSection);
    if (isReview) {
      return {
        kind: "work",
        article: baseArticle,
        work: makeWorkFromExtraction({
          sourceId, article: baseArticle, today,
          extracted: {
            artist: "", // filled by article page meta (<title>Artist: Album Album Review | Pitchfork)
            title: cleanTitle(item.title),
            workType: reviewWorkType(item.title, text),
            editorialPick: /best new music|best new albums/i.test(feedSection),
            review: true,
          },
        }),
      };
    }
    if (/^news$/i.test(primary) || /^news$/i.test(feedSection)) return { kind: "news", article: baseArticle };
    return { kind: "special", article: specialRecord(baseArticle, today) };
  }

  if (sourceId === "quietus") {
    if (/subscriber-area|low culture podcast/i.test(item.link) || /low culture essay|organic intelligence|low culture podcast/i.test(primary)) {
      return { kind: "news", article: baseArticle, paywalled: true };
    }
    if (/^reviews?$/i.test(primary) || /^album of the week|reissue of the week/i.test(primary)) {
      const parsed = parseDashTitle(item.title);
      if (parsed) {
        return {
          kind: "work",
          article: baseArticle,
          work: makeWorkFromExtraction({
            sourceId, article: baseArticle, today,
            extracted: {
              artist: parsed.artist,
              title: parsed.title,
              workType: reviewWorkType(parsed.title, `${item.title} ${item.description}`),
              editorialPick: /album of the week|reissue of the week/i.test(primary),
              review: true,
            },
          }),
        };
      }
    }
    if (/^news$|remember them/i.test(primary)) return { kind: "news", article: baseArticle };
    return { kind: "special", article: specialRecord(baseArticle, today) };
  }

  if (sourceId === "stereogum") {
    if (cats.some((c) => /^new music$/i.test(c))) {
      const generic = genericCategorySet();
      const t = cleanTitle(item.title);
      const artistCandidates = cats.filter((c) => !generic.has(c.toLowerCase()) && c.toLowerCase() !== feedSection.toLowerCase());
      const artistTag = artistCandidates.find((c) => t.toLowerCase().includes(c.toLowerCase())) || artistCandidates[0] || "";
      let workTitle = "";
      const albumMatch = t.match(/(?:announce|announces|detail|details|share|shares|release|releases|unveil|unveils)\s+(?:new\s+|debut\s+)?(?:album|ep|mixtape|lp|record)\s+(?:called\s+|titled\s+)?(.+?)(?::|$)/i);
      if (albumMatch) workTitle = cleanTitle(albumMatch[1]);
      if (!workTitle && /(?:\bhear\b|\blisten\b|\bshare[sd]?\b|\bcover\b|\bremix\b|\bsingle\b|\bep\b|\bsong\b|\btrack\b)/i.test(t)) {
        const quoted = extractQuoted(t);
        if (quoted) workTitle = quoted;
      }
      if (!workTitle && artistTag) {
        const poss = t.match(new RegExp(`${escapeRegExp(artistTag).replace(/\s+/g, "\\s+")}[’']s\\s+(?:new\\s+)?(?:album|ep|single|song)?\\s*(.+)$`, "i"));
        if (poss) workTitle = cleanTitle(poss[1]);
      }
      // No work-like signal (e.g. a band reunion / news item tagged New Music):
      // keep it as a Special/source record instead of fabricating a long work title.
      if (!workTitle) return { kind: "special", article: specialRecord(baseArticle, today) };
      return {
        kind: "work",
        article: baseArticle,
        work: makeWorkFromExtraction({
          sourceId, article: baseArticle, today,
          extracted: {
            artist: artistTag,
            title: workTitle,
            workType: detectWorkType(text, "single"),
            editorialPick: true,
            review: false,
          },
        }),
      };
    }
    if (/^news$/i.test(primary)) return { kind: "news", article: baseArticle };
    return { kind: "special", article: specialRecord(baseArticle, today) };
  }

  return { kind: "news", article: baseArticle };
}

function escapeRegExp(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Merge one classified result into an existing work (dedup but keep all sources). */
export function mergeWorkInto(existing, incoming, today) {
  if (!existing) return { ...incoming, lastSeen: today };
  const sources = [...(existing.sources || [])];
  for (const ns of incoming.sources || []) {
    const idx = sources.findIndex((s) => s.source === ns.source && s.url === ns.url);
    if (idx >= 0) {
      // keep original publishedAt/excerpt if present, refresh missing fields
      sources[idx] = { ...sources[idx], ...ns, publishedAt: sources[idx].publishedAt || ns.publishedAt };
    } else {
      const sameSourceIdx = sources.findIndex((s) => s.source === ns.source && s.articleTitle === ns.articleTitle);
      if (sameSourceIdx >= 0) sources[sameSourceIdx] = { ...sources[sameSourceIdx], ...ns };
      else sources.push(ns);
    }
  }
  return {
    ...existing,
    artist: existing.artist || incoming.artist,
    title: existing.title || incoming.title,
    workType: existing.workType && existing.workType !== "other" ? existing.workType : incoming.workType,
    releaseDate: existing.releaseDate || incoming.releaseDate || "",
    cover: existing.cover || incoming.cover || "",
    autoTags: [...new Set([...(existing.autoTags || []), ...(incoming.autoTags || [])])],
    themes: [...new Set([...(existing.themes || []), ...(incoming.themes || [])])],
    sourceTags: [...new Set([...(existing.sourceTags || []), ...(incoming.sourceTags || [])])],
    editorialPick: !!(existing.editorialPick || incoming.editorialPick),
    review: !!(existing.review || incoming.review),
    firstSeen: existing.firstSeen || incoming.firstSeen,
    lastSeen: today,
    sources: sources.sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""))),
  };
}

/**
 * Merge this run's classified items into the persisted wall.
 * @returns {{ works: object[], specials: object[], articles: object[], newWorks: number, updatedWorks: number }}
 */
export function mergeWallData({ existing, collected, today }) {
  const workMap = new Map();
  for (const w of existing?.works || []) if (w?.id) workMap.set(w.id, w);
  let newWorks = 0;
  let updatedWorks = 0;
  for (const item of collected) {
    if (item.kind === "work" && item.work?.id) {
      const old = workMap.get(item.work.id);
      if (old) { workMap.set(item.work.id, mergeWorkInto(old, item.work, today)); updatedWorks++; }
      else { workMap.set(item.work.id, { ...item.work, lastSeen: today }); newWorks++; }
    }
  }
  for (const w of workMap.values()) {
    // If a work's only source was removed? no; keep all history
    if (!w.sources?.length) workMap.delete(w.id);
  }

  const mergeByUrl = (oldList, newList) => {
    const map = new Map();
    for (const x of oldList || []) if (x?.url) map.set(x.url, x);
    for (const x of newList || []) {
      if (!x?.url) continue;
      const old = map.get(x.url);
      map.set(x.url, old ? { ...old, ...x, firstSeen: old.firstSeen || x.firstSeen } : x);
    }
    return [...map.values()].sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
  };
  const incomingArticles = collected.map((c) => c.article).filter(Boolean);
  const articles = mergeByUrl(existing?.articles, incomingArticles).slice(0, 900);
  const incomingSpecials = collected.filter((c) => c.kind === "special" && c.article).map((c) => c.article);
  const specials = mergeByUrl(existing?.specials, incomingSpecials).slice(0, 400);
  const works = [...workMap.values()].sort((a, b) =>
    String(b.firstSeen || "").localeCompare(String(a.firstSeen || "")) || String(a.id).localeCompare(String(b.id))
  );
  return { works, specials, articles, newWorks, updatedWorks };
}
