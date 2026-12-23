/**
 * Music Wall link resolver (Rex 2026-12-23).
 *
 * At pipeline time (cached on each work under `links`, never called at click
 * time) this resolves:
 *  · Apple Music — direct album URL + a 30-second preview URL from the public
 *    iTunes Search / Lookup API (no key, no login). Matching requires both the
 *    normalized artist and title (with edition suffixes stripped) to agree.
 *    Storefronts: source album URL first, else TW/HK/JP/US depending on script
 *    (Apple's CN storefront search API returns no tracks/audio previews, so CN
 *    album URLs fall back to a TW/HK/JP/US preview lookup while keeping the CN
 *    album URL for navigation).
 *  · NetEase Cloud Music — a direct album/song entity URL via the public web
 *    search endpoint (outbound/deep link only; no audio is fetched or played
 *    from NetEase server-side). Search links are useless on mobile because
 *    NetEase redirects them to its download page, so a resolved entity is
 *    required; if none matches the platform is marked unavailable.
 *
 * Results are cached for 14 days; network errors leave that platform unchecked
 * so the next run retries. No Last.fm / MusicBrainz popularity data involved.
 */
import { baseDedupTitle } from "./music-wall-lib.mjs";
import { normKeyPart } from "../src/utils/musicWall.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const RESOLVER_REFRESH_DAYS = 14;
/** Apple Music storefronts resolved per work (album IDs are global). */
export const APPLE_STOREFRONTS = ["cn", "tw", "hk", "jp", "us"];
const APPLE_STOREFRONTS_VERSION = 1;

/* ── Pure matching helpers (unit-tested) ───────────────────────────── */

/** Extract { storefront, albumId } from a music.apple.com album URL. */
export function parseAppleMusicUrl(url) {
  const s = String(url || "");
  const m = s.match(/music\.apple\.com\/([a-z]{2})\/album\/(?:[^/?#]+\/)?(\d+)/i);
  if (!m) return null;
  return { storefront: m[1].toLowerCase(), albumId: m[2] };
}

function normArtist(s) {
  return normKeyPart(s || "");
}

function artistMatches(workArtist, candidateArtist) {
  const a = normArtist(workArtist);
  const b = normArtist(candidateArtist);
  if (!a || !b) return 0;
  if (a === b) return 2;
  if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) return 1;
  return 0;
}

function titleMatchScore(workTitle, candidateTitle) {
  const wt = baseDedupTitle(workTitle || "");
  const ct = baseDedupTitle(candidateTitle || "");
  if (!wt || !ct) return 0;
  if (wt === ct) return 3;
  if (wt.length >= 2 && ct.length >= 2 && (wt.includes(ct) || ct.includes(wt))) return 1;
  return 0;
}

export function scoreAppleCandidate(work, name, artist) {
  const a = artistMatches(work.artist, artist);
  if (!a) return 0;
  const t = titleMatchScore(work.title, name);
  if (!t) return 0;
  return 10 + a + t;
}

function scoreNeteaseItem(work, names, artists) {
  const a = (artists || []).reduce((best, n) => Math.max(best, artistMatches(work.artist, n)), 0);
  if (!a) return 0;
  const t = (names || []).reduce((best, n) => Math.max(best, titleMatchScore(work.title, n)), 0);
  if (!t) return 0;
  return 10 + a + t;
}

export function pickAppleAlbum(work, results = []) {
  let best = null;
  let bestScore = 0;
  for (const r of results || []) {
    if (!r || (r.wrapperType && r.wrapperType !== "collection")) continue;
    const sc = scoreAppleCandidate(work, r.collectionName, r.artistName);
    if (sc > bestScore) { best = r; bestScore = sc; }
  }
  return best;
}

export function pickAppleTrackFromSearch(work, results = []) {
  let best = null;
  let bestScore = 0;
  for (const r of results || []) {
    if (!r || r.wrapperType !== "track") continue;
    const sc = Math.max(
      scoreAppleCandidate(work, r.trackName, r.artistName),
      scoreAppleCandidate(work, r.collectionName, r.artistName) - 1
    ) + (r.previewUrl ? 1 : 0);
    if (sc > bestScore) { best = r; bestScore = sc; }
  }
  return best && bestScore >= 12 ? best : null;
}

export function pickApplePreviewTrack(work, lookupResults = []) {
  const tracks = (lookupResults || []).filter((r) => r && r.wrapperType === "track" && r.previewUrl);
  if (!tracks.length) return null;
  const target = baseDedupTitle(work.title || "");
  return tracks.find((t) => baseDedupTitle(t.trackName || "") === target) || tracks[0];
}

export function pickNeteaseMatch(work, json, kind = "song") {
  const result = json?.result;
  const items = kind === "album" ? result?.albums : result?.songs;
  if (!Array.isArray(items)) return null;
  let best = null;
  let bestScore = 0;
  for (const it of items) {
    if (!it || it.id == null) continue;
    const names = kind === "album" ? [it.name] : [it.name, it.album?.name];
    const artists = kind === "album"
      ? [it.artist?.name, ...(it.artists || []).map((a) => a?.name)]
      : (it.artists || []).map((a) => a?.name);
    const sc = scoreNeteaseItem(work, names, artists);
    if (sc > bestScore) { best = it; bestScore = sc; }
  }
  if (!best) return null;
  const id = String(best.id);
  if (kind === "album") {
    return {
      kind: "album",
      id,
      albumId: id,
      name: best.name || "",
      artist: best.artist?.name || (best.artists || []).map((a) => a?.name).filter(Boolean).join(" / "),
      url: `https://music.163.com/album?id=${id}`,
    };
  }
  return {
    kind: "song",
    id,
    songId: id,
    albumId: best.album?.id != null ? String(best.album.id) : undefined,
    name: best.name || "",
    artist: (best.artists || []).map((a) => a?.name).filter(Boolean).join(" / "),
    url: `https://music.163.com/song?id=${id}`,
  };
}

/** Storefront search order: CJK titles lean TW/HK, Japanese leans JP, others US. */
export function appleStorefrontOrder(work) {
  const text = `${work.title || ""} ${work.artist || ""}`;
  const hasKana = /[\u3040-\u30ff]/.test(text);
  const hasCjk = /[\u3400-\u9fff]/.test(text);
  const srcs = new Set((work.sources || []).map((s) => s?.source));
  if (srcs.has("blow") || (hasCjk && !hasKana)) return ["tw", "hk", "us", "jp"];
  if (hasKana) return ["jp", "tw", "us", "hk"];
  return ["us", "tw", "hk", "jp"];
}

export function cleanAppleUrl(url) {
  try {
    const u = new URL(String(url || ""));
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url || "");
  }
}

function appleLink({ storefront, albumId, albumUrl, track, artworkUrl, previewStorefront }) {
  return {
    storefront,
    albumId: String(albumId),
    albumUrl: cleanAppleUrl(albumUrl),
    trackId: track?.trackId != null ? String(track.trackId) : "",
    trackName: track?.trackName || "",
    previewUrl: track?.previewUrl || "",
    previewStorefront: previewStorefront || storefront,
    artworkUrl: artworkUrl || "",
  };
}

/* ── Network helpers ────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let nextItunesAt = 0;
let nextNeteaseAt = 0;
async function gate(kind, intervalMs) {
  const now = Date.now();
  const isApple = kind === "apple";
  const nextAt = isApple ? nextItunesAt : nextNeteaseAt;
  const slot = Math.max(now, nextAt);
  if (isApple) nextItunesAt = slot + intervalMs;
  else nextNeteaseAt = slot + intervalMs;
  if (slot > now) await sleep(slot - now);
}

async function fetchJson(url, { headers = {}, timeout = 15000, kind = "apple", interval = 650 } = {}) {
  await gate(kind, interval);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": UA, ...headers } });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function itunesJson(path) {
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await fetchJson(`https://itunes.apple.com${path}`, { kind: "apple", interval: 900 });
    } catch (e) {
      lastErr = e;
      // Apple rate-limits bursts even on the public Search API: cool down and retry.
      if (e.status !== 403 && e.status !== 429) break;
      await sleep(5000 * (attempt + 1));
    }
  }
  throw lastErr;
}

function neteaseSearchJson(q, type) {
  const params = new URLSearchParams({ s: q, type: String(type), limit: "5", offset: "0" });
  return fetchJson(`https://music.163.com/api/search/get?${params.toString()}`, {
    kind: "netease",
    interval: 140,
    headers: { Referer: "https://music.163.com/" },
  });
}

async function lookupAppleTracks(storefront, albumId) {
  const j = await itunesJson(`/lookup?id=${encodeURIComponent(albumId)}&country=${encodeURIComponent(storefront)}&entity=song&limit=200`);
  return j?.results || [];
}

/**
 * Batch-check which album IDs exist in one storefront and return their
 * localized album URLs (`Map<albumId, url>`). iTunes lookup accepts up to
 * ~200 comma-separated IDs; missing albums are simply omitted from results.
 */
async function lookupAppleCollectionUrls(albumIds, storefront) {
  const out = new Map();
  const ids = Array.isArray(albumIds) ? albumIds : [];
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    if (!chunk.length) continue;
    const params = new URLSearchParams({ id: chunk.join(","), country: storefront });
    const j = await itunesJson(`/lookup?${params.toString()}`);
    for (const r of j?.results || []) {
      if (r?.wrapperType === "collection" && r.collectionId != null && r.collectionViewUrl) {
        out.set(String(r.collectionId), r.collectionViewUrl);
      }
    }
  }
  return out;
}

/**
 * Populate `links.apple.storefronts = { cn:{albumUrl}|null, tw, hk, jp, us }`
 * for every Apple-linked work (2026-12-24). Apple redirects a non-local
 * storefront album URL to the local homepage (`/cn/new`) in mainland China,
 * while the same albumId under the user's own storefront opens correctly when
 * the album exists there. The target app picks by detected storefront and
 * falls back to its local search page when the album is unavailable.
 */
async function enrichAppleStorefronts(works, ctx, today, log) {
  const targets = (works || []).filter((w) => w?.links?.apple?.albumId
    && w.links.apple.storefrontsVersion !== APPLE_STOREFRONTS_VERSION);
  if (!targets.length || ctx?.appleAbort) return 0;
  const ids = [...new Set(targets.map((w) => String(w.links.apple.albumId)).filter(Boolean))];
  const bySf = {};
  for (const sf of APPLE_STOREFRONTS) {
    try {
      bySf[sf] = await lookupAppleCollectionUrls(ids, sf);
    } catch (e) {
      noteAppleError(ctx, e);
      if (e.status === 403 || e.status === 429) ctx.appleAbort = true;
      return 0;
    }
  }
  let enriched = 0;
  for (const w of targets) {
    const apple = w.links.apple;
    const id = String(apple.albumId);
    const storefronts = {};
    for (const sf of APPLE_STOREFRONTS) {
      const url = bySf[sf]?.get(id) || (apple.storefront === sf ? apple.albumUrl : "");
      storefronts[sf] = url ? { albumUrl: cleanAppleUrl(url) } : null;
    }
    w.links = {
      ...w.links,
      apple: { ...apple, storefronts, storefrontsVersion: APPLE_STOREFRONTS_VERSION, storefrontsCheckedAt: today || "" },
    };
    enriched++;
  }
  log?.(`links storefronts: enriched=${enriched}/${targets.length} (${ids.length} albums × ${APPLE_STOREFRONTS.length} storefronts)`);
  return enriched;
}

async function searchApple(term, storefront, entity) {
  const params = new URLSearchParams({ term, country: storefront, entity, limit: entity === "song" ? "8" : "6" });
  const j = await itunesJson(`/search?${params.toString()}`);
  return j?.results || [];
}

function noteAppleError(ctx, e) {
  if (ctx.appleErrorLogged) return;
  ctx.appleErrorLogged = true;
  console.warn(`[links] apple lookup failed: ${e.status ? `HTTP ${e.status} ` : ""}${e.message || e}`);
}

/* ── Per-platform resolution ────────────────────────────────────────── */

async function resolveApple(work, ctx) {
  const srcApple = (work.sources || []).map((s) => parseAppleMusicUrl(s.url)).find(Boolean);
  let link = null;
  let hadError = false;
  let checked = false;

  if (srcApple) {
    const sourceUrl = (work.sources || []).map((s) => s.url).find((u) => {
      const p = parseAppleMusicUrl(u);
      return p && p.storefront === srcApple.storefront && p.albumId === srcApple.albumId;
    });
    // Direct album link is always valid; preview needs a storefront whose lookup returns tracks.
    let track = null;
    let artwork = work.cover || "";
    if (srcApple.storefront !== "cn") {
      try {
        const results = await lookupAppleTracks(srcApple.storefront, srcApple.albumId);
        track = pickApplePreviewTrack(work, results);
        const collection = results.find((r) => r.wrapperType === "collection");
        if (collection?.artworkUrl100) artwork = artwork || collection.artworkUrl100;
      } catch (e) {
        hadError = true;
        noteAppleError(ctx, e);
        if (e.status === 403 || e.status === 429) ctx.appleAbort = true;
      }
    }
    if (!track && !ctx.appleAbort) {
      // CN lookup returns no tracks; find an equivalent preview in nearby storefronts.
      const p = await searchApplePreviewOnly(work, ctx, srcApple.storefront === "cn" ? ["tw", "hk", "jp", "us"] : appleStorefrontOrder(work));
      if (p) {
        track = p.track;
        if (p.error) hadError = true;
      }
    }
    if (srcApple.storefront === "cn") checked = !ctx.appleAbort && !hadError;
    else checked = !hadError;
    link = appleLink({
      storefront: srcApple.storefront,
      albumId: srcApple.albumId,
      albumUrl: sourceUrl,
      track,
      artworkUrl: artwork,
      previewStorefront: srcApple.storefront === "cn" && track ? track._storefront : undefined,
    });
    return { apple: link, checked: checked && !hadError };
  }

  // Non-Apple source: search album first, then track.
  for (const storefront of appleStorefrontOrder(work)) {
    if (ctx.appleAbort) return { apple: null, checked: false };
    const term = `${work.artist || ""} ${work.title || ""}`.trim();
    try {
      const albums = await searchApple(term, storefront, "album");
      const album = pickAppleAlbum(work, albums);
      if (album) {
        let track = null;
        try {
          const details = await lookupAppleTracks(storefront, album.collectionId);
          track = pickApplePreviewTrack(work, details);
        } catch (e) {
          hadError = true;
          noteAppleError(ctx, e);
          if (e.status === 403 || e.status === 429) { ctx.appleAbort = true; return { apple: null, checked: false }; }
        }
        return {
          apple: appleLink({
            storefront,
            albumId: album.collectionId,
            albumUrl: album.collectionViewUrl,
            track,
            artworkUrl: album.artworkUrl100 || "",
          }),
          checked: !hadError,
        };
      }
      const tracks = await searchApple(term, storefront, "song");
      const bestTrack = pickAppleTrackFromSearch(work, tracks);
      if (bestTrack) {
        return {
          apple: appleLink({
            storefront,
            albumId: bestTrack.collectionId || "",
            albumUrl: bestTrack.collectionViewUrl || "",
            track: bestTrack,
            artworkUrl: bestTrack.artworkUrl100 || "",
          }),
          checked: true,
        };
      }
    } catch (e) {
      hadError = true;
      noteAppleError(ctx, e);
      if (e.status === 403 || e.status === 429) ctx.appleAbort = true;
      break;
    }
  }
  return { apple: null, checked: !hadError && !ctx.appleAbort };
}

async function searchApplePreviewOnly(work, ctx, order) {
  const out = { track: null, error: false };
  const term = `${work.artist || ""} ${work.title || ""}`.trim();
  for (const storefront of order) {
    if (ctx.appleAbort) return out;
    try {
      const albums = await searchApple(term, storefront, "album");
      const album = pickAppleAlbum(work, albums);
      if (album) {
        const details = await lookupAppleTracks(storefront, album.collectionId);
        const track = pickApplePreviewTrack(work, details);
        if (track) return { track: { ...track, _storefront: storefront }, error: false };
      }
      const tracks = await searchApple(term, storefront, "song");
      const track = pickAppleTrackFromSearch(work, tracks);
      if (track?.previewUrl) return { track: { ...track, _storefront: storefront }, error: false };
    } catch (e) {
      out.error = true;
      noteAppleError(ctx, e);
      if (e.status === 403 || e.status === 429) ctx.appleAbort = true;
      break;
    }
  }
  return out;
}

async function resolveNetease(work, ctx) {
  if (ctx.neteaseAbort) return { netease: null, checked: false };
  const q = `${work.artist || ""} ${work.title || ""}`.trim();
  if (!q) return { netease: null, checked: false };
  const albumFirst = work.workType !== "single";
  const order = albumFirst ? [10, 1] : [1, 10];
  let hadError = false;
  for (const type of order) {
    try {
      const j = await neteaseSearchJson(q, type);
      const match = pickNeteaseMatch(work, j, type === 10 ? "album" : "song");
      if (match) return { netease: match, checked: true };
    } catch (e) {
      hadError = true;
      if (e.status === 403 || e.status === 429) { ctx.neteaseAbort = true; break; }
    }
  }
  return { netease: null, checked: !hadError && !ctx.neteaseAbort };
}

function ageDays(dateStr, today) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(dateStr || ""))) return Infinity;
  const then = Date.parse(`${String(dateStr).slice(0, 10)}T00:00:00Z`);
  const now = Date.parse(`${String(today).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(then) || !Number.isFinite(now)) return Infinity;
  return Math.floor((now - then) / 86400000);
}

export function needsResolution(work, today, refreshDays = RESOLVER_REFRESH_DAYS) {
  if (!work) return false;
  const links = work.links || {};
  const appleStale = !links.appleCheckedAt || ageDays(links.appleCheckedAt, today) >= refreshDays;
  const neteaseStale = !links.neteaseCheckedAt || ageDays(links.neteaseCheckedAt, today) >= refreshDays;
  return appleStale || neteaseStale;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Aggregate link/preview coverage for stats. */
export function summarizeLinks(works = []) {
  let checked = 0, apple = 0, preview = 0, netease = 0, missingBoth = 0;
  for (const w of works) {
    const l = w?.links || {};
    if (l.appleCheckedAt && l.neteaseCheckedAt) checked++;
    if (l.apple) apple++;
    if (l.apple?.previewUrl) preview++;
    if (l.netease) netease++;
    if (l.appleCheckedAt && l.neteaseCheckedAt && !l.apple && !l.netease) missingBoth++;
  }
  return { total: works.length, checked, apple, preview, netease, missingBoth };
}

/**
 * Resolve platform links + previews for works in place.
 * @returns {{ resolved: number, apple: number, preview: number, netease: number, failed: number }}
 */
export async function resolveWorkLinks(works, { today, limit = 80, refreshDays = RESOLVER_REFRESH_DAYS, concurrency = 3, log = () => {} } = {}) {
  const list = Array.isArray(works) ? works : [];
  const maxWorks = Number(process.env.MW_RESOLVE_LIMIT || limit) || 80;
  const candidates = list.filter((w) => needsResolution(w, today, refreshDays));
  // Newest first; fully unresolved works before stale refreshes.
  candidates.sort((a, b) => {
    const al = a.links ? 1 : 0;
    const bl = b.links ? 1 : 0;
    return al - bl || String(b.addedAt || b.firstSeen || "").localeCompare(String(a.addedAt || a.firstSeen || ""));
  });
  const batch = candidates.slice(0, maxWorks);
  const ctx = { appleAbort: false, neteaseAbort: false };
  let resolved = 0, appleCount = 0, previewCount = 0, neteaseCount = 0, failed = 0;

  await mapLimit(batch, concurrency, async (work) => {
    const links = { ...(work.links || {}) };
    let touched = false;
    const needApple = !links.appleCheckedAt || ageDays(links.appleCheckedAt, today) >= refreshDays;
    const needNetease = !links.neteaseCheckedAt || ageDays(links.neteaseCheckedAt, today) >= refreshDays;
    if (needApple && !ctx.appleAbort) {
      const r = await resolveApple(work, ctx);
      if (r.checked || r.apple) {
        // Keep a usable direct album link even if only the preview lookup failed;
        // leaving appleCheckedAt unset makes the next run retry for the preview.
        links.apple = r.apple || null;
        if (r.checked) links.appleCheckedAt = today;
        touched = true;
        if (r.apple) appleCount++;
        if (r.apple?.previewUrl) previewCount++;
        if (r.apple?.artworkUrl && !work.cover) {
          work.cover = String(r.apple.artworkUrl).replace(/\/100x100bb\.(jpg|png)$/i, "/600x600bb.$1");
        }
        if (!r.checked) failed++;
      } else {
        failed++;
      }
    }
    if (needNetease && !ctx.neteaseAbort) {
      const r = await resolveNetease(work, ctx);
      if (r.checked || r.netease) {
        links.netease = r.netease || null;
        if (r.checked) links.neteaseCheckedAt = today;
        touched = true;
        if (r.netease) neteaseCount++;
        if (!r.checked) failed++;
      } else {
        failed++;
      }
    }
    if (touched) {
      work.links = links;
      resolved++;
    }
  });

  let storefronts = 0;
  try {
    storefronts = await enrichAppleStorefronts(list, ctx, today, log);
  } catch (e) {
    log?.(`links storefronts failed: ${e.message}`);
  }
  log(`links resolved=${resolved}/${batch.length} apple=${appleCount} preview=${previewCount} netease=${neteaseCount} failed=${failed} storefronts=${storefronts}`);
  return { resolved, apple: appleCount, preview: previewCount, netease: neteaseCount, failed, examined: candidates.length, storefronts };
}
