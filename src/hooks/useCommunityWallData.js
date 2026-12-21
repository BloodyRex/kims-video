import { useEffect, useState } from "react";
import { fetchMovieByTmdbId } from "../services/api";
import { fetchDiscoverResults, likeDiscoverResult } from "../services/discoverApi";

/**
 * Data for the new 社区墙 tab inside WallPage (Rex 2026-12-22).
 * Carries over ONLY the community-owned parts of the retired Discover page:
 *   · daily editor's picks (discover-daily.json / overview.editorsPicks)
 *   · user-submitted AI recommendation results (community results API)
 *   · poster enrichment for those recommendations + like action
 * The editor-only curated pairs stay retired with the old page.
 */
export function useCommunityWallData() {
  const [dailyPicks, setDailyPicks] = useState([]);
  const [userResults, setUserResults] = useState([]);
  const [loadingResults, setLoadingResults] = useState(true);
  const [userPosterMap, setUserPosterMap] = useState({});

  // Day's editor picks (fixed 6) — same data as Intelligence 总览 / discover-daily.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let d = await fetch("/api/discover-daily.json").then((r) => (r.ok ? r.json() : null));
        if (!d) d = await fetch("/api/overview.json").then((r) => (r.ok ? r.json() : null));
        if (!cancelled) setDailyPicks(d?.picks || d?.editorsPicks || []);
      } catch {
        if (!cancelled) setDailyPicks([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Community results
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingResults(true);
      try {
        const data = await fetchDiscoverResults({ sort: "popular", limit: 30 });
        if (!cancelled) setUserResults(data.results || []);
      } catch {
        if (!cancelled) setUserResults([]);
      }
      if (!cancelled) setLoadingResults(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const userRecTmdbIds = [];
  userResults.forEach((r) => r.recommendations?.forEach((rec) => {
    if (rec.tmdbId) userRecTmdbIds.push(rec.tmdbId);
  }));

  // Lazy poster lookup for recommendation cards (24h localStorage cache).
  useEffect(() => {
    const unique = [...new Set(userRecTmdbIds)];
    if (!unique.length) return;
    let cancelled = false;
    (async () => {
      let cache = {};
      try {
        const c = localStorage.getItem("kims_discover_user_posters");
        const ts = localStorage.getItem("kims_discover_user_posters_ts");
        if (c && ts && (Date.now() - parseInt(ts)) < 86400000) cache = JSON.parse(c) || {};
      } catch {}
      const fresh = {};
      const result = {};
      unique.forEach((id) => { if (cache[String(id)]) result[id] = cache[String(id)]; });
      const miss = unique.filter((id) => !cache[String(id)]);
      if (!cancelled) setUserPosterMap((prev) => ({ ...prev, ...result }));
      for (let i = 0; i < miss.length; i += 5) {
        const batch = miss.slice(i, i + 5);
        await Promise.allSettled(batch.map(async (id) => {
          const data = await fetchMovieByTmdbId(id, "zh");
          if (data?.poster && !cancelled) {
            result[id] = data.poster;
            fresh[id] = data.poster;
          }
        }));
        if (!cancelled) setUserPosterMap((prev) => ({ ...prev, ...result }));
      }
      if (!cancelled && Object.keys(fresh).length) {
        try {
          localStorage.setItem("kims_discover_user_posters", JSON.stringify({ ...cache, ...fresh }));
          localStorage.setItem("kims_discover_user_posters_ts", String(Date.now()));
        } catch {}
      }
    })();
    return () => { cancelled = true; };
  }, [JSON.stringify([...new Set(userRecTmdbIds)].sort())]);

  const handleLike = async (resultId) => {
    try {
      const r = await likeDiscoverResult(resultId);
      setUserResults((prev) => prev.map((x) => (x.id === resultId ? { ...x, likes: r.likes } : x)));
    } catch (e) {
      console.error("Like failed:", e);
    }
  };

  return { dailyPicks, userResults, loadingResults, userPosterMap, handleLike };
}

export default useCommunityWallData;
