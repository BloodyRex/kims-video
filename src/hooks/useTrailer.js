import { useEffect, useState } from "react";

/**
 * Shared trailer-info lookup (TMDB official videos via intel Worker).
 * Module-level cache + in-flight dedupe so a card/detail that renders both
 * `TrailerButtons` and `TrailerPreviewButton` only performs one request.
 */
const cache = new Map();

export function getTrailerInfo(tmdbId, mediaType = "movie") {
  if (tmdbId == null || tmdbId === "") return Promise.resolve({ key: null, videos: [] });
  const type = mediaType === "tv" ? "tv" : "movie";
  const key = `${type}:${tmdbId}`;
  if (cache.has(key)) return cache.get(key);
  const p = fetch(`https://api.bloodyrex.xyz/intelligence/trailer?tmdbId=${encodeURIComponent(tmdbId)}&type=${type}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (d && typeof d === "object" ? d : { key: null, videos: [] }))
    .catch(() => ({ key: null, videos: [] }));
  cache.set(key, p);
  return p;
}

export function useTrailerInfo(tmdbId, mediaType = "movie") {
  const [trailer, setTrailer] = useState(() => null);
  const [loading, setLoading] = useState(Boolean(tmdbId));

  useEffect(() => {
    let cancelled = false;
    if (tmdbId == null || tmdbId === "") {
      setTrailer(null);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    getTrailerInfo(tmdbId, mediaType).then((d) => {
      if (cancelled) return;
      setTrailer(d || null);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [tmdbId, mediaType]);

  return { trailer, loading };
}
