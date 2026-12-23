import test from "node:test";
import assert from "node:assert/strict";
import {
  extractRssWorkCandidates,
  pickRssTmdbCandidate,
  normRssTitle,
  classifyRssWork,
  rssWeekBounds,
  scoreRssWork,
  mergeRssSource,
  rssIndependentMentions,
  applyRssWorksToFeed,
  normalizeIntelSections,
  rssWorkKey,
} from "../../scripts/intel-rss-lib.mjs";
import { INTEL_RSS_SOURCE_BY_ID, activeRssSourceIds } from "../../config/intel-rss.config.js";
import { weekBounds } from "../../config/week-policy.js";
import { backfillTvFromComing } from "../../scripts/intel-tv-backfill.mjs";

const TODAY = "2026-12-23"; // Wednesday

const mkItem = (title, categories = [], description = "") => ({ title, categories, description, link: "https://x/a", pubDate: "Tue, 22 Dec 2026 12:00:00 +0000" });

test("RSS extraction: review/trailer titles + quoted apostrophes + summary fallback", () => {
  const iw = INTEL_RSS_SOURCE_BY_ID.indiewire_movies;
  assert.deepEqual(extractRssWorkCandidates(mkItem("‘Mr. Irrelevant’ Review: David Corenswet Proves His Movie Star Potential", ["Criticism", "Movies", "Reviews"]), iw), { kind: "review", candidates: [{ query: "Mr. Irrelevant", year: null }] });
  assert.deepEqual(extractRssWorkCandidates(mkItem("‘Gods Don’t Give Gifts’ Review: The First Fully AI-Generated Movie", ["Criticism", "Movies"]), iw).candidates[0].query, "Gods Don't Give Gifts");
  // "Winner" in the review subtitle must not reject a review.
  assert.equal(extractRssWorkCandidates(mkItem("‘La Gradiva’ Review: Cannes Critics’ Week Winner Is a Transporting Story", ["Criticism", "Movies", "Reviews"]), iw).candidates[0].query, "La Gradiva");
  assert.equal(extractRssWorkCandidates(mkItem("Dune: Part Three Review: Denis Villeneuve’s Epic Ends with a Whimper", ["Criticism", "Movies"]), iw).candidates[0].query, "Dune: Part Three");

  const fs = INTEL_RSS_SOURCE_BY_ID.filmstage;
  assert.deepEqual(extractRssWorkCandidates(mkItem("Campeón Gabacho Trailer: Jonás Cuarón’s SXSW Winner Arrives This February", ["Trailers"]), fs).candidates, [{ query: "Campeón Gabacho", year: null }]);
  assert.equal(extractRssWorkCandidates(mkItem("Trailer for Michael M. Bilandic’s Cabaret Boys Embraces a Novel Therapy", ["Trailers"]), fs).candidates[0].query, "Cabaret Boys");
  assert.equal(extractRssWorkCandidates(mkItem("Exclusive Trailer for Slamdance Selection The LeMieurs, Arriving This February", ["Trailers"]), fs).candidates[0].query, "The LeMieurs");

  const shows = INTEL_RSS_SOURCE_BY_ID.indiewire_shows;
  assert.deepEqual(extractRssWorkCandidates(mkItem("‘Frisco King’ Review: Taylor Sheridan Unleashes Samuel L. Jackson", ["Criticism", "Shows", "TV"]), shows).candidates, [{ query: "Frisco King", year: null }]);

  const playlist = INTEL_RSS_SOURCE_BY_ID.theplaylist;
  assert.equal(extractRssWorkCandidates(mkItem("‘One Plus One’ Exclusive Trailer: Luca Guadagnino Curates 11 Double Features", ["News", "Trailers"]), playlist).candidates[0].query, "One Plus One");

  const mubi = INTEL_RSS_SOURCE_BY_ID.mubi;
  const m1 = extractRssWorkCandidates(mkItem("Under the Volcano: Marine Atlan on “La Gradiva”", [], "A girl goes by attractive... La Gradiva (Marine Atlan, 2026)."), mubi);
  assert.deepEqual(m1, { kind: "criticism", candidates: [{ query: "La Gradiva", year: 2026 }] });
  const m2 = extractRssWorkCandidates(mkItem("Letter from Tokyo", [], "Godzilla Minus Zero (Takashi Yamazaki, 2026). I’m writing to you..."), mubi);
  assert.deepEqual(m2.candidates, [{ query: "Godzilla Minus Zero", year: 2026 }]);
});

test("RSS extraction filters news, interviews, listicles, podcasts, multi-work roundups", () => {
  const fs = INTEL_RSS_SOURCE_BY_ID.filmstage;
  const iw = INTEL_RSS_SOURCE_BY_ID.indiewire_movies;
  const sh = INTEL_RSS_SOURCE_BY_ID.indiewire_shows;
  const pl = INTEL_RSS_SOURCE_BY_ID.theplaylist;
  const mb = INTEL_RSS_SOURCE_BY_ID.mubi;
  const rejects = [
    [mkItem("Mitchell Beaupre’s Top 10 Films of 2026", ["Features"]), fs],
    [mkItem("The Film Stage’s Most-Read Posts of 2026", ["Features"]), fs],
    [mkItem("Lukas Dhont on Coward, Chantal Akerman, and Taking a Different View of War", ["Interviews"]), fs],
    [mkItem("New to Streaming: The Devils, Paper Tiger, The Samurai and the Prisoner", ["Features"]), fs],
    [mkItem("NYC Weekend Watch: The Day He Arrives, Spirited Away, Eyes Wide Shut", ["Features"]), fs],
    [mkItem("The Criterion Channel’s January 2027 Lineup Includes First Features", ["Features"]), fs],
    [mkItem("NBC100: The Live Celebration — The Best, Worst, and Weirdest Moments", ["Criticism", "Shows"]), sh],
    [mkItem("MUBI Podcast | Truth vs. Putin: Julia Loktev’s “My Undesirable Friends”", []), mb],
    [mkItem("Rushes | New York Times Purchases Letterboxd, Sundance Lineup Announced", []), mb],
    [mkItem("The Best Movie Posters of 2026", []), mb],
    [mkItem("Persona Non Grata: A Roundtable on “You Can See Everything”", []), mb],
    [mkItem("The Last Emperor: A Conversation with Jeremy Thomas", []), mb],
    [mkItem("Clint Eastwood, Legendary Filmmaker, Dies At 96", ["News"]), pl],
    [mkItem("The 21 Best Documentaries Of 2026", ["Features"]), pl],
    [mkItem("‘Vive L’Amour’ & ‘The River’: Two Tsai Ming-Liang Masterworks Return To Theaters", ["News", "Trailers"]), pl],
    [mkItem("‘Dungeon Crawler Carl’: Taika Waititi Enlisted To Helm Fantasy Movie", ["News"]), pl],
    [mkItem("Kevin Feige Reconfirms The MCU Will Return To A “Singular Universe”", ["News"]), pl],
    [mkItem("Some Random Headline Without A Work", ["News"]), iw],
  ];
  for (const [item, source] of rejects) {
    assert.equal(extractRssWorkCandidates(item, source), null, `should reject: ${item.title}`);
  }
});

test("TMDB candidate picker: exact match + media hint strict + recent preference + no fuzzy mismatch", () => {
  const results = [
    { media_type: "movie", id: 1, title: "The Spiral", original_title: "The Spiral", release_date: "2026-12-01", popularity: 10, vote_average: 6 },
    { media_type: "tv", id: 2, title: "The Spiral", original_title: "The Spiral", first_air_date: "2026-11-01", popularity: 20, vote_average: 7 },
    { media_type: "movie", id: 3, title: "Ink", original_title: "Ink", release_date: "2009-01-01", popularity: 50, vote_average: 8 },
    { media_type: "movie", id: 4, title: "Ink", original_title: "Ink", release_date: "2026-12-12", popularity: 5, vote_average: 6.5 },
    { media_type: "movie", id: 5, title: "Spiral", original_title: "Spiral", release_date: "2026-12-10", popularity: 99 },
    { media_type: "movie", id: 6, title: "Bunker", original_title: "Bunker", release_date: "", popularity: 99 },
  ];
  const moviePick = pickRssTmdbCandidate("The Spiral", "movie", null, results, TODAY);
  assert.equal(moviePick.mediaType, "movie");
  assert.equal(moviePick.candidate.id, 1, "strict movie hint ignores TV exact match");
  assert.equal(pickRssTmdbCandidate("The Spiral", "tv", null, results, TODAY).candidate.id, 2);
  assert.equal(pickRssTmdbCandidate("Ink", "movie", null, results, TODAY).candidate.id, 4, "recent release preferred over older popular film");
  assert.equal(pickRssTmdbCandidate("Spiral Returns", "movie", null, results, TODAY), null, "normalized title must be exact (no fuzzy mismatch)");
  assert.equal(pickRssTmdbCandidate("Bunker", "movie", null, results, TODAY), null, "missing release date rejected");
  // Year hint picks the matching year when two recent-enough exact matches exist.
  const two = [
    { media_type: "movie", id: 10, title: "Dune", release_date: "2021-10-22", popularity: 100 },
    { media_type: "movie", id: 11, title: "Dune", release_date: "2026-12-01", popularity: 1 },
  ];
  assert.equal(pickRssTmdbCandidate("Dune", "movie", 2021, two, TODAY).candidate.id, 10);
  assert.equal(normRssTitle("Gods Don’t Give Gifts"), normRssTitle("Gods Don't Give Gifts"));
});

test("week bounds + movie categories: This Week / Upcoming / Now Playing strictly exclusive", () => {
  const b = rssWeekBounds(TODAY);
  assert.deepEqual(b, { weekStart: "2026-12-21", weekEnd: "2026-12-27", dow: 2 });
  const mv = (id, releaseDate, extra = {}) => ({ mediaType: "movie", tmdbId: id, title: "M" + id, releaseDate, ...extra });
  assert.equal(classifyRssWork(mv(1, "2026-12-21"), TODAY), "releasedThisWeek"); // Monday
  assert.equal(classifyRssWork(mv(2, "2026-12-27"), TODAY), "releasedThisWeek"); // Sunday
  assert.equal(classifyRssWork(mv(3, "2026-12-28"), TODAY), "upcoming");           // next Monday+
  assert.equal(classifyRssWork(mv(4, "2026-12-20"), TODAY), "nowPlaying");         // before week start
  assert.equal(classifyRssWork(mv(5, ""), TODAY), null);
  assert.equal(classifyRssWork(mv(6, "2024-01-01"), TODAY), null, ">1y old film rejected");
  assert.equal(classifyRssWork(mv(7, "2026-12-20", { reRelease: true, originalReleaseDate: "2001-01-01" }), TODAY), "nowPlaying", "recent re-release allowed");
  // Cross-week transition: same upcoming film becomes This Week next Monday, then Now Playing the week after.
  assert.equal(classifyRssWork(mv(8, "2026-12-30"), "2026-12-23"), "upcoming");
  assert.equal(classifyRssWork(mv(8, "2026-12-30"), "2026-12-28"), "releasedThisWeek");
  assert.equal(classifyRssWork(mv(8, "2026-12-30"), "2027-01-04"), "nowPlaying");
});

test("TV categories: premiere / upcoming / ongoing + old-series recent update rule", () => {
  const tv = (id, releaseDate, extra = {}) => ({ mediaType: "tv", tmdbId: id, title: "T" + id, releaseDate, ...extra });
  assert.equal(classifyRssWork(tv(1, "2026-12-21"), TODAY), "premieresThisWeek");
  assert.equal(classifyRssWork(tv(2, "2026-12-27"), TODAY), "premieresThisWeek");
  assert.equal(classifyRssWork(tv(3, "2026-12-28"), TODAY), "upcoming");
  assert.equal(classifyRssWork(tv(4, "2026-11-01", { latestAirDate: "2026-12-15", season: 1, episode: 6 }), TODAY), "ongoing");
  // Old series with recent aired episode stays ongoing; stale old series rejected.
  assert.equal(classifyRssWork(tv(5, "2016-01-22", { latestAirDate: "2026-12-15", season: 2, episode: 5 }), TODAY), "ongoing");
  assert.equal(classifyRssWork(tv(6, "2022-02-20", { latestAirDate: "2026-06-28", season: 4, episode: 10 }), TODAY), null);
  assert.equal(classifyRssWork(tv(7, "2012-10-06", {}), TODAY), null);
  assert.equal(classifyRssWork(tv(8, ""), TODAY), null);
  assert.equal(classifyRssWork(tv(9, "2027-01-07", { season: 1, episode: 1 }), TODAY), "upcoming");
});

test("ranking: source quality dominates, independent sources log-boost, freshness decays, same-source repeats not extra mentions", () => {
  const src = (id, quality) => INTEL_RSS_SOURCE_BY_ID[id] || { id, quality };
  const work = (rssSources) => ({ rssSources });
  const day = (iso) => `${iso}T00:00:00.000Z`;
  const highFresh = work([{ sourceId: "indiewire_movies", quality: 10, kind: "review", publishedAt: day("2026-12-22") }]);
  const lowDoubleOld = work([
    { sourceId: "theplaylist", quality: 7.5, kind: "trailer", publishedAt: day("2026-12-01") },
    { sourceId: "filmstage", quality: 9, kind: "trailer", publishedAt: day("2026-12-01") },
  ]);
  const sHigh = scoreRssWork(highFresh, TODAY);
  const sLow = scoreRssWork(lowDoubleOld, TODAY);
  assert.ok(sHigh.score > sLow.score, `high-quality fresh review (${sHigh.score}) beats two low-quality older trailers (${sLow.score})`);

  const singleLow = work([{ sourceId: "theplaylist", quality: 7.5, kind: "review", publishedAt: day("2026-12-22") }]);
  const twoIndependent = work([
    { sourceId: "theplaylist", quality: 7.5, kind: "review", publishedAt: day("2026-12-22") },
    { sourceId: "filmstage", quality: 9, kind: "review", publishedAt: day("2026-12-22") },
  ]);
  const repeatedSame = work([
    { sourceId: "theplaylist", quality: 7.5, kind: "review", publishedAt: day("2026-12-22") },
    { sourceId: "theplaylist", quality: 7.5, kind: "review", publishedAt: day("2026-12-21") },
  ]);
  assert.equal(rssIndependentMentions(twoIndependent), 2);
  assert.equal(rssIndependentMentions(repeatedSame), 1);
  assert.ok(scoreRssWork(twoIndependent, TODAY).score > scoreRssWork(singleLow, TODAY).score);
  assert.ok(scoreRssWork(twoIndependent, TODAY).score > scoreRssWork(repeatedSame, TODAY).score);
  const fresh = work([{ sourceId: "indiewire_movies", quality: 10, kind: "review", publishedAt: day("2026-12-22") }]);
  const stale = work([{ sourceId: "indiewire_movies", quality: 10, kind: "review", publishedAt: day("2026-11-01") }]);
  assert.ok(scoreRssWork(fresh, TODAY).freshnessScore > scoreRssWork(stale, TODAY).freshnessScore);
});

test("source merge + feed injection: dedup, all source records kept, existing card merged, strict mutual exclusivity", () => {
  const src = (id, kind = "review", date = "2026-12-22T00:00:00.000Z") => ({
    sourceId: id, sourceName: id, quality: INTEL_RSS_SOURCE_BY_ID[id]?.quality ?? 7, kind,
    articleTitle: "A " + id, url: `https://${id}/${kind}`, publishedAt: date, firstSeen: TODAY,
  });
  const work = { mediaType: "movie", tmdbId: 777, title: "Ink", titleEn: "Ink", releaseDate: "2026-12-23", year: "2026",
    summary: "S", summaryEn: "S", rating: 7, genre: ["Drama"], poster: "p", firstSeen: TODAY, rssSources: [] };
  mergeRssSource(work, src("indiewire_movies"), TODAY);
  mergeRssSource(work, src("indiewire_movies", "review", "2026-12-20T00:00:00.000Z"), TODAY); // same URL → update not add
  assert.equal(work.rssSources.length, 1);
  mergeRssSource(work, { ...src("filmstage"), url: "https://filmstage/review2" }, TODAY);
  assert.equal(work.rssSources.length, 2);
  assert.equal(rssIndependentMentions(work), 2);
  assert.equal(rssWorkKey("movie", 777), "movie:777");

  const up = { mediaType: "movie", tmdbId: 778, title: "Upcoming", releaseDate: "2026-12-29", firstSeen: TODAY, rssSources: [src("filmstage")] };
  const existing = { mediaType: "movie", tmdbId: 900, title: "Worker Movie", releaseDate: "2026-12-22", firstSeen: "2026-12-01" };
  const tvWork = { mediaType: "tv", tmdbId: 888, title: "Show", releaseDate: "2026-12-01", latestAirDate: "2026-12-18", season: 1, episode: 3, firstSeen: TODAY, rssSources: [src("indiewire_shows")] };
  const disabledOnly = { mediaType: "movie", tmdbId: 779, title: "Disabled Source", releaseDate: "2026-12-23", firstSeen: TODAY, rssSources: [src("letterboxd")] };
  const rssMergedExisting = { ...existing, rssSources: [src("indiewire_movies")], firstSeen: "2026-12-01" };

  const movies = { releasedThisWeek: [existing], upcoming: [], nowPlaying: [] };
  const stats = applyRssWorksToFeed(movies, "movies.json", [work, rssMergedExisting, up, disabledOnly, tvWork], TODAY, ["indiewire_movies", "filmstage", "indiewire_shows"]);
  assert.equal(stats.added, 2); // work + up; existing merged, disabled skipped, tv skipped
  assert.equal(stats.merged, 1);
  // Sorted by RSS score at front of each bucket.
  assert.deepEqual(movies.releasedThisWeek.map((m) => m.tmdbId), [777, 900]);
  assert.ok(movies.releasedThisWeek[1].rssSources.length >= 1, "existing card gained RSS metadata");
  assert.equal(movies.releasedThisWeek[1].rssScore > 0, true);
  assert.equal(movies.upcoming.length, 1);
  assert.equal(movies.upcoming[0].daysUntil, 6);
  assert.equal(movies.nowPlaying.length, 0);
  // No TMDB id appears in two buckets.
  const ids = [...movies.releasedThisWeek, ...movies.upcoming, ...movies.nowPlaying].map((m) => m.tmdbId);
  assert.equal(new Set(ids).size, ids.length);

  const tv = { premieresThisWeek: [], upcoming: [], ongoing: [] };
  const tvStats = applyRssWorksToFeed(tv, "tv.json", [work, tvWork], TODAY, ["indiewire_movies", "indiewire_shows"]);
  assert.equal(tvStats.added, 1);
  assert.equal(tv.ongoing.length, 1);
  assert.equal(tv.ongoing[0].season, 1);
  assert.equal(tv.ongoing[0].episode, 3);
  assert.equal(tv.ongoing[0].rssMentions, 1);
});

test("natural week bounds: Monday–Sunday, Beijing date strings, cross-year", () => {
  assert.deepEqual(weekBounds("2026-12-24"), { weekStart: "2026-12-21", weekEnd: "2026-12-27" });
  assert.deepEqual(weekBounds("2026-12-21"), { weekStart: "2026-12-21", weekEnd: "2026-12-27" });
  assert.deepEqual(weekBounds("2026-12-27"), { weekStart: "2026-12-21", weekEnd: "2026-12-27" });
  assert.deepEqual(weekBounds("2027-01-01"), { weekStart: "2026-12-28", weekEnd: "2027-01-03" });
  assert.equal(weekBounds(""), null);
});

test("TV news RSS extraction: premiere/trailer feeds (TVLine/Collider), rejects news noise", () => {
  const tvline = INTEL_RSS_SOURCE_BY_ID.tvline;
  const collider = INTEL_RSS_SOURCE_BY_ID.collider_tv;
  assert.equal(tvline.premiereNews, true);
  assert.deepEqual(
    extractRssWorkCandidates(mkItem("‘The Interrogator’ Sets Premiere Date at Fox", ["Drama"]), tvline),
    { kind: "premiere", candidates: [{ query: "The Interrogator", year: null }] }
  );
  assert.deepEqual(
    extractRssWorkCandidates(mkItem("Netflix’s 6-Part Sci-Fi Masterpiece Debuts Stunning Season 2 Trailer", ["TV News", "3 Body Problem"], "Netflix releases the trailer for 3 Body Problem Season 2, with six new episodes of the acclaimed sci-fi series premiering January 14, 2027."), collider),
    { kind: "trailer", candidates: [{ query: "3 Body Problem", year: null }] }
  );
  for (const title of [
    "Save The Dates: Animation Domination Returns, Call The Midwife Holiday Special, And More",
    "What To Watch Wednesday: Nocturne And 12 12 12 Finales, Cliff Booth On Netflix, And More",
    "Hulu Officially Renews Chad Powers For Third And Final Season",
    "Clint Eastwood, Legendary Actor And Director, Dead At 96",
    "All 4 Glee Christmas Episodes, Ranked",
    "Netflix Officially Cancels Leanne After 2 Seasons — But Could CBS Save The Chuck Lorre Sitcom?",
  ]) {
    assert.equal(extractRssWorkCandidates(mkItem(title, ["TV News"]), tvline), null, `should reject: ${title}`);
  }
});

test("coming → tv backfill respects natural week and does not duplicate known TMDB ids", () => {
  const tv = {
    premieresThisWeek: [{ tmdbId: 1, title: "HP", releaseDate: "2026-12-25" }],
    upcoming: [{ tmdbId: 2, title: "Known Up", releaseDate: "2027-01-04" }],
    ongoing: [{ tmdbId: 3, title: "Old", releaseDate: "2020-01-01" }],
  };
  const coming = [
    { mediaType: "tv", tmdbId: 1, title: "HP", releaseDate: "2026-12-25" },
    { mediaType: "tv", tmdbId: 2, title: "Known Up", releaseDate: "2027-01-04" },
    { mediaType: "tv", tmdbId: 4, title: "New Up", releaseDate: "2027-01-07" },
    { mediaType: "tv", tmdbId: 5, title: "New Week", releaseDate: "2026-12-26" },
    { mediaType: "movie", tmdbId: 6, title: "Film", releaseDate: "2027-01-07" },
  ];
  const res = backfillTvFromComing(tv, coming, "2026-12-24");
  assert.equal(res.addedUpcoming, 1);
  assert.equal(res.addedPremieres, 1);
  assert.deepEqual(res.premiereIds, ["5"]);
  assert.deepEqual(tv.upcoming.map((x) => x.tmdbId).sort(), [2, 4]);
  assert.deepEqual(tv.premieresThisWeek.map((x) => x.tmdbId).sort(), [1, 5]);
  assert.equal(tv.premieresThisWeek.find((x) => x.tmdbId === 5).title, "New Week");
  // second call is idempotent
  const res2 = backfillTvFromComing(tv, coming, "2026-12-24");
  assert.equal(res2.addedUpcoming + res2.addedPremieres, 0);
});

test("source enable/disable: config + env override", () => {
  const all = INTEL_RSS_SOURCE_BY_ID.letterboxd;
  assert.equal(all.enabled, false);
  const active = activeRssSourceIds({ INTEL_RSS_DISABLED: "mubi" });
  assert.ok(active.includes("indiewire_movies")); // config enabled except letterboxd
  assert.equal(active.includes("mubi"), false);
  assert.equal(active.includes("letterboxd"), false);
  assert.equal(active.includes("avclub_tv"), false);
  assert.ok(active.includes("tvline"));
  assert.ok(active.includes("collider_tv"));
  const only = activeRssSourceIds({ INTEL_RSS_ONLY: "filmstage,theplaylist" });
  assert.deepEqual(only, ["filmstage", "theplaylist"]);
});


test("final sections guard: one card per TMDB work, RSS wins its date bucket, TV duplicates collapse", () => {
  const rssRec = { sourceId: "indiewire_movies", sourceName: "IndieWire Movies", quality: 10, kind: "review", articleTitle: "R", url: "https://r", publishedAt: "2026-12-22T00:00:00.000Z", firstSeen: TODAY };
  const movies = {
    releasedThisWeek: [
      { tmdbId: 1, title: "Jumanji", releaseDate: "2026-12-25", rssSources: [rssRec], rssScore: 66 },
      { tmdbId: 2, title: "Batman", releaseDate: "2026-12-15" },
      { tmdbId: 3, title: "A", releaseDate: "2026-12-18" },
    ],
    upcoming: [
      { tmdbId: 1, title: "Jumanji", releaseDate: "2027-01-09", rssSources: [rssRec], rssScore: 66 },
      { tmdbId: 3, title: "A", releaseDate: "2026-12-31" },
    ],
    nowPlaying: [
      { tmdbId: 2, title: "Batman", releaseDate: "2026-12-15" },
      { tmdbId: 4, title: "C", releaseDate: "2026-11-01" },
    ],
  };
  const st = normalizeIntelSections(movies, "movies.json", TODAY);
  assert.equal(st.dropped, 3);
  assert.deepEqual(movies.releasedThisWeek.map((m) => m.tmdbId), [1]);
  assert.deepEqual(movies.upcoming.map((m) => m.tmdbId), [3]);
  assert.deepEqual(movies.nowPlaying.map((m) => m.tmdbId), [2, 4]);
  const ids = [...movies.releasedThisWeek, ...movies.upcoming, ...movies.nowPlaying].map((m) => m.tmdbId);
  assert.equal(new Set(ids).size, ids.length);

  // RSS card in a stale bucket moves to its TMDB-date bucket.
  const moved = { releasedThisWeek: [], upcoming: [{ tmdbId: 9, title: "X", releaseDate: "2026-12-22", rssSources: [rssRec], rssScore: 70 }], nowPlaying: [] };
  const st2 = normalizeIntelSections(moved, "movies.json", TODAY);
  assert.equal(st2.moved, 1);
  assert.equal(moved.releasedThisWeek.length, 1);
  assert.equal(moved.upcoming.length, 0);

  const tv = {
    premieresThisWeek: [{ tmdbId: 5, title: "Show", releaseDate: "2026-12-15" }],
    upcoming: [],
    ongoing: [{ tmdbId: 5, title: "Show", releaseDate: "2026-12-15", latestAirDate: "2026-12-22", season: 1, episode: 2 }],
  };
  const st3 = normalizeIntelSections(tv, "tv.json", TODAY);
  assert.equal(st3.dropped, 1);
  assert.equal(tv.premieresThisWeek.length, 0);
  assert.equal(tv.ongoing.length, 1);
});
