/**
 * Music Pipeline — MusicBrainz + Last.fm data collection
 * Runs in GitHub Actions (Node.js), no Worker subrequest limits.
 */

// ── Genre EN→ZH translation (mirrors worker GENRE_ZH) ──
const GENRE_ZH = {
  "hip hop": "嘻哈", "hip-hop": "嘻哈", "rap": "说唱", "trap": "陷阱说唱", "gangsta rap": "匪帮说唱", "old school hip hop": "老派嘻哈", "east coast hip hop": "东岸嘻哈", "west coast hip hop": "西岸嘻哈", "southern hip hop": "南部嘻哈", "underground hip hop": "地下嘻哈", "alternative hip hop": "另类嘻哈", "jazz rap": "爵士说唱", "cloud rap": "云说唱", "drill": "钻头说唱", "grime": "格里姆", "uk hip hop": "英国嘻哈",
  "pop": "流行", "art pop": "艺术流行", "dream pop": "梦幻流行", "synth pop": "合成器流行", "indie pop": "独立流行", "electropop": "电子流行", "dance pop": "舞曲流行", "k-pop": "韩流", "j-pop": "日语流行", "french pop": "法国流行", "latin pop": "拉丁流行",
  "rock": "摇滚", "indie rock": "独立摇滚", "alternative rock": "另类摇滚", "classic rock": "经典摇滚", "hard rock": "硬摇滚", "progressive rock": "前卫摇滚", "psychedelic rock": "迷幻摇滚", "garage rock": "车库摇滚", "post-rock": "后摇滚", "math rock": "数学摇滚", "soft rock": "软摇滚", "southern rock": "南方摇滚", "stoner rock": "石人摇滚", "folk rock": "民谣摇滚", "blues rock": "蓝调摇滚",
  "electronic": "电子", "electronic music": "电子音乐", "edm": "电子舞曲", "house": "浩室", "deep house": "深度浩室", "tech house": "科技浩室", "progressive house": "前卫浩室", "trance": "迷幻", "techno": "铁克诺", "dubstep": "回响贝斯", "drum and bass": "鼓打贝斯", "ambient": "氛围", "idm": "智能舞曲", "breakbeat": "碎拍", "downtempo": "缓拍", "chillout": "弛放", "trip hop": "神游舞曲", "industrial": "工业", "synthwave": "合成器浪潮", "vaporwave": "蒸汽波",
  "r&b": "节奏蓝调", "rnb": "节奏蓝调", "soul": "灵魂", "neo soul": "新灵魂", "funk": "放克", "disco": "迪斯科", "motown": "摩城",
  "jazz": "爵士", "fusion": "融合爵士", "smooth jazz": "流畅爵士", "acid jazz": "酸爵士", "bebop": "比波普", "cool jazz": "冷爵士", "free jazz": "自由爵士", "latin jazz": "拉丁爵士",
  "metal": "金属", "heavy metal": "重金属", "black metal": "黑金属", "death metal": "死亡金属", "doom metal": "厄运金属", "thrash metal": "鞭挞金属", "power metal": "力量金属", "symphonic metal": "交响金属", "folk metal": "民谣金属", "pagan metal": "异教金属", "viking metal": "维京金属", "gothic metal": "哥特金属", "progressive metal": "前卫金属", "nu metal": "新金属", "metalcore": "金属核", "deathcore": "死核",
  "country": "乡村", "folk": "民谣", "indie folk": "独立民谣", "singer-songwriter": "唱作人",
  "blues": "蓝调", "reggae": "雷鬼", "dancehall": "舞厅", "ska": "斯卡",
  "latin": "拉丁", "salsa": "萨尔萨", "bossa nova": "波萨诺瓦", "samba": "桑巴", "reggaeton": "雷击顿", "cumbia": "昆比亚", "bachata": "巴恰塔",
  "classical": "古典", "orchestral": "管弦乐", "chamber music": "室内乐", "opera": "歌剧", "baroque": "巴洛克",
  "jesus": "福音", "gospel": "福音", "christian": "基督教音乐", "christmas": "圣诞音乐",
  "punk": "朋克", "pop punk": "流行朋克", "hardcore punk": "硬核朋克", "post-punk": "后朋克", "skate punk": "滑板朋克",
  "indie": "独立", "alternative": "另类", "experimental": "实验", "avant-garde": "先锋",
  "instrumental": "器乐", "lo-fi": "低保真", "noise": "噪音乐", "ambient pop": "氛围流行",
  "world": "世界音乐", "african": "非洲音乐", "afrobeat": "非洲节拍", "caribbean": "加勒比音乐", "celtic": "凯尔特音乐", "japanese": "日本音乐", "korean": "韩国音乐", "chinese": "中国音乐",
  "soundtrack": "原声", "score": "配乐", "video game music": "游戏音乐", "anime": "动漫",
  "children": "儿童音乐", "comedy": "喜剧", "spoken word": "朗诵", "audiobook": "有声书",
  "electronic pop": "电子流行", "dreamy": "梦幻", "melancholic": "忧郁", "energetic": "活力", "dark": "暗黑", "romantic": "浪漫", "sexy": "性感", "chill": "放松", "party": "派对", "summer": "夏日",
  "favorites": "精选", "best of": "精选", "seen live": "现场", "live": "现场", "cover": "翻唱", "remix": "混音", "remastered": "重制", "deluxe": "豪华版", "compilation": "合辑",
  "rapcore": "说唱核", "g-funk": "G放克", "hardcore hip hop": "硬核说唱", "abstract hip hop": "抽象说唱", "experimental hip hop": "实验说唱", "concept rap": "概念说唱",
  "happy hardcore": "快乐硬核", "jersey club": "泽西俱乐部", "new age": "新世纪", "meditation": "冥想", "relaxation": "放松",
  "tropical": "热带音乐", "anthem": "圣歌", "epic": "史诗", "orchestral pop": "管弦流行",
};

function intelGenreZH(tags) {
  if (!tags || !tags.length) return "";
  for (const t of tags) {
    const key = t.toLowerCase().trim();
    if (/^\d+$/.test(key)) continue;
    if (GENRE_ZH[key]) return GENRE_ZH[key];
  }
  for (const t of tags) {
    const key = t.toLowerCase().trim();
    if (!/^\d+$/.test(key)) return t;
  }
  return tags[0];
}

// ── Helpers ──
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const today = () => new Date().toISOString().split("T")[0];
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().split("T")[0];
function daysOld(dateStr) {
  if (!dateStr) return 999;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 999;
  return Math.floor((Date.now() - d.getTime()) / 86400000);
}

// ── Last.fm failure diagnostics (2026-12-19) ──
// Last.fm failures used to be swallowed silently (return null / [] with no log).
// After the API key stopped working on 2026-12-02 the pipeline produced 0
// candidates for 12 days with no warning anywhere. Log the first few failures
// with HTTP status + error body, then summarize; never log the API key itself.
const lfmDiag = { keyMissing: false, calls: 0, failures: 0, warned: 0, lastError: "" };
function noteLfmFailure(kind, status, body) {
  lfmDiag.failures++;
  const snippet = String(body || "").replace(/\s+/g, " ").slice(0, 160);
  lfmDiag.lastError = `${kind} → HTTP ${status}: ${snippet}`;
  if (lfmDiag.warned < 3) {
    lfmDiag.warned++;
    console.warn(`[LFM] ${kind} failed — HTTP ${status}: ${snippet}`);
  }
}

// ── MusicBrainz: fetch releases in date range (paginated) ──
async function fetchMBReleases(config) {
  const dateFrom = daysAgo(config.releaseWindowDays);
  const dateTo = today();
  const allReleases = [];

  const fetchPage = async (query, page, regional) => {
    const offset = page * config.mbPageSize;
    const qp = new URLSearchParams({
      query,
      fmt: "json",
      limit: String(config.mbPageSize),
      offset: String(offset),
    });
    const url = `https://musicbrainz.org/ws/2/release?${qp.toString()}`;

    let data = null;
    const MAX_ATTEMPTS = 4; // 2026-12-19: 503s were dropped after 1 try (lost whole 100-item pages)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": process.env.MUSICBRAINZ_USER_AGENT || "BloodyRex-Intelligence/1.0 (rexhr@yahoo.com)" },
        });
        if (res.ok) { data = await res.json(); break; }
        // Retry transient upstream errors (429 + 5xx + 408) with linear backoff.
        if (res.status === 429 || res.status === 408 || res.status >= 500) {
          if (attempt < MAX_ATTEMPTS - 1) {
            const waitMs = 2000 * (attempt + 1);
            console.warn(`MB page ${page}${regional ? " (regional)" : ""} ${res.status} — retry ${attempt + 1}/${MAX_ATTEMPTS - 1} in ${waitMs}ms`);
            await sleep(waitMs);
            continue;
          }
        }
        console.warn(`MB page ${page}${regional ? " (regional)" : ""} fail: ${res.status}`);
        break;
      } catch (e) {
        console.warn(`MB page ${page}${regional ? " (regional)" : ""} error:`, e.message);
        if (attempt < MAX_ATTEMPTS - 1) await sleep(2000 * (attempt + 1));
      }
    }

    if (!data?.releases?.length) return;
    const mapped = data.releases.map(r => ({
      mbid: r.id,
      title: r.title || "",
      artist: (r["artist-credit"] || []).map(ac => ac.name || ac.artist?.name || "").join(", "),
      releaseDate: r.date || "",
      year: (r.date || "").slice(0, 4),
      cover: "",
      status: r.status || "",
      country: r.country || "",
      primaryType: r["release-group"]?.["primary-type"] || "",
      secondaryTypes: r["release-group"]?.["secondary-types"] || [],
      tags: (r["release-group"]?.tags || []).map(t => t.name).slice(0, 5),
      artistMbid: r["artist-credit"]?.[0]?.artist?.id || "",
      releaseGroupMbid: r["release-group"]?.id || "",
      _regional: !!regional,
    }));
    allReleases.push(...mapped);
  };

  // Main pass: default relevance order (dominated by US/EU releases)
  for (let page = 0; page < config.mbPages; page++) {
    await fetchPage(`date:[${dateFrom} TO ${dateTo}]`, page, false);
    await sleep(1500); // MB rate limit: 1 req/s
  }

  // ── Regional bias (Rex 2026-08-24 环球音乐修复): default pass starves the
  // 🌍world category — CJK quota had zero material (live 2026-08-23: world=0).
  // Extra pages restricted to JP/KR/CN/TW/HK release countries feed regional
  // albums into the same candidate pool; they still must clear the same
  // validity/dedup/listener gates as everything else.
  const regionCountries = config.regionalBiasCountries || [];
  if (regionCountries.length) {
    const regionQuery = `date:[${dateFrom} TO ${dateTo}] AND country:(${regionCountries.join(" OR ")})`;
    for (let page = 0; page < (config.regionalBiasPages || 1); page++) {
      await fetchPage(regionQuery, page, true);
      await sleep(1500);
    }
    console.log(`[MB] Regional pass (+${regionCountries.join("/")}): total now ${allReleases.length}`);
  }

  return allReleases;
}

// ── Album type filter: keep Album/EP, exclude remixes/live/compilations ──
function isValidAlbum(r) {
  if (r.primaryType !== "Album" && r.primaryType !== "EP") return false;
  if (r.status === "Bootleg") return false;
  const st = new Set(r.secondaryTypes || []);
  const badST = ["Live", "Compilation", "Remix", "Soundtrack", "Demo", "Bootleg", "Karaoke", "Other"];
  for (const t of badST) { if (st.has(t)) return false; }
  const t = (r.title || "").toLowerCase();
  const badKW = ["live", "remastered", "deluxe", "expanded", "anniversary", "greatest hits", "the collection", "box set", "instrumental", "remix album", "karaoke", "bootleg", "demo"];
  for (const kw of badKW) { if (t.includes(kw)) return false; }
  return true;
}

// ── Deduplicate by release group (MB artist+title normalization) ──
function dedupByReleaseGroup(items) {
  const seen = new Set();
  return items.filter(item => {
    const key = `${item.artist.toLowerCase().trim()}|||${item.title.toLowerCase().trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Score artists by release count, multi-country, label spread ──
function scoreAndRankArtists(releases) {
  const artistMap = new Map();

  for (const r of releases) {
    const key = r.artist.toLowerCase().trim();
    if (!artistMap.has(key)) {
      artistMap.set(key, { name: r.artist, mbid: r.artistMbid || "", releaseCount: 0, countries: new Set(), hasOfficial: false, _regional: false });
    }
    const a = artistMap.get(key);
    if (!a.mbid && r.artistMbid) a.mbid = r.artistMbid;
    a.releaseCount++;
    if (r.country) a.countries.add(r.country);
    if (r.status === "Official") a.hasOfficial = true;
    if (r._regional) a._regional = true;
  }

  const scored = [...artistMap.values()].map(a => {
    let score = 0;
    score += Math.min(a.releaseCount, 10) * 5;          // up to 50 for release count
    score += Math.min(a.countries.size, 3) * 10;         // up to 30 for multi-country
    if (a.hasOfficial) score += 20;                       // +20 for official releases
    return { ...a, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// ── ListenBrainz popularity (primary source since 2026-12-19) ──
// Last.fm started returning 403 error 33 (Pro Required) on 2026-12-02. ListenBrainz
// (same MetaBrainz family, free) exposes bulk popularity endpoints keyed by MBID:
//   POST /1/popularity/artist        → total_user_count (= listeners) / total_listen_count (= playcount)
//   POST /1/popularity/release-group → same for albums
// Optional LISTENBRAINZ_TOKEN (user token) is sent when set — anonymous requests
// occasionally get 401 anti-scraper responses. Failure logs mirror lfmDiag.
const lbDiag = { calls: 0, failures: 0, lastError: "", tokenUsed: false };
function noteLbFailure(kind, status, body) {
  lbDiag.failures++;
  const snippet = String(body || "").replace(/\s+/g, " ").slice(0, 160);
  lbDiag.lastError = `${kind} → HTTP ${status}: ${snippet}`;
  if (lbDiag.failures <= 3) console.warn(`[LB] ${kind} failed — HTTP ${status}: ${snippet}`);
}
async function lbPost(path, payload) {
  lbDiag.calls++;
  const token = process.env.LISTENBRAINZ_TOKEN;
  lbDiag.tokenUsed = !!token;
  const headers = { "Content-Type": "application/json", "User-Agent": "KimVideo-Pipeline/1.0" };
  if (token) headers.Authorization = `Token ${token}`;
  try {
    const res = await fetch(`https://api.listenbrainz.org${path}`, {
      method: "POST", headers, body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      noteLbFailure(path, res.status, body);
      return null;
    }
    return await res.json();
  } catch (e) {
    noteLbFailure(path, "network", e.message);
    return null;
  }
}
async function fetchListenBrainzArtistStats(mbids) {
  const out = new Map();
  const uniq = [...new Set(mbids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    const data = await lbPost("/1/popularity/artist", { artist_mbids: chunk, inc: "total_listen_count,total_user_count" });
    if (Array.isArray(data)) {
      for (const row of data) {
        if (!row?.artist_mbid) continue;
        out.set(row.artist_mbid, {
          listeners: Number(row.total_user_count) || 0,
          playcount: Number(row.total_listen_count) || 0,
        });
      }
    }
  }
  return out;
}
async function fetchListenBrainzReleaseGroupStats(mbids) {
  const out = new Map();
  const uniq = [...new Set(mbids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    const data = await lbPost("/1/popularity/release-group", { release_group_mbids: chunk, inc: "total_listen_count,total_user_count" });
    if (Array.isArray(data)) {
      for (const row of data) {
        if (!row?.release_group_mbid) continue;
        out.set(row.release_group_mbid, {
          listeners: Number(row.total_user_count) || 0,
          playcount: Number(row.total_listen_count) || 0,
        });
      }
    }
  }
  return out;
}

// ── Last.fm: fetch artist info (listeners, playcount, tags) ──
async function fetchArtistInfo(artistName) {
  if (!process.env.LASTFM_API_KEY) { lfmDiag.keyMissing = true; return null; }
  lfmDiag.calls++;
  try {
    const url = new URL("https://ws.audioscrobbler.com/2.0/");
    url.searchParams.set("method", "artist.getinfo");
    url.searchParams.set("artist", artistName);
    url.searchParams.set("api_key", process.env.LASTFM_API_KEY);
    url.searchParams.set("format", "json");

    const res = await fetch(url.toString(), {
      headers: { "User-Agent": "KimVideo-Pipeline/1.0" },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      noteLfmFailure(`artist.getinfo "${artistName}"`, res.status, body);
      return null;
    }
    const data = await res.json();
    if (data?.error) {
      noteLfmFailure(`artist.getinfo "${artistName}"`, res.status, `${data.error}: ${data.message || ""}`);
      return null;
    }
    if (data?.artist?.stats) {
      return {
        listeners: parseInt(data.artist.stats.listeners) || 0,
        playcount: parseInt(data.artist.stats.playcount) || 0,
        tags: (data.artist.tags?.tag || []).map(t => t.name).slice(0, 10),
      };
    }
    return null;
  } catch (e) {
    noteLfmFailure(`artist.getinfo "${artistName}"`, "network", e.message);
    return null;
  }
}

// ── Last.fm: fetch album info (listeners, playcount, tags) ──
async function fetchAlbumInfo(artist, album) {
  if (!process.env.LASTFM_API_KEY) { lfmDiag.keyMissing = true; return null; }
  lfmDiag.calls++;
  try {
    const url = new URL("https://ws.audioscrobbler.com/2.0/");
    url.searchParams.set("method", "album.getinfo");
    url.searchParams.set("artist", artist);
    url.searchParams.set("album", album);
    url.searchParams.set("api_key", process.env.LASTFM_API_KEY);
    url.searchParams.set("format", "json");

    const res = await fetch(url.toString(), {
      headers: { "User-Agent": "KimVideo-Pipeline/1.0" },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      noteLfmFailure(`album.getinfo "${artist} / ${album}"`, res.status, body);
      return null;
    }
    const data = await res.json();
    if (data?.error) {
      noteLfmFailure(`album.getinfo "${artist} / ${album}"`, res.status, `${data.error}: ${data.message || ""}`);
      return null;
    }
    if (data?.album) {
      return {
        listeners: parseInt(data.album.listeners) || 0,
        playcount: parseInt(data.album.playcount) || 0,
        tags: (data.album.tags?.tag || []).map(t => t.name).slice(0, 5),
      };
    }
    return null;
  } catch (e) {
    noteLfmFailure(`album.getinfo "${artist} / ${album}"`, "network", e.message);
    return null;
  }
}

// ── iTunes Search cover art fallback (no API key; Cover Art Archive misses many
// releases — live data 2026-08-22 showed 12/15 picks without a cover) ──
async function fetchItunesCover(artist, album) {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${album}`)}&entity=album&limit=1`;
    const res = await fetch(url, { headers: { "User-Agent": "KimVideo-Pipeline/1.0" } });
    if (!res.ok) return "";
    const data = await res.json();
    const art = data?.results?.[0]?.artworkUrl100;
    // upgrade 100x100 thumbnail to 600x600
    return art ? art.replace(/\/\d+x\d+bb\.jpg$/, "/600x600bb.jpg") : "";
  } catch {
    return "";
  }
}

// ── Last.fm: fetch top albums by genre tag (charts) ──
async function fetchCharts(config) {
  if (!process.env.LASTFM_API_KEY) { lfmDiag.keyMissing = true; return []; }
  const seen = new Set();
  const all = [];

  for (const tag of config.chartTags) {
    try {
      await sleep(300); // throttle
      const url = new URL("https://ws.audioscrobbler.com/2.0/");
      url.searchParams.set("method", "tag.gettopalbums");
      url.searchParams.set("tag", tag);
      url.searchParams.set("limit", "30");
      url.searchParams.set("api_key", process.env.LASTFM_API_KEY);
      url.searchParams.set("format", "json");

      lfmDiag.calls++;
      const res = await fetch(url.toString(), {
        headers: { "User-Agent": "KimVideo-Pipeline/1.0" },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        noteLfmFailure(`tag.gettopalbums "${tag}"`, res.status, body);
        continue;
      }
      const data = await res.json();
      if (data?.error) {
        noteLfmFailure(`tag.gettopalbums "${tag}"`, res.status, `${data.error}: ${data.message || ""}`);
        continue;
      }
      if (data?.albums?.album) {
        for (const a of data.albums.album) {
          const key = (a.name + "|||" + (a.artist?.name || "")).toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            all.push({
              title: a.name || "",
              artist: a.artist?.name || "",
              listeners: 0,
              playcount: 0,
              cover: a.image?.find(i => i.size === "large")?.["#text"]
                || a.image?.find(i => i.size === "extralarge")?.["#text"]
                || "",
              mbid: a.mbid || "",
              releaseDate: "",
              year: "",
              primaryType: "Album",
              secondaryTypes: [],
              lfmTags: [],
              tags: [],
              tagsEn: [],
              genre: "",
            });
          }
        }
      }
    } catch (e) {
      noteLfmFailure(`tag.gettopalbums "${tag}"`, "network", e.message);
    }
  }

  return all;
}

// ── Scoring formula ──
function scoreCandidate(artistListeners, albumListeners, releaseDaysOld) {
  const artistScore = Math.min(40, Math.log10(Math.max(1, artistListeners)) / 6 * 40);
  const albumScore = Math.min(30, Math.log10(Math.max(1, albumListeners)) / 6 * 30);
  const freshness = Math.max(0, 30 - releaseDaysOld);
  return {
    total: artistScore + albumScore + freshness,
    breakdown: { artist: artistScore, album: albumScore, freshness },
  };
}

// ── Main orchestrator ──
export async function collectMusicCandidates(config) {
  const startTime = Date.now();
  const stats = { mbRaw: 0, afterFilter: 0, artistsChecked: 0, afterArtistFilter: 0, albumEnriched: 0, chartItems: 0, totalCandidates: 0, sentToWorker: 0, popularitySource: "", lbCalls: 0, lbFailures: 0, lbLastError: "", lbTokenUsed: false, lfmFallback: false, lfmCalls: 0, lfmFailures: 0, lfmLastError: "" };
  lfmDiag.keyMissing = false; lfmDiag.calls = 0; lfmDiag.failures = 0; lfmDiag.warned = 0; lfmDiag.lastError = "";
  lbDiag.calls = 0; lbDiag.failures = 0; lbDiag.lastError = ""; lbDiag.tokenUsed = false;
  if (!process.env.LASTFM_API_KEY) {
    console.warn("[LFM] LASTFM_API_KEY not set — Last.fm enrichment disabled, falling back to MusicBrainz-only candidates");
  }

  // ── Phase 1: Fetch MusicBrainz releases (30 days) ──
  console.log("[MB] Fetching releases (last 30 days)...");
  const allReleases = await fetchMBReleases(config);
  stats.mbRaw = allReleases.length;
  console.log(`[MB] Got ${stats.mbRaw} raw releases`);

  // ── Phase 1.5: Filter valid albums ──
  const valid = allReleases.filter(r => isValidAlbum(r));
  stats.afterFilter = valid.length;
  console.log(`[MB] After type filter: ${stats.afterFilter}`);

  // ── Phase 1.6: Dedup by release group ──
  const deduped = dedupByReleaseGroup(valid);
  console.log(`[MB] After dedup: ${deduped.length}`);

  // ── Phase 2: Score and rank artists → top N ──
  const rankedArtists = scoreAndRankArtists(deduped);
  // Regional-bias guarantee: regional artists get a reserved slice of the
  // Last.fm check budget, so JP/KR/CN releases reach the candidate pool even
  // when the default relevance pass floods the top of the ranking.
  const regionCountries = config.regionalBiasCountries || [];
  const isRegionalArtist = (a) =>
    regionCountries.some((cc) => a.countries.has(cc)) || a._regional;
  const rankedMain = rankedArtists.filter((a) => !isRegionalArtist(a));
  const rankedRegion = rankedArtists.filter(isRegionalArtist);
  const mainSlots = Math.max(0, config.artistCheckLimit - config.regionalArtistReserve);
  const topArtists = [
    ...rankedMain.slice(0, mainSlots),
    ...rankedRegion.slice(0, config.regionalArtistReserve || 0),
  ];
  console.log(`[MB] Top artists to check: ${topArtists.length} (main ${Math.min(rankedMain.length, mainSlots)} + regional ${Math.min(rankedRegion.length, config.regionalArtistReserve || 0)})`);

  // ── Phase 3: Popularity data ──
  // Primary: ListenBrainz bulk popularity by artist MBID (free, MBID-native).
  // Legacy fallback: Last.fm artist.getinfo (now 403 error 33 Pro Required).
  // Last resort: no popularity data → MusicBrainz-only pool (Phase 4 else-branch).
  const artistResults = new Map();
  let popularitySource = "musicbrainz-only";

  const lbArtistMbids = topArtists.map(a => a.mbid).filter(Boolean);
  let lbStats = new Map();
  if (lbArtistMbids.length) {
    console.log(`[LB] Fetching artist popularity for ${lbArtistMbids.length} artists (token=${process.env.LISTENBRAINZ_TOKEN ? "yes" : "no"})...`);
    lbStats = await fetchListenBrainzArtistStats(lbArtistMbids);
  }
  for (const a of topArtists) {
    const st = a.mbid ? lbStats.get(a.mbid) : null;
    if (st) {
      artistResults.set(a.name.toLowerCase().trim(), { listeners: st.listeners, playcount: st.playcount, tags: [] });
    }
  }
  if (artistResults.size > 0) {
    popularitySource = "listenbrainz";
    console.log(`[LB] Artist data obtained: ${artistResults.size}/${topArtists.length}`);
  } else {
    console.log("[LFM] Fetching artist info (legacy fallback)...");
    for (let i = 0; i < topArtists.length; i += 5) {
      const batch = topArtists.slice(i, i + 5);
      const results = await Promise.allSettled(
        batch.map(a => fetchArtistInfo(a.name))
      );
      batch.forEach((a, idx) => {
        const r = results[idx];
        if (r.status === "fulfilled" && r.value) {
          artistResults.set(a.name.toLowerCase().trim(), r.value);
        }
      });
      if (i + 5 < topArtists.length) await sleep(500);
    }
    if (artistResults.size > 0) popularitySource = "lastfm";
    console.log(`[LFM] Artist data obtained: ${artistResults.size}`);
  }
  const lastfmAvailable = popularitySource === "lastfm";
  stats.popularitySource = popularitySource;

  stats.artistsChecked = artistResults.size;
  stats.lbCalls = lbDiag.calls;
  stats.lbFailures = lbDiag.failures;
  stats.lbLastError = lbDiag.lastError;
  stats.lbTokenUsed = lbDiag.tokenUsed;

  // ── Phase 4: Build MB candidates with artist data ──
  const mbCandidates = [];
  // No popularity data at all: before 2026-12-19 this silently produced 0 candidates.
  // Degrade to a MusicBrainz-only pool ranked by the MB artist score (release count /
  // multi-country / official release) so the music board never goes blank.
  const hasPopularity = artistResults.size > 0;
  const minListeners = popularitySource === "listenbrainz"
    ? (config.minListenBrainzListeners ?? 50)
    : config.minArtistListeners;
  stats.lfmFallback = !hasPopularity;
  stats.lfmCalls = lfmDiag.calls;
  stats.lfmFailures = lfmDiag.failures;
  stats.lfmLastError = lfmDiag.lastError;

  if (hasPopularity) {
    for (const release of deduped) {
      const key = release.artist.toLowerCase().trim();
      const ad = artistResults.get(key);
      if (!ad) continue;

      // Skip very obscure artists
      if (ad.listeners < minListeners) continue;

      // Find the best release per artist (prefer Album over EP, earliest date)
      const existingIdx = mbCandidates.findIndex(c => c.artist.toLowerCase().trim() === key);
      if (existingIdx >= 0) {
        const existing = mbCandidates[existingIdx];
        // Prefer Album over EP
        if (release.primaryType === "Album" && existing.type === "EP") {
          mbCandidates[existingIdx] = buildCandidate(release, ad);
        }
        continue;
      }

      mbCandidates.push(buildCandidate(release, ad));
    }
    stats.afterArtistFilter = mbCandidates.length;
    console.log(`[MB] After artist popularity filter (source=${popularitySource}, ≥${minListeners} listeners): ${stats.afterArtistFilter}`);
  } else {
    console.warn(
      `[LB] ListenBrainz unavailable (calls=${lbDiag.calls}, failures=${lbDiag.failures}${lbDiag.lastError ? `, last=${lbDiag.lastError}` : ""}); [LFM] Last.fm unavailable (calls=${lfmDiag.calls}, failures=${lfmDiag.failures}${lfmDiag.lastError ? `, last=${lfmDiag.lastError}` : ""}) — using MusicBrainz-only fallback pool`
    );
    const artistScoreMap = new Map(rankedArtists.map(a => [a.name.toLowerCase().trim(), a.score]));
    for (const release of deduped) {
      const key = release.artist.toLowerCase().trim();
      if (!key) continue;
      const mbScore = artistScoreMap.get(key) || 0;
      const ad = { listeners: 0, playcount: 0, tags: [], mbArtistScore: mbScore };
      const existingIdx = mbCandidates.findIndex(c => c.artist.toLowerCase().trim() === key);
      if (existingIdx >= 0) {
        if (release.primaryType === "Album" && mbCandidates[existingIdx].type === "EP") {
          mbCandidates[existingIdx] = buildCandidate(release, ad);
        }
        continue;
      }
      mbCandidates.push(buildCandidate(release, ad));
    }
    stats.afterArtistFilter = mbCandidates.length;
    console.log(`[MB] Fallback pool (no Last.fm popularity filter): ${stats.afterArtistFilter}`);
  }

  // Sort MB candidates by artist listeners descending (fallback: by MB artist score),
  // take top for album enrichment
  mbCandidates.sort((a, b) =>
    (b.artistListeners - a.artistListeners) || ((b.mbArtistScore || 0) - (a.mbArtistScore || 0))
  );
  const topForEnrich = mbCandidates.slice(0, config.albumEnrichLimit);

  // ── Phase 5: Enrich top albums (Last.fm album.getinfo or ListenBrainz release-group stats) ──
  let lbAlbumStats = new Map();
  if (!lastfmAvailable && popularitySource === "listenbrainz") {
    console.log("[LB] Enriching top albums (release-group popularity)...");
    lbAlbumStats = await fetchListenBrainzReleaseGroupStats(topForEnrich.map(c => c.releaseGroupMbid));
  } else if (lastfmAvailable) {
    console.log("[LFM] Enriching top albums...");
  }
  for (let i = 0; i < topForEnrich.length; i++) {
    const c = topForEnrich[i];
    if (lastfmAvailable) {
      const info = await fetchAlbumInfo(c.artist, c.title);
      if (info) {
        c.albumListeners = info.listeners;
        c.albumPlaycount = info.playcount;
        c.lfmTags = info.tags;
        c.genres = info.tags.map(t => intelGenreZH([t])).filter(Boolean).slice(0, 5);
        c.genresEn = info.tags.slice(0, 5);
      }
    } else if (lbAlbumStats.size) {
      const st = c.releaseGroupMbid ? lbAlbumStats.get(c.releaseGroupMbid) : null;
      if (st) {
        c.albumListeners = st.listeners;
        c.albumPlaycount = st.playcount;
      }
    }
    // Cover art fallback chain: MusicBrainz/CoverArtArchive → iTunes Search.
    // (2026-08-23: 12/15 live picks had no cover — CAA misses most releases.)
    if (!c.cover) {
      c.cover = await fetchItunesCover(c.artist, c.title);
    }
    await sleep(300); // throttle
  }
  stats.albumEnriched = topForEnrich.length;
  console.log(`[ALBUM] Enriched: ${stats.albumEnriched}`);

  // ── Phase 6: Last.fm genre charts (only when the legacy Last.fm path is active) ──
  let chartItems = [];
  if (!lastfmAvailable) {
    if (lfmDiag.failures > 0) console.warn("[LFM] Skipping genre charts — Last.fm is failing in this run");
    else console.log(`[LFM] Genre charts skipped (popularity source: ${popularitySource})`);
  } else {
    console.log("[LFM] Fetching genre charts...");
    chartItems = await fetchCharts(config);
  }
  stats.chartItems = chartItems.length;
  console.log(`[LFM] Chart items: ${stats.chartItems}`);

  // Build chart candidates (no artist popularity filter needed — charts are inherently popular)
  const chartCandidates = [];
  for (const c of chartItems) {
    const dup = mbCandidates.some(mc =>
      mc.title.toLowerCase() === c.title.toLowerCase() &&
      mc.artist.toLowerCase() === c.artist.toLowerCase()
    );
    if (!dup) {
      chartCandidates.push({
        id: `chart-${chartCandidates.length}`,
        mbid: c.mbid,
        title: c.title,
        artist: c.artist,
        releaseDate: c.releaseDate,
        type: "Album",
        country: "",
        genres: [],
        genresEn: [],
        lfmTags: [],
        cover: c.cover || "",
        source: "chart",
        artistListeners: 0,
        artistPlaycount: 0,
        albumListeners: c.listeners,
        albumPlaycount: c.playcount,
        score: 0,
        scoreBreakdown: { artist: 0, album: 0, freshness: 0 },
      });
    }
  }

  // ── Phase 7: Score all candidates ──
  const allCandidates = [...mbCandidates, ...chartCandidates];
  stats.totalCandidates = allCandidates.length;

  for (const c of allCandidates) {
    const rd = daysOld(c.releaseDate);
    const scored = scoreCandidate(c.artistListeners, c.albumListeners, rd);
    if (!c.artistListeners && !c.albumListeners && typeof c.mbArtistScore === "number") {
      // MB-only fallback: no Last.fm listener data — use the MB artist score
      // (0..100) scaled into the same 0..40 artist weight; album term stays 0.
      scored.breakdown.artist = Math.min(40, (c.mbArtistScore / 100) * 40);
      scored.total = scored.breakdown.artist + scored.breakdown.freshness;
    }
    c.score = scored.total;
    c.scoreBreakdown = scored.breakdown;
    c.daysOld = rd;
  }

  // Sort by score descending
  allCandidates.sort((a, b) => b.score - a.score);
  const topCandidates = allCandidates.slice(0, config.candidateLimitForAI);
  stats.sentToWorker = topCandidates.length;
  stats.lbCalls = lbDiag.calls;
  stats.lbFailures = lbDiag.failures;
  stats.lbLastError = lbDiag.lastError;
  stats.lbTokenUsed = lbDiag.tokenUsed;
  if (!stats.sentToWorker) {
    console.warn("[MUSIC] No candidates available — check the [LB]/[LFM]/[MB] logs above");
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[DONE] ${stats.totalCandidates} total candidates, ${stats.sentToWorker} sent to AI. ${elapsed}s`);

  return { candidates: allCandidates, topCandidates: topCandidates, stats };
}

// ── Build candidate object from MB release + artist data ──
function buildCandidate(release, artistData) {
  const tags = (artistData.tags && artistData.tags.length) ? artistData.tags : (release.tags || []);
  return {
    id: `mb-${release.mbid}`,
    mbid: release.mbid,
    title: release.title,
    artist: release.artist,
    releaseDate: release.releaseDate,
    year: release.releaseDate ? release.releaseDate.slice(0, 4) : "",
    type: release.primaryType === "EP" ? "EP" : "Album",
    country: release.country || "",
    genres: tags.map(t => intelGenreZH([t])).filter(Boolean).slice(0, 5),
    genresEn: tags.slice(0, 5),
    lfmTags: tags,
    cover: release.cover || "",
    source: "musicbrainz",
    artistListeners: artistData.listeners || 0,
    artistPlaycount: artistData.playcount || 0,
    albumListeners: 0,
    albumPlaycount: 0,
    ...(typeof artistData.mbArtistScore === "number" ? { mbArtistScore: artistData.mbArtistScore } : {}),
    ...(release.artistMbid ? { artistMbid: release.artistMbid } : {}),
    ...(release.releaseGroupMbid ? { releaseGroupMbid: release.releaseGroupMbid } : {}),
    score: 0,
    scoreBreakdown: { artist: 0, album: 0, freshness: 0 },
  };
}

// ── Strip debug fields for Worker payload ──
export function stripDebugFields(c) {
  const { filterReason, daysOld, mbArtistScore, artistMbid, releaseGroupMbid, ...rest } = c;
  return rest;
}
