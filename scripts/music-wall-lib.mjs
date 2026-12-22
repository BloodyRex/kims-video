/**
 * Music Wall pipeline pure helpers: RSS parsing, source-specific classification,
 * work extraction, cross-source dedup/merge. No network or fs here (testable).
 */
import {
  MUSIC_GENRE_KEYWORDS,
  MUSIC_THEME_KEYWORDS,
  SOURCE_BY_ID,
  WORK_TYPE_IDS,
  CATEGORY_IDS,
} from "../config/music-wall.config.js";
import { makeWorkId, normKeyPart, normText, fnv1a, assignWorkCategories } from "../src/utils/musicWall.js";
import { toSimplified } from "../src/utils/zhVariants.js";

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
    const rawDesc = getTag(it, "description");
    const rawContent = getTag(it, "content:encoded");
    const descPlain = stripHtml(rawDesc || rawContent);
    // Prefer an inline <img> from description, then from content:encoded
    // (Blow 吹音乐 puts the article hero image in content:encoded only).
    const descImage = (rawDesc.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] ||
      (rawContent.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || "";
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
  if (/\b(live album|live at|live recording|live from|tour live|live session)\b|\(live\)/i.test(text)) return "live";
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
    "reviews", "reviews / albums", "reviews / tracks", "the pitch",
  ]);
}

// Apple Music storefront genre names (EN / ZH-Hans / ZH-Hant / JA) → canonical tags.
const APPLE_GENRE_RULES = [
  [/hip[- ]?hop|rap|嘻哈|饒舌|饶舌|說唱|说唱|ヒップホップ|ラップ/i, "Hip-Hop"],
  [/r&b|soul|節奏藍調|节奏蓝调|靈魂|灵魂|放克|ソウル/i, "R&B/Soul"],
  [/electronic|electronica|dance|電子|电子|電音|电音|舞曲|エレクトロ/i, "Electronic"],
  [/ambient|氛圍|氛围|環境音樂|环境音乐|アンビエント/i, "Ambient"],
  [/experimental|實驗|实验|前衛|前卫/i, "Experimental"],
  [/metal|金屬|金属|メタル|ヘヴィメタル/i, "Metal"],
  [/punk|龐克|朋克|パンク/i, "Punk"],
  [/alternative|另類|另类|オルタナティブ/i, "Indie"],
  [/rock|搖滾|摇滚|後搖|后摇|ロック/i, "Rock"],
  [/singer.?songwriter|folk|民謠|民谣|フォーク/i, "Folk"],
  [/jazz|爵士|ジャズ/i, "Jazz"],
  [/classical|古典|交響|交响|クラシック|オーケストラ/i, "Classical"],
  [/soundtrack|原聲|原声|配樂|配乐|サウンドトラック|動畫|动画|anime/i, "Soundtrack"],
  [/country|鄉村|乡村|カントリー/i, "Country"],
  [/world|拉丁|latin|reggae|雷鬼|世界音樂|世界音乐|非洲|afro|ワールド/i, "World"],
  [/psychedelic|迷幻|サイケ/i, "Psychedelic"],
  [/industrial|工業|工业|インダストリアル/i, "Industrial"],
  [/indie|獨立|独立|インディー/i, "Indie"],
  [/k-pop|kpop|韓國流行|韩国流行|韓國|韩流|j-pop|jpop|日本流行|華語流行|华语流行|國語流行|国语流行|廣東歌|广东歌|香港流行|粵語|粤语|流行|ポップ|アイドル|idol|\bpop\b/i, "Pop"],
];

export function appleGenreTags(genreNames = []) {
  const out = [];
  for (const name of genreNames || []) {
    const s = String(name || "");
    for (const [re, tag] of APPLE_GENRE_RULES) {
      if (re.test(s) && !out.includes(tag)) out.push(tag);
    }
  }
  return out;
}

/** Convert a Modern Jazz Today WP REST album object into a generic RSS-like item. */
export function mjtAlbumToItem(album) {
  if (!album || !album.link) return null;
  const rawTitle = cleanTitle(stripHtml(album.title?.rendered || album.title || ""));
  if (!rawTitle) return null;
  const emb = album._embedded?.["wp:featuredmedia"]?.[0];
  const image = emb?.media_details?.sizes?.medium_large?.source_url || emb?.source_url || "";
  const dateGmt = album.date_gmt ? `${String(album.date_gmt).replace(" ", "T")}Z` : album.date || "";
  return {
    title: rawTitle,
    link: stripHtml(album.link),
    guid: `mjt-${album.id || ""}`,
    pubDate: dateGmt,
    description: stripHtml(album.excerpt?.rendered || ""),
    content: stripHtml(album.content?.rendered || ""),
    author: "",
    categories: ["Featured Release"],
    image,
  };
}

/** Convert Apple Marketing Tools most-played albums JSON into generic items. */
export function appleChartToItems(json, label = "US", today = new Date().toISOString().slice(0, 10)) {
  const results = json?.feed?.results || [];
  const out = [];
  // Trending = current charts; catalog back-catalogue (e.g. 20-year-old albums
  // that always chart in CN) would otherwise flood the wall on first run.
  // Keep releases from the past 3 years (or with an unknown release date).
  const cutoffMs = Date.parse(`${today}T00:00:00Z`) - 3 * 365 * 86400000;
  results.forEach((entry, idx) => {
    const artist = cleanTitle(entry?.artistName || "");
    const name = cleanTitle(entry?.name || "");
    const url = String(entry?.url || "").trim();
    if (!artist || !name || !url) return;
    // Compilation / karaoke collections are not single works.
    if (/^(various artists|various|karaoke|compilation)$/i.test(artist)) return;
    if (/\bkaraoke\b/i.test(name)) return;
    const releaseDate = String(entry.releaseDate || "").slice(0, 10);
    const relMs = Date.parse(releaseDate ? `${releaseDate}T00:00:00Z` : "");
    if (Number.isFinite(relMs) && Number.isFinite(cutoffMs) && relMs < cutoffMs) return;
    const rank = idx + 1;
    out.push({
      title: name,
      link: url,
      pubDate: `${today}T00:00:00.000Z`,
      description: `Apple Music ${label} Most-Played Albums #${rank}`,
      categories: (entry.genres || []).map((g) => g?.name).filter(Boolean),
      image: entry.artworkUrl100 || "",
      artist,
      releaseDate,
      region: label,
      rank,
    });
  });
  return out;
}

/** Normalized title with common edition/format suffixes stripped (dedup only). */
function baseDedupTitle(title) {
  return normKeyPart(String(title || "")
    .replace(/\s*[-–—]\s*(EP|Single)\s*$/i, "")
    .replace(/\s*[-–—]\s*The\s+\d+(?:st|nd|rd|th)\s+Album\s*$/i, "")
    .replace(/\s*\((?:EP|Deluxe|Expanded|Special|Bonus)[^)]*\)\s*$/i, "")
    .replace(/\s*\[(?:Deluxe|Expanded|Special|Bonus)[^\]]*\]\s*$/i, ""));
}

/** Region-independent dedup key for an Apple chart item (ignores " - EP"/" - Single"). */
export function appleChartKey(item) {
  return `${normKeyPart(item?.artist || "")}|${baseDedupTitle(item?.title || "")}`;
}

const BLOW_GENERIC_TAGS = new Set([
  "新聞", "新闻", "新歌", "新專輯", "新专辑", "新作", "音樂節｜現場", "音乐节｜现场",
  "音樂節", "音乐节", "現場", "现场", "Line Today", "專訪", "专访", "專題", "专题",
  "評論", "评论", "特別企劃", "特别企划", "精選", "精选", "影音", "MV", "歌單", "歌单",
  "樂評", "乐评", "人物", "專欄", "专栏", "快訊", "快讯", "影音專區",
]);

/**
 * Blow 吹音乐 release extraction: only explicit release coverage becomes a
 * work (release verb + 專輯/EP/單曲 or a 《》 album title / 〈〉 song title);
 * concert/tour/feature articles stay as special topics or news.
 */
export function parseBlowRelease(rawTitle, categories = []) {
  const t = cleanTitle(rawTitle);
  if (!t) return null;
  const cats = (categories || []).map((c) => cleanTitle(c)).filter(Boolean);
  const albumTitles = [...t.matchAll(/《([^》]{1,60})》/g)].map((m) => cleanTitle(m[1])).filter(Boolean);
  const songTitles = [...t.matchAll(/〈([^〉]{1,60})〉/g)].map((m) => cleanTitle(m[1])).filter(Boolean);
  const releaseVerb = /(推出|發行|发行|發佈|發布|发布|釋出|释出|上線|上线|上架|數位發行|数位发行|全面上線|全面上线)/.test(t);
  const newSongCat = cats.some((c) => /^(新歌|新專輯|新专辑|新作|發片|發行|EP|單曲)$/i.test(c));
  if (!releaseVerb && !newSongCat) return null;
  // Song-title-only items need an explicit release verb (e.g. 釋出/上線/推出);
  // a listicle covering several 〈songs〉 must not become a fake work.
  if (!releaseVerb && !albumTitles.length) return null;
  const mentionsLongForm = /(專輯|专辑|大碟|EP|Mixtape|合輯|合辑|原聲帶|原声带)/i.test(`${t} ${cats.join(" ")}`);
  let title = "";
  if (mentionsLongForm && albumTitles.length) title = albumTitles[0];
  else if (songTitles.length) title = songTitles[0];
  else if (albumTitles.length) title = albumTitles[0];
  if (!title) return null;

  const artistTags = cats.filter((c) => !BLOW_GENERIC_TAGS.has(c));
  const hitArtists = [];
  for (const a of artistTags) {
    if (hitArtists.length >= 2) break;
    if (t.toLowerCase().includes(a.toLowerCase()) && !hitArtists.includes(a)) hitArtists.push(a);
  }
  let artist = hitArtists[0] || artistTags[0] || "";
  if (!artist) return null;
  if (hitArtists.length >= 2) {
    const stripped = t.replace(hitArtists[0], "").replace(hitArtists[1], "");
    if (/(合作|共同|攜手|携手|聯手|联手|feat\.?|合唱|對唱|对唱)/i.test(stripped)) {
      artist = `${hitArtists[0]} & ${hitArtists[1]}`;
    }
  }
  let workType = "single";
  if (/\bEP\b/i.test(t)) workType = "ep";
  else if (/(專輯|专辑|大碟|Mixtape|合輯|合辑)/i.test(t)) workType = "album";
  else if (/(單曲|单曲|新歌|歌曲|MV|影音)/i.test(t)) workType = "single";
  if (/(原聲帶|原声带|配樂|配乐|電影主題曲|电影主题曲|片尾曲|插曲)/i.test(t)) workType = "soundtrack";
  else if (/(現場專輯|现场专辑|現場錄音|现场录音|Live Album)/i.test(t)) workType = "live";
  return { artist, title, workType };
}

/** Modern Jazz Today album titles are "Album, Artist" (comma-separated). */
export function parseMjtTitle(rawTitle, fullText = "") {
  const t = cleanTitle(rawTitle);
  let artist = "";
  let title = t;
  const m = t.match(/^(.{2,120}),\s*([^,]{1,80})$/);
  if (m) {
    title = cleanTitle(m[1]);
    artist = cleanTitle(m[2]);
  }
  if (!artist) {
    const fm = String(fullText || "").match(/Featuring\s+([A-Z][\w .&'’-]{1,40}?)\s*[—–-]\s/);
    if (fm) artist = cleanTitle(fm[1]);
  }
  if (!artist) {
    const am = String(fullText || "").match(/(?:Featured Release\s+)?([A-Z][\w .&'’-]{1,40}?)\s+—\s+([^—]{2,80}?)\s+Album Overview/);
    if (am) {
      artist = cleanTitle(am[1]);
      if (!m) title = cleanTitle(am[2]);
    }
  }
  return { artist, title };
}

function parseAppleTitle(rawName) {
  const t = cleanTitle(rawName);
  const ep = t.match(/^(.+?)\s*[-–—]\s*EP$/i) || t.match(/^(.+?)\s*\((EP)\)$/i);
  const single = t.match(/^(.+?)\s*[-–—]\s*Single$/i);
  if (ep) return { title: cleanTitle(ep[1]), explicitType: "ep" };
  if (single) return { title: cleanTitle(single[1]), explicitType: "single" };
  return { title: t, explicitType: "" };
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
  // Blow 吹音乐: RSS description is a truncated snippet ending with "閱讀全文 …";
  // the full body lives in content:encoded (used for genre/theme inference).
  if (sourceId === "blow") {
    const cleanDesc = String(item.description || "").replace(/\s*閱讀全文[\s\S]*$/i, "").trim();
    item = {
      ...item,
      description: cleanDesc || stripHtml(item.content || "").slice(0, 280),
    };
  }
  const cats = item.categories || [];
  const primary = cats[0] || feedSection || "";
  const text = `${item.title} ${item.description}`;
  const baseArticle = buildArticleRecord(sourceId, item, primary);

  if (sourceId === "blow") {
    const parsed = parseBlowRelease(item.title, cats);
    if (parsed) {
      const fullText = `${item.title} ${item.description} ${item.content || ""}`;
      return {
        kind: "work",
        article: baseArticle,
        work: makeWorkFromExtraction({
          sourceId, article: baseArticle, today,
          extracted: {
            artist: parsed.artist,
            title: parsed.title,
            workType: parsed.workType,
            autoTags: inferGenres(fullText),
            // Title-only theme inference: the article body almost always
            // mentions 音樂節/巡演, which must not push a release into 特别企划.
            themes: inferThemes(item.title, cats),
            editorialPick: true,
            review: false,
          },
        }),
      };
    }
    // Only real features / new-song coverage become 特别企划 articles; live &
    // festival news (音樂節｜現場 / 演唱會) stays archived as news so it does
    // not crowd out topic features in the daily special rotation.
    if (cats.some((c) => /(新歌|專訪|专访|專題|专题|評論|评论|特別企劃|特别企划|樂評|乐评|專欄|专栏|歌單|歌单)/.test(c))) {
      return { kind: "special", article: specialRecord(baseArticle, today) };
    }
    return { kind: "news", article: baseArticle };
  }

  if (sourceId === "modernjazztoday") {
    // Use title + excerpt only for tags/workType; the full review body mentions
    // things like "jazz club", "acoustic quartet" or "Afro Blue" that would
    // mis-tag a straightforward jazz album.
    const excerptText = `${item.title} ${item.description || ""}`;
    const parsed = parseMjtTitle(item.title, `${excerptText} ${item.content || ""}`);
    // Work type comes from the title only (e.g. "… (Original Apple TV Soundtrack)"
    // or "Supernova – Live at Alte Oper Frankfurt"), not incidental body wording.
    const workType = reviewWorkType(parsed.title, parsed.title);
    const autoTags = [...new Set(["Jazz", ...inferGenres(excerptText)])].slice(0, 6);
    const themes = inferThemes(parsed.title, []);
    return {
      kind: "work",
      article: baseArticle,
      work: makeWorkFromExtraction({
        sourceId, article: baseArticle, today,
        extracted: {
          artist: parsed.artist,
          title: parsed.title,
          workType,
          autoTags,
          themes,
          cover: item.image || "",
          editorialPick: true,
          review: true,
        },
      }),
    };
  }

  if (sourceId === "applemusic") {
    const region = item.region || "US";
    const rank = Number(item.rank) || 0;
    const parsed = parseAppleTitle(item.title);
    const workType = parsed.explicitType || reviewWorkType(parsed.title, `${parsed.title} ${item.description || ""}`);
    const autoTags = [...new Set([...appleGenreTags(cats), ...inferGenres(`${parsed.title} ${item.artist || ""}`)])].slice(0, 6);
    const themes = inferThemes(`${parsed.title} ${item.artist || ""} ${cats.join(" ")}`, []);
    const category = `Most-Played Albums · ${region} #${rank}`;
    const article = {
      ...baseArticle,
      title: item.artist ? `${parsed.title} — ${item.artist}` : parsed.title,
      sourceCategory: category,
      sourceCategories: [category, ...cats].slice(0, 8),
      excerpt: `Apple Music ${region} Most-Played Albums chart #${rank}`,
    };
    const cover = /\/\d+x\d+bb\.(jpg|jpeg|png|webp)$/i.test(item.image || "")
      ? item.image.replace(/\/\d+x\d+bb\.(jpg|jpeg|png|webp)$/i, "/600x600bb.$1")
      : (item.image || "");
    return {
      kind: "work",
      article,
      work: makeWorkFromExtraction({
        sourceId, article, today,
        extracted: {
          artist: item.artist || "",
          title: parsed.title,
          workType,
          releaseDate: item.releaseDate || "",
          autoTags,
          themes,
          cover,
          editorialPick: false,
          review: false,
        },
      }),
    };
  }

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

function uniqueList(a = [], b = []) {
  return [...new Set([...(a || []), ...(b || [])].filter(Boolean))];
}

/** Merge one classified result into an existing work (dedup but keep all sources). */
export function mergeWorkInto(existing, incoming, today) {
  if (!existing) return { ...incoming, addedAt: incoming.addedAt || existing?.addedAt || today, lastSeen: today };
  const sources = [...(existing.sources || [])];
  for (const ns of incoming.sources || []) {
    const idx = sources.findIndex((s) => s.source === ns.source && s.url === ns.url && (ns.url || s.articleTitle === ns.articleTitle));
    if (idx >= 0) {
      const prevPub = /^\d{4}-\d{2}-\d{2}T/.test(sources[idx].publishedAt || "") ? sources[idx].publishedAt : "";
      sources[idx] = { ...sources[idx], ...ns, publishedAt: prevPub || ns.publishedAt || "" };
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
    year: existing.year || incoming.year || "",
    cover: existing.cover || incoming.cover || "",
    mbid: existing.mbid || incoming.mbid || "",
    autoTags: uniqueList(existing.autoTags, incoming.autoTags),
    tagsEn: uniqueList(existing.tagsEn, incoming.tagsEn),
    themes: uniqueList(existing.themes, incoming.themes),
    sourceTags: uniqueList(existing.sourceTags, incoming.sourceTags),
    categories: uniqueList(existing.categories, incoming.categories),
    editorialPick: !!(existing.editorialPick || incoming.editorialPick),
    review: !!(existing.review || incoming.review),
    highlight: existing.highlight || incoming.highlight || "",
    highlightEn: existing.highlightEn || incoming.highlightEn || "",
    summary: existing.summary || incoming.summary || "",
    summaryEn: existing.summaryEn || incoming.summaryEn || "",
    listeners: Math.max(existing.listeners || 0, incoming.listeners || 0),
    playcount: Math.max(existing.playcount || 0, incoming.playcount || 0),
    aiScore: existing.aiScore || incoming.aiScore || 0,
    recommendationTag: existing.recommendationTag || incoming.recommendationTag || "",
    recommendationTagEn: existing.recommendationTagEn || incoming.recommendationTagEn || "",
    recommendationTagId: existing.recommendationTagId || incoming.recommendationTagId || "",
    country: existing.country || incoming.country || "",
    catalogCategory: existing.catalogCategory || incoming.catalogCategory || "",
    firstSeen: existing.firstSeen || incoming.firstSeen,
    addedAt: existing.addedAt || incoming.addedAt || today,
    lastSeen: today,
    sources: sources.sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""))),
  };
}

/** Convert one legacy Intelligence music.json pick into a Music Wall work. */
export function convertMusicPick(pick, today) {
  if (!pick || !pick.title || !pick.artist) return null;
  const cat = CATEGORY_IDS.includes(pick.recommendationTagId) ? pick.recommendationTagId : "editor";
  const primary = String(pick.primaryType || "Album").toLowerCase();
  const workType = primary.includes("ep") ? "ep" : primary.includes("single") ? "single" : "album";
  const id = makeWorkId(pick.artist, pick.title);
  const relRaw = String(pick.releaseDate || "");
  const relYmd = /^\d{4}-\d{2}-\d{2}/.test(relRaw) ? relRaw.slice(0, 10) : `${pick.year || today.slice(0, 4)}-01-01`;
  const sourceRecord = {
    source: "music-picks",
    sourceName: "音乐精选",
    sourceCategory: pick.recommendationTag || cat,
    sourceCategories: [pick.recommendationTag || cat],
    articleTitle: pick.title,
    url: "",
    publishedAt: `${relYmd}T00:00:00.000Z`,
    author: "",
    excerpt: pick.highlight || pick.summary || "",
    image: pick.cover || "",
  };
  const text = `${pick.title} ${pick.tagsEn?.join(" ") || ""} ${pick.summaryEn || ""}`;
  return {
    id,
    mbid: pick.mbid || "",
    title: pick.title,
    artist: pick.artist,
    workType,
    releaseDate: pick.releaseDate || "",
    year: pick.year || String(pick.releaseDate || "").slice(0, 4),
    cover: pick.cover || "",
    autoTags: Array.isArray(pick.tags) && pick.tags.length ? pick.tags : inferGenres(text),
    tagsEn: Array.isArray(pick.tagsEn) ? pick.tagsEn : [],
    themes: inferThemes(`${pick.title} ${pick.summary || ""}`),
    sourceTags: [pick.recommendationTag || cat],
    categories: [cat],
    sources: [sourceRecord],
    editorialPick: cat === "editor",
    review: false,
    highlight: pick.highlight || "",
    highlightEn: pick.highlightEn || "",
    summary: pick.summary || "",
    summaryEn: pick.summaryEn || "",
    listeners: pick.listeners || 0,
    playcount: pick.playcount || 0,
    aiScore: pick.aiScore || 0,
    recommendationTag: pick.recommendationTag || "",
    recommendationTagEn: pick.recommendationTagEn || "",
    recommendationTagId: cat,
    country: pick.country || "",
    catalogCategory: cat,
    firstSeen: today,
    addedAt: today,
    lastSeen: today,
  };
}

function hasCjkChars(s) {
  return /[\u3400-\u9fff]/.test(String(s || ""));
}

function isSimplifiedScript(...parts) {
  return parts.every((p) => {
    const s = String(p || "");
    return !s || toSimplified(s) === s;
  });
}

/**
 * Grouping keys for cross-script / alias duplicates:
 *  · `at:` normalized artist + title (normKeyPart folds traditional → simplified)
 *  · `td:` normalized title + exact release date — catches the same release
 *    credited under different artist spellings (e.g. 徐佳瑩 vs LaLa Hsu,
 *    太妍 vs TAEYEON) across Apple storefronts / legacy music picks.
 */
function workGroupKeys(w) {
  const keys = [];
  const artist = normKeyPart(w.artist || "");
  const title = normKeyPart(w.title || "");
  if (title) keys.push(`at:${artist}|${title}`);
  const date = /^\d{4}-\d{2}-\d{2}/.test(String(w.releaseDate || "")) ? String(w.releaseDate).slice(0, 10) : "";
  const baseTitle = baseDedupTitle(w.title || "");
  if (date && baseTitle.length >= 2) keys.push(`td:${baseTitle}|${date}`);
  return keys;
}

/**
 * Merge duplicate works that share a grouping key (transitive across keys) and
 * re-key the survivor to the normalized work id so later runs merge by id.
 */
export function dedupeWorks(works, today) {
  const list = (Array.isArray(works) ? works : []).filter((w) => w && w.id);
  if (list.length < 2) return list;
  const parent = list.map((_, i) => i);
  const find = (i) => {
    let cur = i;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const seen = new Map();
  list.forEach((w, i) => {
    for (const key of workGroupKeys(w)) {
      if (seen.has(key)) union(seen.get(key), i);
      else seen.set(key, i);
    }
  });
  const groups = new Map();
  list.forEach((w, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(w);
  });
  const out = [];
  for (const group of groups.values()) {
    if (group.length === 1) { out.push(group[0]); continue; }
    // Canonical pick: CJK artist > simplified script > richer sources >
    // non-legacy source > earlier record > stable id.
    const sorted = [...group].sort((a, b) =>
      (hasCjkChars(b.artist) ? 1 : 0) - (hasCjkChars(a.artist) ? 1 : 0) ||
      (isSimplifiedScript(b.artist, b.title) ? 1 : 0) - (isSimplifiedScript(a.artist, a.title) ? 1 : 0) ||
      (b.sources?.length || 0) - (a.sources?.length || 0) ||
      ((b.sources || []).some((s) => s && s.source !== "music-picks") ? 1 : 0) - ((a.sources || []).some((s) => s && s.source !== "music-picks") ? 1 : 0) ||
      String(a.addedAt || a.firstSeen || "").localeCompare(String(b.addedAt || b.firstSeen || "")) ||
      String(a.id).localeCompare(String(b.id))
    );
    let canonical = { ...sorted[0] };
    for (const other of sorted.slice(1)) canonical = mergeWorkInto(canonical, other, today);
    canonical.id = makeWorkId(canonical.artist || "", canonical.title || "");
    out.push(canonical);
  }
  // Final safety net in case a re-keyed id collides with another survivor.
  const byId = new Map();
  for (const w of out) {
    const prev = byId.get(w.id);
    byId.set(w.id, prev ? mergeWorkInto(prev, w, today) : w);
  }
  return [...byId.values()];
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
      else { workMap.set(item.work.id, { ...item.work, addedAt: item.work.addedAt || today, lastSeen: today }); newWorks++; }
    }
  }
  const deduped = dedupeWorks([...workMap.values()], today);
  const keptWorks = [];
  for (const w of deduped) {
    if (!w.sources?.length) continue;
    w.addedAt = w.addedAt || String(w.firstSeen || today).slice(0, 10);
    w.categories = assignWorkCategories(w);
    keptWorks.push(w);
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
  const works = keptWorks.sort((a, b) =>
    String(b.addedAt || b.firstSeen || "").localeCompare(String(a.addedAt || a.firstSeen || "")) || String(a.id).localeCompare(String(b.id))
  );
  return { works, specials, articles, newWorks, updatedWorks };
}
