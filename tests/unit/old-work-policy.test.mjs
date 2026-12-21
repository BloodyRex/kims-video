import test from "node:test";
import assert from "node:assert/strict";
import {
  OLD_WORK_POLICY,
  isOldMovie,
  isMovieAllowed,
  isOldSeries,
  isTvRecentlyUpdated,
  isTvActive,
  isTvRecommendable,
  shiftYmd,
} from "../../config/old-work-policy.js";
import { applyOldWorkPolicy } from "../../scripts/old-work-filter.js";

const TODAY = "2026-12-22";

test("date helper and policy thresholds", () => {
  assert.equal(shiftYmd(TODAY, -OLD_WORK_POLICY.movieOldDays), "2025-12-22");
  assert.equal(shiftYmd(TODAY, -OLD_WORK_POLICY.tvRecentUpdateDays), "2026-09-23");
});

test("old movie detection and re-release allowance", () => {
  assert.equal(isOldMovie({ releaseDate: "2005-05-06" }, TODAY), true);
  assert.equal(isOldMovie({ releaseDate: "2026-12-18" }, TODAY), false);
  assert.equal(isOldMovie({ releaseDate: "2025-12-21" }, TODAY), true);
  assert.equal(isOldMovie({ releaseDate: "2025-12-22" }, TODAY), false);

  // old film without re-release flag is rejected
  assert.equal(isMovieAllowed({ title: "旧片", releaseDate: "2005-05-06" }, TODAY), false);
  // old film with explicit recent re-release flag is allowed
  assert.equal(isMovieAllowed({ title: "重映片", releaseDate: "2026-12-20", originalReleaseDate: "2005-05-06", reRelease: true }, TODAY), true);
  // recent film always allowed
  assert.equal(isMovieAllowed({ title: "新片", releaseDate: "2026-12-18" }, TODAY), true);
});

test("tv recency: old series needs a recent aired episode, not a future next episode", () => {
  assert.equal(isOldSeries({ releaseDate: "2016-01-22" }, TODAY), true);
  assert.equal(isOldSeries({ releaseDate: "2026-10-29" }, TODAY), false);

  const updatedOldShow = { releaseDate: "2016-01-22", latestAirDate: "2026-12-15", nextAirDate: "2026-12-21", season: 2, episode: 5 };
  assert.equal(isTvRecentlyUpdated(updatedOldShow, TODAY), true);
  assert.equal(isTvRecommendable(updatedOldShow, TODAY), true);
  assert.equal(isOldSeries(updatedOldShow, TODAY), true);

  // stale old show: last episode ~6 months ago (outside 90d window) → rejected
  const staleOldShow = { releaseDate: "2022-02-20", latestAirDate: "2026-06-28", season: 4, episode: 10 };
  assert.equal(isTvRecentlyUpdated(staleOldShow, TODAY), false);
  assert.equal(isTvActive(staleOldShow, TODAY), false);
  assert.equal(isTvRecommendable(staleOldShow, TODAY), false);

  // detail gap must NOT be a free pass for an old series
  assert.equal(isTvRecommendable({ releaseDate: "2012-10-06" }, TODAY), false);

  // nextAirDate alone (no recent aired episode) does not make an old show active
  const onHiatus = { releaseDate: "2025-01-09", latestAirDate: "2026-04-16", nextAirDate: "2027-01-07", season: 2, episode: 15 };
  assert.equal(isTvRecommendable(onHiatus, TODAY), false);

  // future-dated latestAirDate fallback (from next episode) is not a recent update
  assert.equal(isTvRecommendable({ releaseDate: "2016-01-22", latestAirDate: "2027-01-07" }, TODAY), false);
});

test("tv recent premieres and truly upcoming series stay allowed", () => {
  assert.equal(isTvRecommendable({ releaseDate: "2026-12-15" }, TODAY), true);
  assert.equal(isTvRecommendable({ releaseDate: "2026-10-28", latestAirDate: "2026-12-09" }, TODAY), true);
  // new but long ended within the year → inactive, excluded from 热播
  assert.equal(isTvRecommendable({ releaseDate: "2026-01-01" }, TODAY), false);
  // upcoming series (future first air) allowed
  assert.equal(isTvRecommendable({ releaseDate: "2027-01-07", season: 1, episode: 1 }, TODAY), true);
});

test("pipeline filter: movies strips stale old films, keeps flagged re-releases & festival classics", () => {
  const data = {
    updated: TODAY,
    releasedThisWeek: [],
    nowPlaying: [
      { tmdbId: 1, title: "新片", releaseDate: "2026-12-18" },
      { tmdbId: 2, title: "老片无重映", releaseDate: "2005-05-06" },
      { tmdbId: 3, title: "重映老片", releaseDate: "2026-12-20", originalReleaseDate: "2005-05-06", reRelease: true },
    ],
    upcoming: [],
    festival: [
      { tmdbId: 4, title: "新节展片", releaseDate: "2026-10-01", source: "festival" },
      { tmdbId: 5, title: "经典展映", releaseDate: "1950-11-06", year: "1950", source: "festival" },
    ],
  };
  const res = applyOldWorkPolicy(data, "movies.json", TODAY);
  assert.deepEqual(data.nowPlaying.map(m => m.tmdbId), [1, 3]);
  assert.equal(data.festival.find(m => m.tmdbId === 5).reRelease, true);
  assert.equal(data.nowPlaying.find(m => m.tmdbId === 3).reRelease, true);
  assert.equal(res.removed, 1);
  assert.equal(res.tagged, 1);
});

test("pipeline filter: tv ongoing drops stale old shows, flags kept old shows", () => {
  const data = {
    updated: TODAY,
    premieresThisWeek: [{ tmdbId: 1, title: "新剧", releaseDate: "2026-12-15", season: 1, episode: 1 }],
    upcoming: [{ tmdbId: 2, title: "待播剧", releaseDate: "2027-01-07", season: 1, episode: 1 }],
    ongoing: [
      { tmdbId: 3, title: "老剧新更", releaseDate: "2016-01-22", latestAirDate: "2026-12-15", season: 2, episode: 5 },
      { tmdbId: 4, title: "老剧停更", releaseDate: "2022-02-20", latestAirDate: "2026-06-28", season: 4, episode: 10 },
      { tmdbId: 5, title: "老剧缺数据", releaseDate: "2012-10-06" },
      { tmdbId: 6, title: "新剧热播", releaseDate: "2026-10-28", latestAirDate: "2026-12-09", season: 1, episode: 8 },
    ],
  };
  const res = applyOldWorkPolicy(data, "tv.json", TODAY);
  assert.deepEqual(data.ongoing.map(s => s.tmdbId), [3, 6]);
  assert.equal(data.ongoing.find(s => s.tmdbId === 3).oldSeries, true);
  assert.equal(data.ongoing.find(s => s.tmdbId === 6).oldSeries, undefined);
  assert.equal(res.removed, 2);
  assert.equal(res.tagged, 1);
  assert.equal(data.upcoming.length, 1);
  assert.equal(data.premieresThisWeek.length, 1);
});

test("pipeline filter: overview & hidden-gems remove old stale entries", () => {
  const overview = {
    updated: TODAY,
    editorsPicks: [
      { tmdbId: 10, title: "新片", releaseDate: "2026-12-18", pickCategory: "editors" },
      { tmdbId: 11, title: "重映", releaseDate: "2026-12-20", originalReleaseDate: "2005-05-06", reRelease: true, pickCategory: "gem" },
      { tmdbId: 12, title: "老片", releaseDate: "2005-05-06", pickCategory: "trending" },
    ],
    weeklyHotTv: [
      { tmdbId: 20, title: "老剧新更", releaseDate: "2016-01-22", latestAirDate: "2026-12-15", season: 2, episode: 5 },
      { tmdbId: 21, title: "海绵宝宝", releaseDate: "1999-05-01" },
    ],
    comingSoon: [{ tmdbId: 30, title: "待映", releaseDate: "2026-12-24" }],
    comingSoonTv: [{ tmdbId: 31, title: "待播", releaseDate: "2027-01-04" }],
  };
  applyOldWorkPolicy(overview, "overview.json", TODAY);
  assert.deepEqual(overview.editorsPicks.map(m => m.tmdbId), [10, 11]);
  assert.deepEqual(overview.weeklyHotTv.map(s => s.tmdbId), [20]);
  assert.equal(overview.weeklyHotTv[0].oldSeries, true);

  const gems = {
    updated: TODAY,
    gems: [
      { tmdbId: 40, mediaType: "movie", releaseDate: "2026-12-01" },
      { tmdbId: 41, mediaType: "movie", releaseDate: "2005-05-06" },
      { tmdbId: 42, mediaType: "tv", releaseDate: "2016-01-22", latestAirDate: "2026-12-15", season: 2, episode: 5 },
      { tmdbId: 43, mediaType: "tv", releaseDate: "2022-02-20", latestAirDate: "2026-06-28" },
    ],
  };
  applyOldWorkPolicy(gems, "hidden-gems.json", TODAY);
  assert.deepEqual(gems.gems.map(g => g.tmdbId), [40, 42]);
  assert.equal(gems.gems.find(g => g.tmdbId === 42).oldSeries, true);
});
