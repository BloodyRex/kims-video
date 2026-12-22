/**
 * Music Wall configuration (Rex 2026-12-22).
 * Sources: the four original public RSS feeds + three approved additions
 * (2026-12-22): Blow 吹音乐 (WordPress RSS), Modern Jazz Today (WP REST
 * `album` endpoint with embedded featured media), Apple Music Most-Played
 * Albums chart RSS (public Apple Marketing Tools JSON). No private API /
 * cookie / paid service. Do NOT add sources without explicit user approval.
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
  {
    // Traditional-Chinese Taiwanese music magazine (WordPress RSS). Node fetch
    // often receives the HTML homepage; the pipeline falls back to curl.
    id: "blow",
    name: "Blow 吹音乐",
    home: "https://blow.streetvoice.com/",
    feeds: [{ url: "https://blow.streetvoice.com/feed/", section: "All" }],
    color: "#FF5C8A",
  },
  {
    // Weekly "Featured Release" jazz album reviews via the public WP REST API;
    // `_embed=1` carries the featured media cover in the same response.
    id: "modernjazztoday",
    name: "Modern Jazz Today",
    home: "https://modernjazztoday.com/",
    feeds: [],
    restAlbums: "https://modernjazztoday.com/wp-json/wp/v2/album?per_page=10&_embed=1",
    color: "#C9A227",
  },
  {
    // Public Apple Marketing Tools most-played albums chart (5 storefronts).
    // Charting albums are treated as a 热门趋势 (trending) signal, not an
    // editorial review; see assignWorkCategories in src/utils/musicWall.js.
    id: "applemusic",
    name: "Apple Music",
    home: "https://music.apple.com/",
    feeds: [],
    charts: [
      { region: "us", label: "US", url: "https://rss.applemarketingtools.com/api/v2/us/music/most-played/10/albums.json" },
      { region: "cn", label: "CN", url: "https://rss.applemarketingtools.com/api/v2/cn/music/most-played/10/albums.json" },
      { region: "tw", label: "TW", url: "https://rss.applemarketingtools.com/api/v2/tw/music/most-played/10/albums.json" },
      { region: "hk", label: "HK", url: "https://rss.applemarketingtools.com/api/v2/hk/music/most-played/10/albums.json" },
      { region: "jp", label: "JP", url: "https://rss.applemarketingtools.com/api/v2/jp/music/most-played/10/albums.json" },
    ],
    color: "#FA243C",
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

// Theme quick-filter labels (keys mirror MUSIC_THEME_KEYWORDS).
// Only topic themes without a duplicate work-type equivalent are offered as
// quick filters (Rex 2026-12-22): concept / live / soundtrack / collaboration
// already exist in the work-type row, so they are excluded to keep the two
// filter rows complementary and combinable.
export const MUSIC_THEME_LABEL = {
  film: { zh: "影视配乐", en: "Film" },
  animation: { zh: "动画", en: "Animation" },
  game: { zh: "游戏", en: "Game" },
  festival: { zh: "电影节", en: "Festival" },
  anniversary: { zh: "周年纪念", en: "Anniversary" },
  collaboration: { zh: "合作", en: "Collab" },
  concept: { zh: "概念专辑", en: "Concept" },
  live: { zh: "现场", en: "Live" },
  soundtrack: { zh: "原声", en: "Soundtrack" },
};
export const MUSIC_THEME_FILTER_IDS = ["film", "animation", "game", "festival", "anniversary"];

// Daily display policy — 方案 A (Rex 2026-12-22 v2):
//  · Top tabs: 音乐发现 / 特别企划 / 历史档案
//  · Daily Picks (6) live inside 音乐发现 only, unaffected by accumulation
//  · 音乐发现 four categories: weekly cycle + daily accumulation, mimicking
//    Intelligence weekly lock — each category adds 3 works per day
//    (Mon 3 → Tue 6 → … → Sat 18), Sunday adds nothing (stays 18), then a
//    new week starts over with a rotated weekly batch; max 18 works/week.
//  · 特别企划: same weekly cycle + daily accumulation, adds up to 6 items/day
//    (2 special works + 4 topic articles; Mon–Sat, Sunday skipped), max 36/week.
//  · Archive accumulates every unique work across all categories (dedup by id).
export const MUSIC_WALL_DISPLAY = Object.freeze({
  dailyPicks: 6,
  categoryDailyAdd: 3,
  categoryWeeklyMax: 18,
  specialDailyAdd: 6,
  specialWeeklyMax: 36,
  specialWorkPerDay: 2,
  specialArticlePerDay: 4,
  rotationPoolSize: 42,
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
// Includes CJK keywords so Chinese/Japanese sources (Blow, Apple Music
// storefronts) infer the same canonical tags as English sources.
export const MUSIC_GENRE_KEYWORDS = {
  "Electronic": ["electronic", "electronica", "synth", "synthesizer", "club", "dance music", "電子", "电子", "電音", "电音", "舞曲", "電子音樂", "电子音乐", "エレクトロ"],
  "Ambient": ["ambient", "drone", "ethereal", "氛圍", "氛围", "環境音樂", "环境音乐", "アンビエント"],
  "Experimental": ["experimental", "avant", "avant-garde", "abstract", "noise", "free improvisation", "improvis", "實驗", "实验", "前衛", "前卫"],
  "Rock": ["rock", "guitar", "indie rock", "post-rock", "shoegaze", "搖滾", "摇滚", "後搖", "后摇", "後搖滾", "后摇滚", "另類搖滾", "另类摇滚", "獨立搖滾", "独立摇滚", "ロック"],
  "Punk": ["punk", "hardcore", "post-punk", "emo", "grunge", "龐克", "朋克", "後龐克", "后朋克", "パンク"],
  "Metal": ["metal", "doom", "black metal", "death metal", "sludge", "金屬", "金属", "金屬樂", "金属乐", "黑金屬", "黑金属", "メタル"],
  "Folk": ["folk", "traditional", "acoustic", "singer-songwriter", "americana", "民謠", "民谣", "原住民", "原住民語", "台語", "台语", "客語", "客语", "フォーク"],
  "Jazz": ["jazz", "bebop", "fusion", "swing", "爵士", "爵士樂", "爵士乐", "ジャズ"],
  "Classical": ["classical", "orchestra", "orchestral", "chamber", "opera", "baroque", "composer", "古典", "古典樂", "古典乐", "交響", "交响", "クラシック"],
  "Hip-Hop": ["hip hop", "hip-hop", "rap", "rapper", "trap", "mixtape", "嘻哈", "饒舌", "饶舌", "說唱", "说唱", "ヒップホップ", "ラップ"],
  "Pop": ["pop", "synth-pop", "dream pop", "k-pop", "j-pop", "chart", "流行", "流行樂", "流行乐", "華語流行", "华语流行", "國語流行", "国语流行", "廣東歌", "广东歌", "粵語", "粤语", "香港流行", "韓國流行", "韩国流行", "日本流行", "ポップ", "アイドル"],
  "R&B/Soul": ["soul", "r&b", "rnb", "funk", "gospel", "motown", "節奏藍調", "节奏蓝调", "靈魂", "灵魂", "放克", "ソウル"],
  "Country": ["country", "bluegrass", "鄉村", "乡村", "カントリー"],
  "Soundtrack": ["soundtrack", "original score", "ost", "film score", "video game music", "game score", "原聲", "原声", "原聲帶", "原声带", "配樂", "配乐", "サウンドトラック"],
  "World": ["world music", "latin", "afro", "celtic", "gamelan", "reggae", "dub", "salsa", "bossa nova", "世界音樂", "世界音乐", "拉丁", "雷鬼", "民族音樂", "民族音乐", "非洲", "佛朗明哥", "ワールド"],
  "Psychedelic": ["psychedelic", "psych", "迷幻", "サイケ"],
  "Industrial": ["industrial", "post-industrial", "工業", "工业", "インダストリアル"],
  "Indie": ["indie", "lo-fi", "bedroom pop", "underground", "diy", "獨立", "独立", "獨立音樂", "独立音乐", "インディー"],
};

export const MUSIC_THEME_KEYWORDS = {
  film: ["soundtrack", "film", "movie", "score", "cinema", "original motion picture", "電影配樂", "电影配乐", "電影原聲", "电影原声"],
  animation: ["animation", "anime", "animated", "動畫", "动画", "アニメ"],
  game: ["game", "video game", "gaming", "original score", "soundtrack", "遊戲配樂", "游戏配乐", "遊戲原聲", "游戏原声"],
  festival: ["festival", "live from", "live at the festival", "音樂節", "音乐节", "音樂祭", "音乐祭"],
  anniversary: ["anniversary", "reissue", "re-issue", "remaster", "20th", "25th", "30th", "40th", "50th", "週年", "周年", "紀念專輯", "纪念专辑", "復刻", "复刻", "重發", "重发"],
  collaboration: ["collaboration", "collab", "split album", "split ep", "joint album", "duet", "合作專輯", "合作专辑", "共同創作", "共同创作"],
  concept: ["concept album", "song cycle", "narrative album", "rock opera", "概念專輯", "概念专辑"],
  live: ["live album", "live at", "live recording", "concert film", "現場專輯", "现场专辑", "現場錄音", "现场录音"],
  soundtrack: ["soundtrack", "original score", "original motion picture", "原聲帶", "原声带", "電影配樂", "电影配乐"],
};
export const MUSIC_THEME_IDS = Object.keys(MUSIC_THEME_KEYWORDS);

export const DEFAULT_MUSIC_WALL_ADMIN_STATE = {
  preferences: { artists: [], genres: [], types: [], themes: [] },
  overrides: { works: {}, manualWorks: [] },
  sources: {}, // { [sourceId]: { enabled: boolean } } — empty = all enabled
};
