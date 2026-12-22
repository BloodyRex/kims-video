/**
 * Music Wall MVP configuration (Rex 2026-12-22).
 * Fixed first-batch sources — do NOT add sources without explicit user approval.
 * Every source uses public RSS only (verified in 音乐墙MVP-Phase1信息源验证-2026-12-22.md).
 */

export const MUSIC_WALL_SOURCES = [
  {
    id: "bandcamp",
    name: "Bandcamp Daily",
    home: "https://daily.bandcamp.com/",
    feeds: [{ url: "https://daily.bandcamp.com/feed", section: "All" }],
    color: "#1DA0C3",
  },
  {
    id: "pitchfork",
    name: "Pitchfork",
    home: "https://pitchfork.com/info/rss/",
    feeds: [
      { url: "https://pitchfork.com/feed/feed-album-reviews/rss", section: "Album Reviews" },
      { url: "https://pitchfork.com/feed/reviews/best/albums/rss", section: "Best New Music" },
      { url: "https://pitchfork.com/feed/feed-news/rss", section: "News" },
      { url: "https://pitchfork.com/feed/feed-features/rss", section: "Features" },
      { url: "https://pitchfork.com/feed/feed-the-pitch/rss", section: "The Pitch" },
    ],
    color: "#FF4D4D",
  },
  {
    id: "quietus",
    name: "The Quietus",
    home: "https://thequietus.com/",
    feeds: [{ url: "https://thequietus.com/feed/", section: "All" }],
    color: "#B58BFF",
    // Official RSS is Cloudflare-challenged from many datacenter IPs; keep a
    // verified public snapshot as seed/first-run fallback only (never overwrites
    // a successful live fetch, and never replaces newer existing records).
    seedFile: "scripts/music-wall-quietus-seed.json",
  },
  {
    id: "stereogum",
    name: "Stereogum",
    home: "https://www.stereogum.com/",
    feeds: [{ url: "https://stereogum.com/feed", section: "All" }],
    color: "#00CFFF",
  },
];

export const MUSIC_WALL_EXTRA_SOURCES = [
  { id: "music-picks", name: "音乐精选", nameEn: "Music Picks", home: "/intelligence", color: "#FFFF00", internal: true },
];

export const SOURCE_BY_ID = Object.fromEntries(
  [...MUSIC_WALL_SOURCES, ...MUSIC_WALL_EXTRA_SOURCES].map((s) => [s.id, s])
);

// Four core recommendation categories migrated from Intelligence music picks.
export const MUSIC_WALL_CATEGORIES = [
  { id: "trending", zh: "🔥 热门趋势", en: "🔥 Trending Now", shortZh: "热门趋势", shortEn: "Trending" },
  { id: "editor", zh: "⭐ 编辑推荐", en: "⭐ Editor's Pick", shortZh: "编辑推荐", shortEn: "Editor's Pick" },
  { id: "hidden", zh: "💎 隐藏宝石", en: "💎 Hidden Gem", shortZh: "隐藏宝石", shortEn: "Hidden Gem" },
  { id: "world", zh: "🌍 环球音乐", en: "🌍 Around the World", shortZh: "环球音乐", shortEn: "Around the World" },
];
export const CATEGORY_IDS = MUSIC_WALL_CATEGORIES.map((c) => c.id);
export const CATEGORY_BY_ID = Object.fromEntries(MUSIC_WALL_CATEGORIES.map((c) => [c.id, c]));

// Daily display policy (judgement call for continuous daily music wall):
//  · 6 pinned Daily Picks every day (same for all tabs)
//  · each core category shows a rolling 14-day pool, capped at 24 works
//  · at most 8 same-day new works admitted per category (overflow falls to Archive)
//  · Archive accumulates every unique work from all categories (dedup by work id)
export const MUSIC_WALL_DISPLAY = Object.freeze({
  dailyPicks: 6,
  categoryWindowDays: 14,
  dailyNewPerCategory: 8,
  categoryDisplayCap: 24,
  pageSize: 24,
});

export const MUSIC_WALL_WORK_TYPES = [
  { id: "album", zh: "专辑", en: "Album" },
  { id: "ep", zh: "EP", en: "EP" },
  { id: "single", zh: "单曲", en: "Single" },
  { id: "soundtrack", zh: "原声带", en: "Soundtrack" },
  { id: "live", zh: "现场录音", en: "Live" },
  { id: "collab", zh: "特别合作", en: "Collaboration" },
  { id: "concept", zh: "概念专辑", en: "Concept Album" },
  { id: "other", zh: "其他", en: "Other" },
];
export const WORK_TYPE_IDS = MUSIC_WALL_WORK_TYPES.map((t) => t.id);
export const WORK_TYPE_LABEL = Object.fromEntries(MUSIC_WALL_WORK_TYPES.map((t) => [t.id, t]));

// Canonical music style tags (auto-inferred, editable via Admin manualTags).
export const MUSIC_GENRE_KEYWORDS = {
  "Electronic": ["electronic", "electronica", "synth", "synthesizer", "club", "dance music"],
  "Ambient": ["ambient", "drone", "ethereal"],
  "Experimental": ["experimental", "avant", "avant-garde", "abstract", "noise", "free improvisation", "improvis"],
  "Rock": ["rock", "guitar", "indie rock", "post-rock", "shoegaze"],
  "Punk": ["punk", "hardcore", "post-punk", "emo", "grunge"],
  "Metal": ["metal", "doom", "black metal", "death metal", "sludge"],
  "Folk": ["folk", "traditional", "acoustic", "singer-songwriter", "americana"],
  "Jazz": ["jazz", "bebop", "fusion", "swing"],
  "Classical": ["classical", "orchestra", "orchestral", "chamber", "opera", "baroque", "composer"],
  "Hip-Hop": ["hip hop", "hip-hop", "rap", "rapper", "trap", "mixtape"],
  "Pop": ["pop", "synth-pop", "dream pop", "k-pop", "j-pop", "chart"],
  "R&B/Soul": ["soul", "r&b", "rnb", "funk", "gospel", "motown"],
  "Country": ["country", "bluegrass"],
  "Soundtrack": ["soundtrack", "original score", "ost", "film score", "video game music", "game score"],
  "World": ["world music", "latin", "afro", "celtic", "gamelan", "reggae", "dub", "salsa", "bossa nova"],
  "Psychedelic": ["psychedelic", "psych"],
  "Industrial": ["industrial", "post-industrial"],
  "Indie": ["indie", "lo-fi", "bedroom pop", "underground", "diy"],
};

export const MUSIC_THEME_KEYWORDS = {
  film: ["soundtrack", "film", "movie", "score", "cinema", "original motion picture"],
  animation: ["animation", "anime", "animated"],
  game: ["game", "video game", "gaming", "original score", "soundtrack"],
  festival: ["festival", "live from", "live at the festival"],
  anniversary: ["anniversary", "reissue", "re-issue", "remaster", "20th", "25th", "30th", "40th", "50th"],
  collaboration: ["collaboration", "collab", "split album", "split ep", "joint album", "duet"],
  concept: ["concept album", "song cycle", "narrative album", "rock opera"],
  live: ["live album", "live at", "live recording", "concert film"],
  soundtrack: ["soundtrack", "original score", "original motion picture"],
};

export const DEFAULT_MUSIC_WALL_ADMIN_STATE = {
  preferences: { artists: [], genres: [], types: [], themes: [] },
  overrides: { works: {}, manualWorks: [] },
  sources: {}, // { [sourceId]: { enabled: boolean } } — empty = all enabled
};
