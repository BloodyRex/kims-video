/**
 * Pipeline-side old-work guard (Rex 2026-12-22).
 *
 * The intel Worker already gates candidates, but the pipeline re-checks every
 * published JSON as defence in depth (covers stale snapshots, weekly-lock
 * carries, festival mergers and legacy endpoints). It also stamps the UI flags:
 *   · movies: `reRelease: true` (+ `originalReleaseDate`) for old re-releases
 *   · tv:     `oldSeries: true` for old series kept via a recent update
 */

import {
  isMovieAllowed,
  isTvRecommendable,
  isOldMovie,
  isOldSeries,
  tagOldSeries,
  todayCN,
} from "../config/old-work-policy.js";

/**
 * Mutates `data` arrays in place.
 * @returns {{removed:number, tagged:number}}
 */
export function applyOldWorkPolicy(data, fileName, refDate) {
  if (!data || typeof data !== "object") return { removed: 0, tagged: 0 };
  const today = refDate || data.updated || todayCN();
  let removed = 0;
  let tagged = 0;
  const filterArr = (key, predicate) => {
    if (!Array.isArray(data[key])) return;
    const before = data[key].length;
    data[key] = data[key].filter(predicate);
    removed += before - data[key].length;
  };
  const stampTv = (key) => {
    if (!Array.isArray(data[key])) return;
    for (const s of data[key]) {
      if (isOldSeries(s, today)) {
        if (!s.oldSeries) { s.oldSeries = true; tagged++; }
      } else if (s.oldSeries) {
        delete s.oldSeries; tagged++;
      }
    }
  };
  const stampFestivalReReleases = (key) => {
    if (!Array.isArray(data[key])) return;
    for (const m of data[key]) {
      // Old films in the current festival slate are recent screenings; mark
      // them reRelease so they pass isMovieAllowed and show the 重映 label.
      if (isOldMovie(m, today) && m.reRelease !== true && m.source === "festival") {
        m.reRelease = true;
        if (!m.originalReleaseDate && m.releaseDate) m.originalReleaseDate = m.releaseDate;
        tagged++;
      }
    }
  };

  if (fileName === "movies.json") {
    for (const key of ["releasedThisWeek", "nowPlaying", "upcoming"]) filterArr(key, m => isMovieAllowed(m, today));
    stampFestivalReReleases("festival");
    filterArr("festival", m => isMovieAllowed(m, today));
  } else if (fileName === "tv.json") {
    for (const key of ["premieresThisWeek", "upcoming", "ongoing"]) {
      filterArr(key, s => isTvRecommendable(s, today));
      stampTv(key);
    }
  } else if (fileName === "weekly.json") {
    filterArr("movies", m => isMovieAllowed(m, today));
    filterArr("tv", s => isTvRecommendable(s, today));
    stampTv("tv");
  } else if (fileName === "overview.json") {
    filterArr("editorsPicks", m => isMovieAllowed(m, today));
    filterArr("weeklyHotTv", s => isTvRecommendable(s, today));
    stampTv("weeklyHotTv");
    filterArr("comingSoon", m => isMovieAllowed(m, today));
    filterArr("comingSoonTv", s => isTvRecommendable(s, today));
  } else if (fileName === "coming.json") {
    for (const key of ["next7Days", "next30Days"]) {
      filterArr(key, it => (it?.mediaType === "tv" ? isTvRecommendable(it, today) : isMovieAllowed(it, today)));
    }
  } else if (fileName === "hidden-gems.json") {
    if (Array.isArray(data.gems)) {
      const before = data.gems.length;
      data.gems = data.gems.filter(g => (g?.mediaType === "tv" ? isTvRecommendable(g, today) : isMovieAllowed(g, today)));
      removed += before - data.gems.length;
      for (const g of data.gems) {
        if (g.mediaType === "tv") tagOldSeries(g, today);
      }
    }
  }
  return { removed, tagged };
}
