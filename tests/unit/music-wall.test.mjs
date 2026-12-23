import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRss,
  classifyItem,
  mergeWallData,
  buildArticleRecord,
  reviewWorkType,
  inferGenres,
  inferThemes,
  parseBlowRelease,
  parseMjtTitle,
  mjtAlbumToItem,
  appleChartToItems,
  appleChartKey,
  appleGenreTags,
} from "../../scripts/music-wall-lib.mjs";
import {
  makeWorkId,
  workKey,
  applyAdminState,
  scoreWork,
  rankWorks,
  selectDailyPicks,
  selectWeeklyAccumulated,
  weekMeta,
  buildCategoryDailyList,
  buildMusicWallView,
  preferenceMatch,
  assignWorkCategories,
  workMatchesTheme,
  articleMatchesTheme,
  isSpecialWork,
} from "../../src/utils/musicWall.js";
import {
  parseAppleMusicUrl,
  pickAppleAlbum,
  pickAppleTrackFromSearch,
  pickApplePreviewTrack,
  pickNeteaseMatch,
  pickBandcampMatch,
  appleStorefrontOrder,
} from "../../scripts/music-wall-resolver.mjs";
import { buildPlatformLink, pickAppleMusicUrl } from "../../src/utils/appLinks.js";
import { MUSIC_WALL_DISPLAY } from "../../config/music-wall.config.js";

const TODAY = "2026-12-22";

test("RSS parsing decodes CDATA/entities and preserves original fields", () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[Petals Of Carrion Announce Debut Album If Only Once More]]></title>
    <link>https://stereogum.com/1/test/music/</link>
    <pubDate>Mon, 21 Dec 2026 17:50:34 +0000</pubDate>
    <description><![CDATA[<p>The post <em>Test</em> appeared first on Stereogum.</p>]]></description>
    <category><![CDATA[New Music]]></category>
    <category><![CDATA[Petals Of Carrion]]></category>
    <dc:creator><![CDATA[Chris DeVille]]></dc:creator>
    <media:content url="https://example.com/a.jpg?w=564" />
  </item></channel></rss>`;
  const [it] = parseRss(xml);
  assert.equal(it.title, "Petals Of Carrion Announce Debut Album If Only Once More");
  assert.deepEqual(it.categories, ["New Music", "Petals Of Carrion"]);
  assert.equal(it.author, "Chris DeVille");
  assert.equal(it.image, "https://example.com/a.jpg?w=564");
  assert.ok(it.pubDate.includes("21 Dec 2026"));
});

test("source-specific classification keeps source identity & original category", () => {
  const bc = classifyItem("bandcamp", {
    title: "Justice, “Grand Theft Auto VI: Original Score”",
    link: "https://daily.bandcamp.com/album-of-the-day/justice-gta",
    pubDate: "Fri, 11 Dec 2026 13:34:17 +0000",
    categories: ["Album of the Day"],
    description: "The GTA VI score by the French duo.",
    author: "Casey Jarman",
    image: "https://example.com/cover.jpg",
  }, "All", TODAY);
  assert.equal(bc.kind, "work");
  assert.equal(bc.work.artist, "Justice");
  assert.equal(bc.work.title, "Grand Theft Auto VI: Original Score");
  assert.equal(bc.work.workType, "soundtrack");
  assert.equal(bc.work.sources[0].sourceCategory, "Album of the Day");
  assert.equal(bc.work.editorialPick, true);
  assert.equal(bc.work.review, true);
  assert.ok(bc.work.themes.includes("game") || bc.work.themes.includes("film"));

  const q = classifyItem("quietus", {
    title: "On Fillmore – Inferno",
    link: "https://thequietus.com/quietus-reviews/on-fillmore-inferno-review/",
    pubDate: "Fri, 18 Dec 2026 06:00:00 +0000",
    categories: ["Reviews"],
    description: "Darin Gray and Glenn Kotche play bass and drums.",
    author: "Robert Barry",
  }, "All", TODAY);
  assert.equal(q.kind, "work");
  assert.equal(q.work.artist, "On Fillmore");
  assert.equal(q.work.title, "Inferno");
  assert.equal(q.work.sources[0].sourceName, "The Quietus");

  const qSpecial = classifyItem("quietus", {
    title: "Hyperspecific: The Best Electronic Music of 2026",
    link: "https://thequietus.com/tq-charts/columns-of-the-year/electronic-2026/",
    pubDate: "Fri, 18 Dec 2026 08:00:00 +0000",
    categories: ["Columns of the Year"],
    description: "Top electronic records of 2026.",
  }, "All", TODAY);
  assert.equal(qSpecial.kind, "special");
  assert.ok(qSpecial.article.autoTags.includes("Electronic"));

  const sgNews = classifyItem("stereogum", {
    title: "Frank Carter Reunites With Gallows",
    link: "https://stereogum.com/2/news/",
    pubDate: "Mon, 21 Dec 2026 12:00:00 +0000",
    categories: ["News", "Frank Carter"],
    description: "News item",
  }, "All", TODAY);
  assert.equal(sgNews.kind, "news");
});

test("review work types default to album; explicit EP/soundtrack switch", () => {
  assert.equal(reviewWorkType("Kali Malone – Burning Song", "an album review"), "album");
  assert.equal(reviewWorkType("Mo Control aka Moken Trol EP", "an EP review"), "ep");
  assert.equal(reviewWorkType("Original Score", "soundtrack for a film"), "soundtrack");
});

test("cross-source dedup keeps all source records and accumulates history", () => {
  const mk = (source, sourceName, category, url) => {
    const article = {
      id: `art-${source}-${url.length}`,
      source, sourceName, sourceCategory: category, sourceCategories: [category],
      title: "Artist X: Album Y Review", url, publishedAt: "2026-12-21T00:00:00.000Z",
      author: "A", excerpt: "Great record.", image: "",
    };
    return {
      kind: "work",
      article,
      work: {
        id: makeWorkId("Artist X", "Album Y"),
        title: "Album Y", artist: "Artist X", workType: "album",
        releaseDate: "", year: "2026", cover: "",
        autoTags: ["Rock"], themes: [], sourceTags: [category],
        sources: [{ source, sourceName, sourceCategory: category, sourceCategories: [category], articleTitle: article.title, url, publishedAt: article.publishedAt, author: "A", excerpt: "Great record.", image: "" }],
        editorialPick: false, review: true, firstSeen: "2026-12-21", lastSeen: TODAY,
      },
    };
  };
  const oldWork = {
    id: makeWorkId("Old Artist", "Old Album"), title: "Old Album", artist: "Old Artist", workType: "album",
    autoTags: [], themes: [], sourceTags: [], sources: [{ source: "stereogum", url: "https://old", sourceCategory: "New Music" }],
    firstSeen: "2026-12-01", lastSeen: "2026-12-01",
  };
  const merged = mergeWallData({
    existing: { works: [oldWork], specials: [], articles: [] },
    collected: [mk("pitchfork", "Pitchfork", "Album Reviews", "https://pitchfork.com/reviews/albums/artist-x-album-y/"), mk("quietus", "The Quietus", "Reviews", "https://thequietus.com/quietus-reviews/album-y/")],
    today: TODAY,
  });
  assert.equal(merged.works.length, 2); // old kept + deduped new = 2
  const combined = merged.works.find((w) => w.id === oldWork.id ? false : w.sources.length === 2);
  assert.ok(combined, "same work from two sources must merge into one entry");
  assert.deepEqual(new Set(combined.sources.map((s) => s.source)), new Set(["pitchfork", "quietus"]));
  assert.equal(combined.sources.length, 2);
  assert.equal(combined.sources.find((s) => s.source === "quietus").sourceCategory, "Reviews");
  assert.ok(merged.works.some((w) => w.id === oldWork.id), "archive work retained");
});

function sampleWork(overrides = {}) {
  const id = makeWorkId(overrides.artist || "Artist A", overrides.title || "Work A");
  return {
    id, title: "Work A", artist: "Artist A", workType: "album",
    releaseDate: "2026-12-15", firstSeen: "2026-12-15",
    autoTags: ["Rock"], themes: ["film"], sourceTags: ["Album of the Day"],
    sources: [{ source: "bandcamp", sourceName: "Bandcamp Daily", sourceCategory: "Album of the Day", url: `https://bandcamp/${id}`, publishedAt: "2026-12-15T00:00:00Z" }],
    editorialPick: true, review: true,
    ...overrides,
  };
}

test("admin overlay: hidden, pinned, manual tags kept separate, manual works added, source toggle", () => {
  const base = {
    works: [sampleWork(), sampleWork({ artist: "Artist B", title: "Work B", sources: [{ source: "stereogum", sourceName: "Stereogum", url: "https://sg/1", publishedAt: "2026-12-20" }] })],
    specials: [{ id: "sp1", source: "stereogum", title: "Special 1" }],
    articles: [],
  };
  const adminState = {
    preferences: { artists: ["Artist A"], genres: [], types: [], themes: [] },
    overrides: {
      works: {
        [base.works[0].id]: { pinned: true, manualTags: ["Favorite"] },
        [base.works[1].id]: { hidden: true },
      },
      manualWorks: [{ id: "manual-1", title: "Manual Record", artist: "Manual Artist", workType: "ep", genres: ["Ambient"], themes: ["game"] }],
    },
    sources: { stereogum: { enabled: false } },
  };
  const merged = applyAdminState(base, adminState);
  assert.equal(merged.works.length, 2); // hidden B excluded + manual added, A kept
  const a = merged.works.find((w) => w.title === "Work A");
  assert.equal(a.pinned, true);
  assert.deepEqual(a.manualTags, ["Favorite"]);
  assert.deepEqual(a.autoTags, ["Rock"], "manual tags kept separate from autoTags");
  const manual = merged.works.find((w) => w.id === "manual-1");
  assert.equal(manual.artist, "Manual Artist");
  assert.equal(manual.sources[0].source, "manual");
  assert.equal(merged.specials.length, 0, "disabled source hidden");
  assert.equal(merged.preferences.artists[0], "Artist A");
});

test("scoring: pinned > multi-source > single; preferences boost; no merged ratings", () => {
  const single = sampleWork({ editorialPick: false, review: false });
  const multi = sampleWork({
    editorialPick: false, review: false,
    sources: [
      { source: "pitchfork", url: "https://pf/1", publishedAt: "2026-12-15" },
      { source: "quietus", url: "https://tq/1", publishedAt: "2026-12-16" },
    ],
  });
  const pinned = sampleWork({ artist: "Artist P", title: "Pinned" , pinned: true });
  const s1 = scoreWork(single, {}, TODAY);
  const s2 = scoreWork(multi, {}, TODAY);
  const s3 = scoreWork(pinned, {}, TODAY);
  assert.ok(s2.score > s1.score, "multi-source scores higher than single source");
  assert.ok(s3.score > s2.score, "pinned ranks above");
  const pref = { artists: ["Artist A"], genres: ["Rock"], types: ["album"], themes: ["film"] };
  const prefScore = scoreWork(single, pref, TODAY);
  assert.ok(prefScore.score > s1.score, "preferences boost score");
  assert.equal(preferenceMatch(single, pref).artist, true);
  assert.equal(prefScore.reasons.includes("pref:artist"), true);
  assert.equal("rating" in s1, false, "scoring does not depend on media ratings");
});

test("daily picks: count, hidden excluded, source diversity cap and ~20% exploration", () => {
  const many = [];
  for (let i = 0; i < 12; i++) {
    many.push(sampleWork({
      artist: "Pref Artist",
      title: `Pref Track ${i}`,
      autoTags: ["Rock"],
      sources: [{ source: i < 6 ? "bandcamp" : i < 9 ? "pitchfork" : "quietus", url: `https://x/${i}`, publishedAt: "2026-12-20", sourceCategory: "Album of the Day" }],
    }));
  }
  for (let i = 0; i < 4; i++) {
    many.push(sampleWork({
      artist: `Other ${i}`, title: `Explore ${i}`, autoTags: ["Ambient"], themes: [],
      editorialPick: false, review: false,
      sources: [{ source: "stereogum", url: `https://e/${i}`, publishedAt: "2026-12-10" }],
    }));
  }
  many.push(sampleWork({ artist: "Hidden", title: "Hidden Work", hidden: true }));
  const picks = selectDailyPicks(many.filter((w) => !w.hidden), { artists: ["Pref Artist"], genres: ["Rock"] }, TODAY, 8);
  assert.equal(picks.length, 8);
  assert.ok(picks.every((w) => w.hidden !== true));
  const explore = picks.filter((w) => w._rank.matchCount === 0);
  assert.ok(explore.length >= 1, "keeps ~20% non-personalized exploration");
  assert.ok(explore.length <= 2, "exploration share bounded");
});

test("category mapping is mutually exclusive (special → trending → world → editor → hidden) with unioned signals", () => {
  const base = sampleWork({ editorialPick: false, review: true, themes: [], autoTags: ["Rock"] });
  assert.deepEqual(assignWorkCategories(base), ["hidden"]);
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true }), ["editor"]);
  assert.deepEqual(assignWorkCategories({ ...base, autoTags: ["World"] }), ["world"]);
  assert.deepEqual(assignWorkCategories({
    ...base,
    sources: [
      { source: "pitchfork", url: "a" },
      { source: "quietus", url: "b" },
    ],
  }), ["trending"]);
  // Union of multiple signals resolves by priority: world > trending > editor > hidden
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true, autoTags: ["World"] }), ["world"]);
  assert.deepEqual(assignWorkCategories({
    ...base,
    editorialPick: true,
    autoTags: ["World"],
    sources: [{ source: "pitchfork", url: "a" }, { source: "quietus", url: "b" }],
  }), ["world"]);
  // Special works belong only to 特别企划 (never to a discovery category)
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true, workType: "soundtrack" }), []);
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true, autoTags: ["World"], themes: ["film"] }), []);

  // A non-regional Apple Music chart entry is a trending signal even with one source.
  assert.deepEqual(assignWorkCategories({ ...base, autoTags: ["Rock"], sources: [{ source: "applemusic", url: "x" }] }), ["trending"]);
  // 环球音乐: CJK works + regional Apple charts (CN/TW/HK/JP) + Blow releases rank as world.
  assert.deepEqual(assignWorkCategories({ ...base, autoTags: ["Rock"], artist: "周杰伦", title: "太阳之子", sources: [{ source: "applemusic", url: "x" }] }), ["world"]);
  assert.deepEqual(assignWorkCategories({ ...base, autoTags: ["Pop"], artist: "Mrs. GREEN APPLE", title: "POPS", sources: [{ source: "applemusic", sourceCategory: "Most-Played Albums · JP #2", url: "x" }] }), ["world"]);
  assert.deepEqual(assignWorkCategories({ ...base, autoTags: ["Rock"], artist: "粗大Band", title: "Road", sources: [{ source: "blow", url: "x" }] }), ["world"]);
  assert.deepEqual(assignWorkCategories({ ...base, autoTags: ["Hip-Hop"], artist: "Don Toliver", title: "NITROUS", sources: [{ source: "applemusic", sourceCategory: "Most-Played Albums · US #1", url: "x" }] }), ["trending"]);
});

test("theme quick filters match works and articles by explicit themes or keywords", () => {
  const w = sampleWork({ title: "Original Motion Picture Soundtrack", themes: [], autoTags: ["Ambient"] });
  assert.equal(workMatchesTheme(w, "film"), true);
  assert.equal(workMatchesTheme(w, "game"), true);
  assert.equal(workMatchesTheme(w, "animation"), false);
  const anime = sampleWork({ title: "Anime Opening Collection", themes: [], autoTags: ["Pop"] });
  assert.equal(workMatchesTheme(anime, "animation"), true);
  const art = { title: "The Best Film Scores of 2026", excerpt: "Cinema and soundtrack picks", autoTags: ["Ambient"], sourceCategories: [] };
  assert.equal(articleMatchesTheme(art, "film"), true);
  assert.equal(articleMatchesTheme({ title: "Year in Review", excerpt: "Indie records", autoTags: [] }, "film"), false);
});

test("daily display policy (Tuesday): 6 picks, 3/day accumulated → 6 per category, special ≤12, archive dedup", () => {
  const works = [];
  for (let i = 0; i < 12; i++) {
    works.push(sampleWork({
      artist: `Today ${i}`, title: `Today Work ${i}`, editorialPick: true, review: true,
      firstSeen: TODAY, addedAt: TODAY, themes: [],
      sources: [{ source: "pitchfork", url: `https://pf/${i}`, publishedAt: `${TODAY}T00:00:00Z` }],
    }));
  }
  for (let i = 0; i < 4; i++) {
    works.push(sampleWork({
      artist: `Old ${i}`, title: `Old Work ${i}`, editorialPick: false, review: true, themes: [],
      firstSeen: "2026-11-01", addedAt: "2026-11-01",
      sources: [{ source: "pitchfork", url: `https://old/${i}`, publishedAt: "2026-11-01T00:00:00Z" }],
    }));
  }
  works.push({
    ...sampleWork({
      artist: "Score Artist", title: "Film Score", workType: "soundtrack", themes: ["film"], editorialPick: false, review: true,
      firstSeen: "2026-12-10", addedAt: "2026-12-10",
      sources: [{ source: "quietus", url: "https://score/1", publishedAt: "2026-12-10T00:00:00Z" }],
    }),
  });
  works.push({ ...works[0] });
  const specials = [{ id: "sp1", source: "pitchfork", title: "Year in Review", publishedAt: "2026-12-18T00:00:00Z" }];
  const view = buildMusicWallView({ works, specials, preferences: {}, today: TODAY });
  // Daily Picks stay exactly 6, independent of weekly accumulation
  assert.equal(view.dailyPicks.length, MUSIC_WALL_DISPLAY.dailyPicks);
  assert.equal(MUSIC_WALL_DISPLAY.dailyPicks, 6);
  assert.equal(MUSIC_WALL_DISPLAY.categoryDailyAdd, 3);
  assert.equal(MUSIC_WALL_DISPLAY.categoryWeeklyMax, 18);
  // Tuesday = Monday 3 + Tuesday 3 = 6 works in the editor category
  assert.equal(view.categoryLists.editor.length, 6);
  assert.ok(view.categoryLists.editor.every((w) => w.title.startsWith("Today Work")));
  assert.ok(view.categoryLists.editor.every((w) => w.workType !== "soundtrack"));
  for (const id of ["trending", "editor", "hidden", "world"]) {
    assert.ok(view.categoryLists[id].length <= 6, `${id} must respect Tuesday accumulation (6)`);
    assert.ok(view.categoryLists[id].every((w) => assignWorkCategories(w)[0] === id));
  }
  // Categories are mutually exclusive: no work appears in two discovery categories
  const seen = new Set();
  for (const id of ["trending", "editor", "hidden", "world"]) {
    for (const w of view.categoryPools[id]) {
      assert.equal(seen.has(w.id), false, `work ${w.id} appears in multiple categories`);
      seen.add(w.id);
    }
  }
  // Special: Tuesday = 6 + 6 = 12 max; with only 1 work + 1 article available both are kept
  assert.ok(view.specialProjects.length > 0 && view.specialProjects.length <= 12);
  assert.ok(view.specialProjects.some((x) => x.kind === "work" && x.data.title === "Film Score"));
  assert.ok(view.specialProjects.some((x) => x.kind === "article"));
  // Archive accumulates all unique works across all categories (12 today + 4 old + 1 score = 17)
  assert.equal(view.archive.length, 17);
  assert.equal(new Set(view.archive.map((w) => w.id)).size, 17);
});

test("weekly cycle + daily accumulation: 3/day per category, Sunday skipped, max 18/week, reset next Monday", () => {
  const works = [];
  const mkCats = (prefix, n, overrides) => {
    for (let i = 0; i < n; i++) {
      works.push(sampleWork({
        artist: `${prefix} Artist ${i}`, title: `${prefix} Work ${i}`, themes: [],
        firstSeen: TODAY, addedAt: TODAY, ...overrides,
      }));
    }
  };
  mkCats("Editor", 20, { editorialPick: true, review: true, sources: [{ source: "pitchfork", url: "e", publishedAt: `${TODAY}T00:00:00Z` }] });
  mkCats("Hidden", 12, { editorialPick: false, review: true, sources: [{ source: "pitchfork", url: "h", publishedAt: `${TODAY}T00:00:00Z` }] });
  mkCats("Trend", 20, {
    editorialPick: false, review: false,
    sources: [
      { source: "pitchfork", url: "t1", publishedAt: `${TODAY}T00:00:00Z` },
      { source: "quietus", url: "t2", publishedAt: `${TODAY}T00:00:00Z` },
    ],
  });
  mkCats("World", 9, { editorialPick: false, review: true, autoTags: ["World"], sources: [{ source: "pitchfork", url: "w", publishedAt: `${TODAY}T00:00:00Z` }] });
  mkCats("Special", 16, { editorialPick: false, review: true, workType: "live", sources: [{ source: "stereogum", url: "s", publishedAt: `${TODAY}T00:00:00Z` }] });
  const specials = Array.from({ length: 40 }, (_, i) => ({
    id: `art-${i}`, source: "pitchfork", title: `Special Topic ${i}`,
    publishedAt: `2026-12-${String(28 - (i % 20)).padStart(2, "0")}T00:00:00Z`, autoTags: ["Ambient"],
  }));
  // Mon 2026-12-21 … Sun 2026-12-27 (same week), then next Mon/Tue
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"];
  const perDay = days.map((today) => buildMusicWallView({ works, specials, preferences: {}, today }));
  const countOf = (v, id) => v.categoryLists[id].map((w) => w.id);

  // Monday 3 → Tue 6 → Wed 9 → Thu 12 → Fri 15 → Sat 18; Sunday adds nothing (stays 18)
  assert.deepEqual(perDay.map((v) => countOf(v, "editor").length), [3, 6, 9, 12, 15, 18, 18]);
  assert.deepEqual(perDay.map((v) => countOf(v, "trending").length), [3, 6, 9, 12, 15, 18, 18]);
  // Pool smaller than the weekly cap stops once all available works are accumulated
  assert.deepEqual(perDay.map((v) => countOf(v, "hidden").length), [3, 6, 9, 12, 12, 12, 12]);
  assert.deepEqual(perDay.map((v) => countOf(v, "world").length), [3, 6, 9, 9, 9, 9, 9]);
  for (const id of ["trending", "editor", "hidden", "world"]) {
    // Daily accumulation: each day keeps all previous days' works as a prefix
    for (let d = 1; d < 5; d++) {
      const prev = countOf(perDay[d - 1], id);
      const cur = countOf(perDay[d], id);
      if (cur.length > prev.length) assert.deepEqual(cur.slice(0, prev.length), prev, `${id} day ${d} keeps earlier works`);
    }
    // Sunday equals Saturday (no new additions)
    assert.deepEqual(countOf(perDay[6], id), countOf(perDay[5], id), `${id} Sunday should stay at Saturday's list`);
    // Mon–Sat are all distinct while the pool supports growth
    const growthDays = perDay.slice(0, 6).filter((v, i, arr) => i === 0 || countOf(v, id).length > countOf(arr[i - 1], id).length);
    const sets = growthDays.map((v) => countOf(v, id).join(","));
    assert.equal(new Set(sets).size, sets.length, `${id} each accumulating day differs`);
    // Every category list stays within the 18/week cap and only contains its own category
    for (const v of perDay) {
      const list = v.categoryLists[id];
      assert.ok(list.length <= 18);
      assert.equal(new Set(list.map((w) => w.id)).size, list.length, `${id} has no duplicates`);
      assert.ok(list.every((w) => assignWorkCategories(w)[0] === id));
    }
  }
  // Next Monday resets to 3 works from a rotated weekly batch (different from last Monday)
  const nextMon = buildMusicWallView({ works, specials, preferences: {}, today: "2026-12-28" });
  const nextTue = buildMusicWallView({ works, specials, preferences: {}, today: "2026-12-29" });
  assert.equal(nextMon.categoryLists.editor.length, 3);
  assert.equal(nextTue.categoryLists.editor.length, 6);
  assert.notDeepEqual(countOf(nextMon, "editor"), countOf(perDay[0], "editor"));
  assert.notDeepEqual(countOf(nextMon, "editor").concat(countOf(nextTue, "editor").slice(3)), countOf(perDay[0], "editor"));
  // Daily Picks remain 6 and unaffected by accumulation
  for (const v of [...perDay, nextMon, nextTue]) assert.equal(v.dailyPicks.length, 6);

  // Special Projects: 6/day accumulation → 6, 12, 18, 24, 30, 36, 36 (Sunday skip), 2 works + 4 articles/day
  const spKeyList = (v) => v.specialProjects.map((x) => `${x.kind}:${x.data.id}`);
  assert.deepEqual(perDay.map((v) => v.specialProjects.length), [6, 12, 18, 24, 30, 36, 36]);
  for (let d = 1; d < 7; d++) {
    const prev = spKeyList(perDay[d - 1]);
    const cur = spKeyList(perDay[d]);
    assert.deepEqual(cur.slice(0, prev.length), prev, `special day ${d} is cumulative`);
  }
  for (let d = 1; d < 6; d++) {
    const prev = perDay[d - 1].specialProjects;
    const delta = perDay[d].specialProjects.slice(prev.length);
    assert.equal(delta.length, 6, "each Mon–Sat adds 6 special items");
    assert.equal(delta.filter((x) => x.kind === "work").length, 2, "2 new special works per day");
    assert.equal(delta.filter((x) => x.kind === "article").length, 4, "4 new topic articles per day");
  }
  const spIds = (v) => v.specialProjects.map((x) => x.kind + ":" + x.data.id).join(",");
  assert.equal(spIds(perDay[6]), spIds(perDay[5]), "special Sunday stays at Saturday's list");
  assert.equal(new Set(perDay.slice(0, 6).map(spIds)).size, 6, "each special day differs");
  assert.equal(new Set(perDay[5].specialProjects.map((x) => x.data.id)).size, 36, "36 unique items in a full week");
  // Next week special resets to 6 items with a rotated batch
  assert.equal(nextMon.specialProjects.length, 6);
  assert.equal(nextTue.specialProjects.length, 12);
  assert.notDeepEqual(spIds(nextMon), spIds(perDay[0]));
});

test("daily music picks: 4 discovery works + 1 special work + 1 topic article (pinned priority & fallbacks)", () => {
  const works = [];
  for (let i = 0; i < 8; i++) {
    works.push(sampleWork({
      artist: `Core ${i}`, title: `Core ${i}`, editorialPick: true, review: true, themes: [],
      sources: [{ source: "pitchfork", url: `c${i}`, publishedAt: `${TODAY}T00:00:00Z` }],
    }));
  }
  for (let i = 0; i < 3; i++) {
    works.push(sampleWork({
      artist: `Spec ${i}`, title: `Spec ${i}`, workType: "soundtrack", themes: ["film"],
      editorialPick: false, review: true,
      sources: [{ source: "quietus", url: `s${i}`, publishedAt: `${TODAY}T00:00:00Z` }],
    }));
  }
  const pinnedSpec = sampleWork({
    artist: "Pinned", title: "Pinned Live", workType: "live", themes: [],
    editorialPick: false, review: true, pinned: true,
    sources: [{ source: "stereogum", url: "pin", publishedAt: `${TODAY}T00:00:00Z` }],
  });
  works.push(pinnedSpec);
  const specials = Array.from({ length: 5 }, (_, i) => ({
    id: `art-${i}`, source: "pitchfork", title: `Topic ${i}`,
    publishedAt: `2026-12-${20 - i}T00:00:00Z`, excerpt: "topic excerpt",
  }));
  const view = buildMusicWallView({ works, specials, preferences: {}, today: TODAY });
  assert.equal(view.dailyPicks.length, 6);
  const core = view.dailyPicks.filter((i) => i.kind === "work" && i.category !== "special");
  const special = view.dailyPicks.filter((i) => i.category === "special");
  const articles = view.dailyPicks.filter((i) => i.kind === "article");
  assert.equal(core.length, 4);
  assert.ok(core.every((i) => !isSpecialWork(i.data)));
  assert.equal(special.length, 1);
  assert.equal(special[0].data.title, "Pinned Live", "pinned special work is prioritized");
  assert.equal(articles.length, 1);
  assert.equal(articles[0].category, "article");
  assert.ok(articles[0].data.title.startsWith("Topic"));
  assert.equal(new Set(view.dailyPicks.map((i) => `${i.kind}:${i.data.id || i.data.title}`)).size, 6);
  // No topic articles → fills the slot from works so total stays 6
  const viewNoArticles = buildMusicWallView({ works, specials: [], preferences: {}, today: TODAY });
  assert.equal(viewNoArticles.dailyPicks.length, 6);
  assert.ok(viewNoArticles.dailyPicks.every((i) => i.kind === "work"));
  // No special works → 4 core + 1 special-topic article + 1 extra core
  const coreOnly = works.filter((w) => !isSpecialWork(w));
  const viewNoSpecialWorks = buildMusicWallView({ works: coreOnly, specials, preferences: {}, today: TODAY });
  assert.equal(viewNoSpecialWorks.dailyPicks.length, 6);
  assert.equal(viewNoSpecialWorks.dailyPicks.filter((i) => i.kind === "article").length, 1);
  assert.equal(viewNoSpecialWorks.dailyPicks.filter((i) => i.kind === "work").length, 5);
});

test("weekMeta & selectWeeklyAccumulated edge cases", () => {
  const tue = weekMeta("2026-12-22");
  assert.equal(tue.dow, 1);
  assert.equal(tue.activeDays, 2);
  const sun = weekMeta("2026-12-27");
  assert.equal(sun.dow, 6);
  assert.equal(sun.activeDays, 6, "Sunday adds nothing, keeps Saturday total");
  const monNext = weekMeta("2026-12-28");
  assert.equal(monNext.activeDays, 1);
  assert.equal(monNext.weekIndex, tue.weekIndex + 1);
  assert.equal(monNext.weekStart, "2026-12-28");
  assert.equal(tue.weekStart, "2026-12-21");
  // Small pool: accumulation stops when the pool is exhausted and never duplicates
  const small = ["a", "b", "c", "d", "e"];
  assert.deepEqual(selectWeeklyAccumulated(small, "x", "2026-12-21", 3, 18), small.slice(0, 3));
  const tueList = selectWeeklyAccumulated(small, "x", "2026-12-22", 3, 18);
  assert.equal(tueList.length, 5);
  assert.equal(new Set(tueList).size, 5);
  // Large pool: capped at 18/week; Sunday equals Saturday; empty pool returns []
  const large = Array.from({ length: 30 }, (_, i) => i);
  const sat = selectWeeklyAccumulated(large, "y", "2026-12-26", 3, 18);
  const sunday = selectWeeklyAccumulated(large, "y", "2026-12-27", 3, 18);
  assert.equal(sat.length, 18);
  assert.deepEqual(sunday, sat);
  assert.deepEqual(selectWeeklyAccumulated([], "z", TODAY, 3, 18), []);
});

test("Blow 吹音乐: release coverage becomes a work; listicles/concert news do not", () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[粗大Band釋出新歌〈抱歉我不是那麼完美〉宣布1/8推出EP《別把 I 留到明天》]]></title>
    <link>https://blow.streetvoice.com/92419/</link>
    <pubDate>Mon, 22 Dec 2026 09:00:00 +0800</pubDate>
    <category><![CDATA[新聞]]></category>
    <category><![CDATA[新歌]]></category>
    <category><![CDATA[粗大Band]]></category>
    <description><![CDATA[人氣搖滾樂團粗大Band 宣布將推出首張 EP。 閱讀全文 "粗大Band釋出新歌]]></description>
    <content:encoded><![CDATA[<p>人氣搖滾樂團粗大Band 將推出概念 EP《別把 I 留到明天》。</p><img src="https://blow.streetvoice.com/wp-content/uploads/cover.jpg" />]]></content:encoded>
  </item></channel></rss>`;
  const [it] = parseRss(xml);
  assert.equal(it.image, "https://blow.streetvoice.com/wp-content/uploads/cover.jpg", "hero image falls back to content:encoded");
  const c = classifyItem("blow", it, "All", TODAY);
  assert.ok(!/閱讀全文/.test(c.article.excerpt), "truncated-snippet suffix is removed from the excerpt");
  assert.equal(c.kind, "work");
  assert.equal(c.work.artist, "粗大Band");
  assert.equal(c.work.title, "別把 I 留到明天");
  assert.equal(c.work.workType, "ep");
  assert.equal(c.work.editorialPick, true);
  assert.deepEqual(assignWorkCategories(c.work), ["world"], "Chinese-language Blow release belongs to 环球音乐");
  assert.ok(c.work.autoTags.includes("Rock"), "Chinese genre keyword 搖滾 inferred");
  assert.deepEqual(c.work.themes, [], "article body mention of 音樂節 must not make the release special");

  // Cross-artist single with 〈song〉 title
  assert.deepEqual(parseBlowRelease("Niki the Unicorn與創作歌手林靜翬共同打造跨國單曲〈My Story〉MV同步上線", ["新聞", "新歌", "Niki the Unicorn", "林靜翬"]),
    { artist: "Niki the Unicorn & 林靜翬", title: "My Story", workType: "single" });
  // Cover-list article with 〈songs〉 but no release verb → not a work
  assert.equal(parseBlowRelease("「滾石撞樂隊2」迎來最終章 傻子與白痴挑戰劉若英〈後來〉、巨大的轟鳴演繹竇唯〈噢！乖〉", ["新聞", "新歌", "傻子與白痴"]), null);

  const tour = classifyItem("blow", {
    title: "田馥甄《要去什麼地方》小巨蛋演唱會最終場落幕 宣布籌辦簽唱會",
    link: "https://blow.streetvoice.com/92398/",
    pubDate: "Mon, 22 Dec 2026 08:00:00 +0800",
    categories: ["新聞", "音樂節｜現場", "田馥甄"],
    description: "田馥甄以領隊身分首度帶團出發。",
  }, "All", TODAY);
  assert.equal(tour.kind, "news", "concert/festival news stays archived news, not a 特别企划 article");

  const feature = classifyItem("blow", {
    title: "「滾石撞樂隊2」迎來最終章 傻子與白痴挑戰劉若英〈後來〉",
    link: "https://blow.streetvoice.com/92425/",
    pubDate: "Mon, 22 Dec 2026 07:00:00 +0800",
    categories: ["新聞", "新歌", "傻子與白痴"],
    description: "滾石唱片時隔四年推出升級版企劃。",
  }, "All", TODAY);
  assert.equal(feature.kind, "special");
});

test("Modern Jazz Today: WP REST album mapping, title parsing, jazz tags and work type", () => {
  const album = {
    id: 9022,
    date: "2026-12-06T21:49:33",
    date_gmt: "2026-12-06T21:49:33",
    link: "https://modernjazztoday.com/album/fifth-quadrant-eric-alexander/",
    title: { rendered: "Fifth Quadrant, Eric Alexander" },
    excerpt: { rendered: "<p>Featured Release Tenor saxophonist Eric Alexander brings a new quartet together on Fifth Quadrant.</p>" },
    content: { rendered: "<p>Recorded at Smoke Jazz Club, using the acoustic quartet and Afro Blue references.</p>" },
    _embedded: { "wp:featuredmedia": [{ source_url: "https://modernjazztoday.com/wp-content/uploads/cover.png" }] },
  };
  const item = mjtAlbumToItem(album);
  assert.equal(item.pubDate, "2026-12-06T21:49:33Z");
  assert.equal(item.image, "https://modernjazztoday.com/wp-content/uploads/cover.png");
  const c = classifyItem("modernjazztoday", item, "Featured Release", TODAY);
  assert.equal(c.kind, "work");
  assert.equal(c.work.artist, "Eric Alexander");
  assert.equal(c.work.title, "Fifth Quadrant");
  assert.equal(c.work.workType, "album");
  assert.equal(c.work.editorialPick, true);
  assert.equal(c.work.review, true);
  assert.deepEqual(c.work.autoTags, ["Jazz"], "only title+excerpt are used, so club/acoustic/Afro Blue do not add tags");
  assert.deepEqual(assignWorkCategories(c.work), ["editor"]);
  assert.equal(c.work.cover, "https://modernjazztoday.com/wp-content/uploads/cover.png");

  const live = classifyItem("modernjazztoday", mjtAlbumToItem({
    id: 8907, date: "2026-10-19T12:42:09", date_gmt: "2026-10-19T12:42:09",
    link: "https://modernjazztoday.com/album/supernova/",
    title: { rendered: "Supernova – Live at Alte Oper Frankfurt, Jakob Manz" },
    excerpt: { rendered: "<p>Featured Release Jakob Manz — Supernova – Live at Alte Oper Frankfurt Album Overview</p>" },
    content: { rendered: "<p>Recorded before an audience of 2,600.</p>" },
  }), "Featured Release", TODAY);
  assert.equal(live.work.title, "Supernova – Live at Alte Oper Frankfurt");
  assert.equal(live.work.artist, "Jakob Manz");
  assert.equal(live.work.workType, "live");
  assert.deepEqual(assignWorkCategories(live.work), [], "live albums belong only to 特别企划");

  const snd = classifyItem("modernjazztoday", mjtAlbumToItem({
    id: 9045, date: "2026-12-14T21:16:14", date_gmt: "2026-12-14T21:16:14",
    link: "https://modernjazztoday.com/album/snoopy/",
    title: { rendered: "Snoopy Presents: 12 Days of Snoopy (Original Apple TV Soundtrack)" },
    excerpt: { rendered: "<p>Featured Release Snoopy Presents: 12 Days of Snoopy (Original Apple TV Soundtrack) Featuring John Legend — “Get Ready”</p>" },
    content: { rendered: "<p>Jazz has been part of the musical identity.</p>" },
  }), "Featured Release", TODAY);
  assert.equal(snd.work.title, "Snoopy Presents: 12 Days of Snoopy (Original Apple TV Soundtrack)");
  assert.equal(snd.work.artist, "John Legend");
  assert.equal(snd.work.workType, "soundtrack");
  assert.equal(parseMjtTitle("The Same River, Steven Feifke").artist, "Steven Feifke");
});

test("Apple Music charts: filtering, genre mapping, EP titles and trending category", () => {
  const json = { feed: { results: [
    { name: "NITROUS", artistName: "Don Toliver", releaseDate: "2026-12-04", url: "https://music.apple.com/us/album/x/1", artworkUrl100: "https://is1.mzstatic.com/a/100x100bb.jpg", genres: [{ name: "Hip-Hop/Rap" }, { name: "Music" }] },
    { name: "是名王菲 - EP", artistName: "王菲", releaseDate: "2026-12-15", url: "https://music.apple.com/cn/album/y/2", artworkUrl100: "https://is1.mzstatic.com/b/100x100bb.jpg", genres: [{ name: "音乐" }, { name: "国际流行" }] },
    { name: "范特西", artistName: "周杰伦", releaseDate: "2001-09-14", url: "https://music.apple.com/cn/album/z/3", artworkUrl100: "https://is1.mzstatic.com/c/100x100bb.jpg", genres: [{ name: "华语流行" }] },
    { name: "RAPSTAR 2026", artistName: "Various Artists", releaseDate: "2026-12-20", url: "https://music.apple.com/jp/album/v/4", artworkUrl100: "", genres: [{ name: "ヒップホップ／ラップ" }] },
    { name: "A Charlie Brown Christmas (Original 1965 TV Soundtrack)", artistName: "Vince Guaraldi Trio", releaseDate: "1965-12-09", url: "https://music.apple.com/us/album/c/5", artworkUrl100: "", genres: [{ name: "Soundtrack" }] },
  ] } };
  const items = appleChartToItems(json, "US", TODAY);
  assert.equal(items.length, 2, "Various Artists and >3-year-old catalog entries are filtered out");
  assert.equal(items[0].rank, 1);
  assert.deepEqual(appleGenreTags(["Hip-Hop/Rap", "Music"]), ["Hip-Hop"]);
  assert.deepEqual(appleGenreTags(["華語流行樂"]), ["Pop"]);
  assert.deepEqual(appleGenreTags(["ヒップホップ／ラップ", "ミュージック"]), ["Hip-Hop"]);

  const first = classifyItem("applemusic", items[0], "All", TODAY);
  assert.equal(first.kind, "work");
  assert.equal(first.work.title, "NITROUS");
  assert.equal(first.work.artist, "Don Toliver");
  assert.equal(first.work.autoTags[0], "Hip-Hop");
  assert.equal(first.work.releaseDate, "2026-12-04");
  assert.equal(first.work.year, "2026");
  assert.equal(first.work.cover, "https://is1.mzstatic.com/a/600x600bb.jpg");
  assert.equal(first.work.editorialPick, false);
  assert.equal(first.work.review, false);
  assert.equal(first.work.sources[0].sourceName, "Apple Music");
  assert.equal(first.work.sources[0].sourceCategory, "Most-Played Albums · US #1");
  assert.deepEqual(assignWorkCategories(first.work), ["trending"], "chart entries are a trending signal");

  const ep = classifyItem("applemusic", items[1], "All", TODAY);
  assert.equal(ep.work.title, "是名王菲");
  assert.equal(ep.work.artist, "王菲");
  assert.equal(ep.work.workType, "ep");
  assert.equal(ep.work.autoTags[0], "Pop");
  assert.deepEqual(assignWorkCategories(ep.work), ["world"], "Chinese EP belongs to 环球音乐 (CJK signal)");

  // Region dedup key ignores the " - EP"/" - Single" suffix
  assert.equal(appleChartKey({ artist: "王菲", title: "是名王菲 - EP" }), appleChartKey({ artist: "王菲", title: "是名王菲" }));
  // A soundtrack chart entry stays a special work (not trending)
  const snd = classifyItem("applemusic", {
    title: "Original Motion Picture Soundtrack", artist: "Composer X", releaseDate: "2026-11-01",
    categories: ["Soundtrack"], image: "", region: "US", rank: 3, link: "https://music.apple.com/us/album/s/9",
    description: "Apple Music US Most-Played Albums #3", pubDate: `${TODAY}T00:00:00.000Z`,
  }, "All", TODAY);
  assert.equal(snd.work.workType, "soundtrack");
  assert.deepEqual(assignWorkCategories(snd.work), []);

  // CJK genre inference
  const tags = inferGenres("後搖滾樂團 實驗迷幻 電子");
  assert.ok(tags.includes("Rock") && tags.includes("Experimental") && tags.includes("Psychedelic") && tags.includes("Electronic"));
});

test("music detail platform links: Bandcamp search + region-aware Apple Music + direct NetEase entities", () => {
  const q = "粗大Band 別把 I 留到明天";
  const web = `https://bandcamp.com/search?q=${encodeURIComponent(q)}`;
  const desktop = buildPlatformLink("bandcamp", q, { platform: "desktop" });
  assert.equal(desktop.web, web);
  assert.equal(desktop.href, web);
  assert.equal(desktop.mode, "desktop");
  const android = buildPlatformLink("bandcamp", q, { platform: "android" });
  assert.ok(android.href.startsWith("intent://bandcamp.com/search?q="));
  assert.ok(android.href.includes("package=com.bandcamp.android"));
  assert.ok(android.href.includes(`S.browser_fallback_url=${encodeURIComponent(web)}`));
  const ios = buildPlatformLink("bandcamp", q, { platform: "ios" });
  assert.equal(ios.mode, "ios-web");
  assert.equal(ios.href, web);

  const aq = "徐佳莹 声音的隐喻";
  const cn = buildPlatformLink("appleMusic", aq, { platform: "desktop", storefront: "cn" });
  assert.equal(cn.web, `https://music.apple.com/cn/search?term=${encodeURIComponent(aq)}`);
  const tw = buildPlatformLink("appleMusic", aq, { platform: "desktop", storefront: "tw" });
  assert.equal(tw.web, `https://music.apple.com/tw/search?term=${encodeURIComponent(aq)}`);
  // Bandcamp direct album link (resolved) replaces the challenged search page.
  const bcDirect = "https://pen-pals.bandcamp.com/album/penp4ls";
  const bcDesktop = buildPlatformLink("bandcamp", q, { platform: "desktop", directUrl: bcDirect });
  assert.equal(bcDesktop.web, bcDirect);
  assert.equal(bcDesktop.href, bcDirect);
  const bcAndroid = buildPlatformLink("bandcamp", q, { platform: "android", directUrl: bcDirect });
  assert.ok(bcAndroid.href.startsWith("intent://pen-pals.bandcamp.com/album/penp4ls#Intent;"));
  assert.ok(bcAndroid.href.includes("package=com.bandcamp.android"));
  const bcFallback = buildPlatformLink("bandcamp", q, { platform: "desktop" });
  assert.equal(bcFallback.web, web);

  const direct = "https://music.apple.com/tw/album/x/6835774178";
  const appleMobile = buildPlatformLink("appleMusic", aq, { platform: "android", directUrl: direct });
  assert.ok(appleMobile.href.startsWith("intent://music.apple.com/tw/album/x/6835774178#Intent;"));
  assert.ok(appleMobile.href.includes("package=com.apple.android.music"));

  // Region-aware Apple link: same global album id served under visitor's storefront;
  // unavailable in that storefront → null (caller falls back to local search, not homepage).
  const appleMapped = {
    storefront: "tw", albumUrl: "https://music.apple.com/tw/album/x/6835774178",
    storefronts: {
      cn: { albumUrl: "https://music.apple.com/cn/album/x/6835774178" },
      tw: { albumUrl: "https://music.apple.com/tw/album/x/6835774178" },
      hk: null, jp: null, us: null,
    },
  };
  assert.equal(pickAppleMusicUrl(appleMapped, { storefront: "cn" }), "https://music.apple.com/cn/album/x/6835774178");
  assert.equal(pickAppleMusicUrl(appleMapped, { storefront: "tw" }), "https://music.apple.com/tw/album/x/6835774178");
  assert.equal(pickAppleMusicUrl(appleMapped, { storefront: "us" }), null);
  const fallbackSearch = buildPlatformLink("appleMusic", aq, { platform: "desktop", storefront: "us", directUrl: pickAppleMusicUrl(appleMapped, { storefront: "us" }) || undefined });
  assert.equal(fallbackSearch.web, `https://music.apple.com/us/search?term=${encodeURIComponent(aq)}`);
  // Same storefront without a storefronts map still uses the direct URL; other regions do not.
  const legacy = { storefront: "tw", albumUrl: "https://music.apple.com/tw/album/x/6835774178" };
  assert.equal(pickAppleMusicUrl(legacy, { storefront: "tw" }), "https://music.apple.com/tw/album/x/6835774178");
  assert.equal(pickAppleMusicUrl(legacy, { storefront: "cn" }), null);

  const neUrl = "https://music.163.com/album?id=413468783";
  const neDesktop = buildPlatformLink("netease", aq, { platform: "desktop", directUrl: neUrl, entityType: "album", entityId: "413468783" });
  assert.equal(neDesktop.web, neUrl);
  const neAndroid = buildPlatformLink("netease", aq, { platform: "android", directUrl: neUrl, entityType: "album", entityId: "413468783" });
  assert.ok(neAndroid.href.startsWith("intent://album/413468783#Intent;scheme=orpheus;package=com.netease.cloudmusic;"));
  assert.ok(neAndroid.href.includes(`S.browser_fallback_url=${encodeURIComponent(neUrl)}`));
  const neIOS = buildPlatformLink("netease", aq, { platform: "ios", directUrl: neUrl, entityType: "album", entityId: "413468783" });
  assert.equal(neIOS.mode, "ios-scheme");
  assert.equal(neIOS.href, "orpheus://album/413468783");
  assert.equal(neIOS.web, neUrl);
});

test("resolver matching: Bandcamp album/track strict artist+title + safe URL", () => {
  const work = { artist: "Justice", title: "Grand Theft Auto VI: Original Score", workType: "soundtrack" };
  const hit = pickBandcampMatch(work, [
    { type: "a", name: "Wrong Album", band_name: "Other Artist", item_url_path: "https://other.bandcamp.com/album/wrong" },
    { type: "a", name: "Grand Theft Auto VI: Original Score by Justice", band_name: "Justice, Grand Theft Auto VI", item_url_path: "https://etjusticepourtous.bandcamp.com/album/grand-theft-auto-vi-original-score-by-justice" },
  ], "album");
  assert.equal(hit.item_url_path, "https://etjusticepourtous.bandcamp.com/album/grand-theft-auto-vi-original-score-by-justice");
  // Reject a title-only match from a different artist / non-bandcamp URL.
  assert.equal(pickBandcampMatch(work, [
    { type: "a", name: "Grand Theft Auto VI: Original Score", band_name: "Random Cover Band", item_url_path: "https://random.bandcamp.com/album/x" },
  ], "album"), null);
  assert.equal(pickBandcampMatch(work, [
    { type: "a", name: "Grand Theft Auto VI: Original Score", band_name: "Justice", item_url_path: "https://evil.example/album/x" },
  ], "album"), null);
  // Artist custom domain is accepted only when item_url_root confirms it (Rosetta case).
  const custom = pickBandcampMatch({ artist: "Rosetta", title: "Temporal Lapse" }, [
    { type: "a", name: "Temporal Lapse", band_name: "Rosetta", item_url_root: "https://rosettaband.com", item_url_path: "https://rosettaband.com/album/temporal-lapse-3" },
  ], "album");
  assert.equal(custom.item_url_path, "https://rosettaband.com/album/temporal-lapse-3");
  assert.equal(pickBandcampMatch({ artist: "Rosetta", title: "Temporal Lapse" }, [
    { type: "a", name: "Temporal Lapse", band_name: "Rosetta", item_url_root: "https://other.example", item_url_path: "https://rosettaband.com/album/temporal-lapse-3" },
  ], "album"), null);
  // Track fallback can match the release album name.
  const tr = pickBandcampMatch({ artist: "On Fillmore", title: "Inferno" }, [
    { type: "t", name: "Inferno", band_name: "On Fillmore", album_name: "Inferno", item_url_path: "https://onfillmore.bandcamp.com/track/inferno" },
  ], "track");
  assert.equal(tr.item_url_path, "https://onfillmore.bandcamp.com/track/inferno");
});

test("resolver matching: Apple Music album/track/preview and NetEase entity picks", () => {
  assert.deepEqual(parseAppleMusicUrl("https://music.apple.com/tw/album/%E8%81%B2%E9%9F%B3%E7%9A%84%E9%9A%B1%E5%96%BB/6835774178?i=1"), { storefront: "tw", albumId: "6835774178" });
  assert.equal(parseAppleMusicUrl("https://example.com/x"), null);
  const work = { artist: "徐佳瑩", title: "聲音的隱喻", workType: "album", sources: [{ source: "applemusic", url: "https://music.apple.com/cn/album/x/6835775124" }] };
  const albumHit = pickAppleAlbum(work, [
    { wrapperType: "collection", collectionName: "Unrelated", artistName: "Someone Else", collectionId: 1 },
    { wrapperType: "collection", collectionName: "聲音的隱喻", artistName: "徐佳瑩", collectionId: 6835774178, collectionViewUrl: "https://music.apple.com/tw/album/x/6835774178?uo=4" },
  ]);
  assert.equal(albumHit.collectionId, 6835774178);
  const trackHit = pickAppleTrackFromSearch({ artist: "サニーデイ・サービス", title: "東京" }, [
    { wrapperType: "track", trackName: "東京", collectionName: "東京", artistName: "サニーデイ・サービス", collectionId: 6797420142, collectionViewUrl: "https://music.apple.com/jp/album/x/6797420142?uo=4", previewUrl: "https://audio.example/p.m4a" },
  ]);
  assert.equal(trackHit.collectionId, 6797420142);
  const preview = pickApplePreviewTrack(work, [
    { wrapperType: "collection", collectionName: "聲音的隱喻" },
    { wrapperType: "track", trackName: "燕子", previewUrl: "https://audio.example/a.m4a" },
    { wrapperType: "track", trackName: "聲音的隱喻", previewUrl: "https://audio.example/b.m4a" },
  ]);
  assert.equal(preview.previewUrl, "https://audio.example/b.m4a");
  assert.equal(appleStorefrontOrder({ artist: "王菲", title: "是名王菲", sources: [] })[0], "tw");
  assert.equal(appleStorefrontOrder({ artist: "Don Toliver", title: "NITROUS", sources: [] })[0], "us");

  const neAlbum = pickNeteaseMatch({ artist: "徐佳莹", title: "声音的隐喻" }, {
    result: { albums: [{ id: 413468783, name: "声音的隐喻", artist: { name: "徐佳莹" } }] },
  }, "album");
  assert.equal(neAlbum.kind, "album");
  assert.equal(neAlbum.id, "413468783");
  assert.equal(neAlbum.url, "https://music.163.com/album?id=413468783");
  const neSong = pickNeteaseMatch({ artist: "周杰伦", title: "晴天" }, {
    result: { songs: [{ id: 186016, name: "晴天", artists: [{ name: "周杰伦" }], album: { id: 18905, name: "叶惠美" } }] },
  }, "song");
  assert.equal(neSong.kind, "song");
  assert.equal(neSong.url, "https://music.163.com/song?id=186016");
  assert.equal(pickNeteaseMatch({ artist: "A", title: "B" }, { result: { albums: [] } }, "album"), null);
});

test("cross-script and alias duplicates merge into one work with all sources", () => {
  // Traditional / simplified Chinese produce the same normalized key & id.
  assert.equal(makeWorkId("徐佳瑩", "聲音的隱喻"), makeWorkId("徐佳莹", "声音的隐喻"));
  assert.equal(appleChartKey({ artist: "徐佳瑩", title: "聲音的隱喻" }), appleChartKey({ artist: "徐佳莹", title: "声音的隐喻" }));
  assert.equal(appleChartKey({ artist: "王菲", title: "是名王菲 - EP" }), appleChartKey({ artist: "王菲", title: "是名王菲" }));

  const mk = ({ id, artist, title, date, source, cat, extra = {} }) => ({
    id, artist, title, workType: "album", releaseDate: date, firstSeen: "2026-12-23", addedAt: "2026-12-23",
    autoTags: ["Pop"], themes: [], sourceTags: [cat],
    sources: [{ source, sourceName: source, sourceCategory: cat, articleTitle: `${title} — ${artist}`, url: `https://${source}/${encodeURIComponent(artist + title)}`, publishedAt: `${date}T00:00:00.000Z` }],
    editorialPick: false, review: false, ...extra,
  });
  const existing = { works: [
    mk({ id: "mw-trad", artist: "徐佳瑩", title: "聲音的隱喻", date: "2026-12-04", source: "applemusic", cat: "Most-Played Albums · TW #3" }),
    mk({ id: makeWorkId("徐佳莹", "声音的隐喻"), artist: "徐佳莹", title: "声音的隐喻", date: "2026-12-04", source: "applemusic", cat: "Most-Played Albums · CN #3" }),
    mk({ id: "mw-hk", artist: "太妍", title: "Unspecial - The 4th Album", date: "2026-11-30", source: "applemusic", cat: "Most-Played Albums · HK #5" }),
    mk({ id: "mw-tw2", artist: "TAEYEON", title: "Unspecial - The 4th Album", date: "2026-11-30", source: "applemusic", cat: "Most-Played Albums · TW #5" }),
    mk({ id: "keep", artist: "Other", title: "Different", date: "2026-12-04", source: "pitchfork", cat: "Album Reviews" }),
  ], specials: [], articles: [] };
  const merged = mergeWallData({ existing, collected: [], today: "2026-12-23" });
  assert.equal(merged.works.length, 3, "two duplicate groups collapsed + unrelated kept");
  const xu = merged.works.find((w) => /声音的隐喻/.test(w.title));
  assert.equal(xu.artist, "徐佳莹", "simplified Chinese record is the canonical display");
  assert.equal(xu.id, makeWorkId("徐佳莹", "声音的隐喻"));
  assert.equal(xu.sources.length, 2);
  assert.deepEqual(new Set(xu.sources.map((s) => s.source)), new Set(["applemusic"]));
  assert.deepEqual(assignWorkCategories(xu), ["world"], "Chinese release belongs to 环球音乐");
  const taeyeon = merged.works.find((w) => /unspecial/i.test(w.title));
  assert.equal(taeyeon.artist, "太妍");
  assert.equal(taeyeon.sources.length, 2);
  assert.deepEqual(assignWorkCategories(taeyeon), ["world"]);
  const rerun = mergeWallData({ existing: { ...existing, works: merged.works }, collected: [], today: "2026-12-24" });
  assert.equal(rerun.works.length, 3);
  for (const re of [/声音的隐喻/, /unspecial/i]) {
    const hits = rerun.works.filter((w) => re.test(w.title));
    assert.equal(hits.length, 1, `${re} appears once only`);
    assert.deepEqual(assignWorkCategories(hits[0]), ["world"]);
  }
});



test("discovery daily accumulation: 3/day is an upper bound, never padded from other categories", () => {
  const mk = (artist, title, extra = {}) => sampleWork({
    artist, title, autoTags: ["Rock"], themes: [], editorialPick: false, review: false,
    sources: [{ source: "applemusic", sourceCategory: "Most-Played Albums · US #1", url: `https://x/${title}`, publishedAt: "2026-12-20" }],
    ...extra,
  });
  // Only 2 eligible world works (deliberately fewer than 3/day): Wednesday still shows 2.
  const tinyWorld = [
    mk("周杰伦", "叶惠美"),
    mk("宇多田ヒカル", "Fantôme"),
  ];
  assert.equal(buildCategoryDailyList("world", tinyWorld, {}, "2026-12-21").length, 2, "Monday shows only the 2 available works");
  assert.equal(buildCategoryDailyList("world", tinyWorld, {}, "2026-12-23").length, 2, "no padding to 3/day or 9 by Wednesday");
  // 4 eligible trending works (non-CJK, US chart): Mon +3, Tue +1 → 4 and stays 4 (≤3 new/day).
  const trending = [
    mk("Artist A", "One"), mk("Artist B", "Two"), mk("Artist C", "Three"), mk("Artist D", "Four"),
  ];
  assert.equal(buildCategoryDailyList("trending", trending, {}, "2026-12-21").length, 3);
  assert.equal(buildCategoryDailyList("trending", trending, {}, "2026-12-22").length, 4);
  assert.equal(buildCategoryDailyList("trending", trending, {}, "2026-12-23").length, 4, "pool exhausted → no forced refill");
  // Categories stay mutually exclusive and never borrow works from another category.
  const list = buildCategoryDailyList("trending", trending, {}, "2026-12-23");
  assert.ok(list.every((w) => assignWorkCategories(w)[0] === "trending"));
});
