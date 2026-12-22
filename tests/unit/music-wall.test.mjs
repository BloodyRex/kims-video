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
} from "../../scripts/music-wall-lib.mjs";
import {
  makeWorkId,
  workKey,
  applyAdminState,
  scoreWork,
  rankWorks,
  selectDailyPicks,
  selectDailyWindow,
  buildMusicWallView,
  preferenceMatch,
  assignWorkCategories,
  workMatchesTheme,
  articleMatchesTheme,
} from "../../src/utils/musicWall.js";
import { convertMusicPick } from "../../scripts/music-wall-lib.mjs";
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
  // Union of multiple signals resolves by priority: trending > world > editor > hidden
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true, autoTags: ["World"] }), ["world"]);
  assert.deepEqual(assignWorkCategories({
    ...base,
    editorialPick: true,
    autoTags: ["World"],
    sources: [{ source: "pitchfork", url: "a" }, { source: "quietus", url: "b" }],
  }), ["trending"]);
  // Special works belong only to 特别企划 (never to a discovery category)
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true, workType: "soundtrack" }), []);
  assert.deepEqual(assignWorkCategories({ ...base, editorialPick: true, autoTags: ["World"], themes: ["film"] }), []);

  // Intelligence picks keep their original category (single bucket, not merged lists)
  const basePick = {
    artist: "Agalloch", title: "Marrow of the Spirit", mbid: "mb-1", recommendationTagId: "trending",
    recommendationTag: "🔥 热门趋势", recommendationTagEn: "Trending Now", releaseDate: "2026-12-04", year: "2026",
    cover: "https://img", tags: ["氛围黑金属"], tagsEn: ["Atmospheric Black Metal"], highlight: "hl", summary: "sum",
    listeners: 100, aiScore: 8.5, country: "XW",
  };
  const pickWork = convertMusicPick(basePick, TODAY);
  assert.equal(pickWork.categories[0], "trending");
  assert.equal(pickWork.mbid, "mb-1");
  assert.equal(pickWork.sources[0].source, "music-picks");
  assert.equal(pickWork.editorialPick, false);
  assert.deepEqual(assignWorkCategories(pickWork), ["trending"]);
  for (const id of ["editor", "hidden", "world"]) {
    const w = convertMusicPick({ ...basePick, title: `Pick ${id}`, recommendationTagId: id, tags: ["Ambient"], tagsEn: [] }, TODAY);
    assert.deepEqual(assignWorkCategories(w), [id]);
    assert.equal(w.editorialPick, id === "editor");
  }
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

test("daily display policy: 6 picks, ≤6 per discovery category, ≤12 special items, archive dedup", () => {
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
  // duplicate id must not duplicate in archive/categories
  works.push({ ...works[0] });
  const specials = [{ id: "sp1", source: "pitchfork", title: "Year in Review", publishedAt: "2026-12-18T00:00:00Z" }];
  const view = buildMusicWallView({ works, specials, preferences: {}, today: TODAY });
  assert.equal(view.dailyPicks.length, MUSIC_WALL_DISPLAY.dailyPicks); // exactly 6
  assert.equal(MUSIC_WALL_DISPLAY.dailyPicks, 6);
  // Each discovery category shows at most 6 works per day; special works are excluded
  for (const id of ["trending", "editor", "hidden", "world"]) {
    assert.ok(view.categoryLists[id].length <= 6, `${id} must be capped at 6 per day`);
    assert.ok(view.categoryLists[id].every((w) => assignWorkCategories(w)[0] === id));
  }
  assert.equal(view.categoryLists.editor.length, 6);
  assert.ok(view.categoryLists.editor.every((w) => w.title.startsWith("Today Work")));
  assert.ok(view.categoryLists.editor.every((w) => w.workType !== "soundtrack"));
  // Categories are mutually exclusive: no work appears in two discovery categories
  const seen = new Set();
  for (const id of ["trending", "editor", "hidden", "world"]) {
    for (const w of view.categoryPools[id]) {
      assert.equal(seen.has(w.id), false, `work ${w.id} appears in multiple categories`);
      seen.add(w.id);
    }
  }
  // Special projects: at most 12 mixed items per day, works stay out of discovery pools
  assert.ok(view.specialProjects.length > 0 && view.specialProjects.length <= 12);
  assert.ok(view.specialProjects.some((x) => x.kind === "work" && x.data.title === "Film Score"));
  assert.ok(view.specialProjects.some((x) => x.kind === "article"));
  // archive accumulates all unique works from all categories (12 today + 4 old + 1 score = 17)
  assert.equal(view.archive.length, 17);
  assert.equal(new Set(view.archive.map((w) => w.id)).size, 17);
});

test("weekly rotation: each day within a week differs, ≤6 per category, special ≤12 and changes daily", () => {
  const works = [];
  const mkCats = (prefix, n, overrides) => {
    for (let i = 0; i < n; i++) {
      works.push(sampleWork({
        artist: `${prefix} Artist ${i}`, title: `${prefix} Work ${i}`, themes: [],
        firstSeen: TODAY, addedAt: TODAY, ...overrides,
      }));
    }
  };
  mkCats("Editor", 14, { editorialPick: true, review: true, sources: [{ source: "pitchfork", url: "e", publishedAt: `${TODAY}T00:00:00Z` }] });
  mkCats("Hidden", 12, { editorialPick: false, review: true, sources: [{ source: "pitchfork", url: "h", publishedAt: `${TODAY}T00:00:00Z` }] });
  mkCats("Trend", 9, {
    editorialPick: false, review: false,
    sources: [
      { source: "pitchfork", url: "t1", publishedAt: `${TODAY}T00:00:00Z` },
      { source: "quietus", url: "t2", publishedAt: `${TODAY}T00:00:00Z` },
    ],
  });
  mkCats("World", 8, { editorialPick: false, review: true, autoTags: ["World"], sources: [{ source: "pitchfork", url: "w", publishedAt: `${TODAY}T00:00:00Z` }] });
  mkCats("Special", 10, { editorialPick: false, review: true, workType: "live", sources: [{ source: "stereogum", url: "s", publishedAt: `${TODAY}T00:00:00Z` }] });
  const specials = Array.from({ length: 20 }, (_, i) => ({
    id: `art-${i}`, source: "pitchfork", title: `Special Topic ${i}`,
    publishedAt: `2026-12-${String(20 - (i % 10)).padStart(2, "0")}T00:00:00Z`, autoTags: ["Ambient"],
  }));
  const days = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"];
  const perDay = days.map((today) => buildMusicWallView({ works, specials, preferences: {}, today }));
  for (const id of ["trending", "editor", "hidden", "world"]) {
    const sets = perDay.map((v) => (v.categoryLists[id] || []).map((w) => w.id).sort().join(","));
    for (const v of perDay) {
      assert.ok((v.categoryLists[id] || []).length <= 6, `${id} daily cap`);
      assert.ok((v.categoryLists[id] || []).length > 0, `${id} has works`);
    }
    // Every day of the same week shows a different set (for pools with > 6 works)
    assert.equal(new Set(sets).size, 7, `${id} should differ each day of the week`);
  }
  const spSets = perDay.map((v) => v.specialProjects.map((x) => x.kind + ":" + x.data.id).sort().join(","));
  for (const v of perDay) {
    assert.ok(v.specialProjects.length <= MUSIC_WALL_DISPLAY.dailySpecialProjects);
    assert.ok(v.specialProjects.some((x) => x.kind === "work"));
    assert.ok(v.specialProjects.some((x) => x.kind === "article"));
  }
  assert.equal(new Set(spSets).size, 7, "special projects should change daily");
  // Weekly reset: the same weekday in the next week gets a different window
  const nextWeek = buildMusicWallView({ works, specials, preferences: {}, today: "2026-12-28" });
  const thisMonday = perDay[0].categoryLists.editor.map((w) => w.id).sort().join(",");
  const nextMonday = nextWeek.categoryLists.editor.map((w) => w.id).sort().join(",");
  assert.notEqual(nextMonday, thisMonday);
  // selectDailyWindow edge cases: small pool shows all items, daily order rotates
  const small = [1, 2, 3];
  assert.equal(selectDailyWindow(small, "x", days[0], 6).length, 3);
  assert.notDeepEqual(selectDailyWindow(small, "x", days[0], 6), selectDailyWindow(small, "x", days[1], 6));
});
