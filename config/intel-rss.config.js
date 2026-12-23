/**
 * Editorial RSS sources for movie & TV recommendations (Rex 2026-12-23).
 *
 * Each source is independent: enabled/disabled individually (`enabled`), has
 * its own feed timeout/retry/isolation, and is extensible by appending an entry.
 * `media`: "movie" | "tv" | "any" — a hint passed to TMDB resolution; strict
 * movie feeds only accept TMDB movie matches, strict TV feeds only TV matches,
 * "any" lets TMDB decide the media type.
 * `quality`: editorial weight (0-10) used by the ranking score together with
 * independent-source diversity and article freshness (never a raw mention count).
 *
 * Letterboxd Journal is kept as a disabled entry: its feed answered with a
 * Cloudflare "Just a moment..." 403 challenge from CI, so enabling it now would
 * only produce failures. Flip `enabled` when the feed becomes reachable.
 */
export const INTEL_RSS_SOURCES = [
  {
    id: "indiewire_movies",
    name: "IndieWire Movies",
    home: "https://www.indiewire.com/c/criticism/movies/",
    feed: "https://www.indiewire.com/c/criticism/movies/feed",
    media: "movie",
    quality: 10,
    enabled: true,
    allowSummaryExtraction: false,
  },
  {
    id: "filmstage",
    name: "The Film Stage",
    home: "https://thefilmstage.com/",
    feed: "https://thefilmstage.com/feed/",
    media: "movie",
    quality: 9,
    enabled: true,
    allowSummaryExtraction: false,
  },
  {
    id: "mubi",
    name: "MUBI Notebook",
    home: "https://mubi.com/en/notebook",
    feed: "https://mubi.com/notebook/posts.rss",
    media: "movie",
    quality: 9,
    enabled: true,
    allowSummaryExtraction: true,
  },
  {
    id: "indiewire_shows",
    name: "IndieWire Shows",
    home: "https://www.indiewire.com/c/criticism/shows/",
    feed: "https://www.indiewire.com/c/criticism/shows/feed",
    media: "tv",
    quality: 10,
    enabled: true,
    allowSummaryExtraction: false,
  },
  {
    id: "theplaylist",
    name: "The Playlist",
    home: "https://theplaylist.net/",
    feed: "https://theplaylist.net/feed/",
    media: "any",
    quality: 7.5,
    enabled: true,
    allowSummaryExtraction: false,
  },
  {
    id: "letterboxd",
    name: "Letterboxd Journal",
    home: "https://letterboxd.com/journal/",
    feed: "https://letterboxd.com/journal/feed/",
    media: "movie",
    quality: 8,
    enabled: false,
    allowSummaryExtraction: false,
    disabledReason: "Cloudflare 403 (Just a moment...) from CI network; feed not reachable",
  },
  // ── TV editorial feeds (tested 2026-12-24) ──
  {
    id: "tvline",
    name: "TVLine",
    home: "https://tvline.com/",
    feed: "https://tvline.com/feed/",
    media: "tv",
    quality: 8.5,
    enabled: true,
    allowSummaryExtraction: false,
    premiereNews: true,
  },
  {
    id: "collider_tv",
    name: "Collider TV",
    home: "https://collider.com/tv/",
    feed: "https://collider.com/feed/category/tv/",
    media: "tv",
    quality: 7,
    enabled: true,
    allowSummaryExtraction: false,
    premiereNews: true,
  },
  {
    id: "avclub_tv",
    name: "The A.V. Club TV",
    home: "https://www.avclub.com/tv",
    feed: "https://www.avclub.com/tv/rss",
    media: "tv",
    quality: 8.5,
    enabled: false,
    allowSummaryExtraction: false,
    disabledReason: "Cloudflare 403 (Just a moment...) — TV RSS unreachable from test/CI network",
  },
];

export const INTEL_RSS_SOURCE_BY_ID = Object.fromEntries(INTEL_RSS_SOURCES.map((s) => [s.id, s]));

export const INTEL_RSS_POLICY = Object.freeze({
  fetchTimeoutMs: 15000,
  fetchRetries: 3,
  resolveTimeoutMs: 20000,
  resolveBudgetPerRun: 80,       // max new TMDB resolution calls per run
  resolveConcurrency: 3,
  resolvedTtlDays: 30,           // re-check matched works every 30 days
  notFoundRetryDays: 7,          // retry unmatched title queries after a week
  maxResolvedCache: 800,
  maxCandidatesPerArticle: 2,
  maxSourcesPerWork: 24,
  maxWorks: 400,
  activeDaysForRetention: 400,   // safety cap only; old-work policy is authoritative
});

/** Enabled source ids after config + env override (INTEL_RSS_DISABLED=a,b). */
export function activeRssSourceIds(env = (typeof process !== "undefined" ? process.env : {}), sources = INTEL_RSS_SOURCES) {
  const disabled = new Set(String(env?.INTEL_RSS_DISABLED || "").split(",").map((s) => s.trim()).filter(Boolean));
  const only = new Set(String(env?.INTEL_RSS_ONLY || "").split(",").map((s) => s.trim()).filter(Boolean));
  return sources
    .filter((s) => s.enabled !== false && !disabled.has(s.id) && (only.size === 0 || only.has(s.id)))
    .map((s) => s.id);
}
