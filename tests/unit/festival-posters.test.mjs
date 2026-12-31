import test from "node:test";
import assert from "node:assert/strict";
import { normFilmTitle, posterKey, lookupFilmPoster, lookupFilmMeta, withFilmPosters } from "../../scripts/festivals/posters.mjs";

test("normFilmTitle: 去变音/大小写/标点，保留 CJK 与数字", () => {
  assert.equal(normFilmTitle("Amélie: Le Fabuleux Destin"), "amelie le fabuleux destin");
  assert.equal(normFilmTitle("4 Months, 3 Weeks and 2 Days"), "4 months 3 weeks and 2 days");
  assert.equal(normFilmTitle(">1.5°C: Pyropolitics"), "1 5 c pyropolitics");
  assert.equal(normFilmTitle("霸王别姬"), "霸王别姬");
});

test("posterKey / lookupFilmPoster: 片名规范化 + 届次年份", () => {
  const entries = {
    [posterKey("Time Bandits", 2026)]: { found: true, poster: "https://image.tmdb.org/t/p/w342/a.jpg" },
    [posterKey("Missing", 2026)]: { found: false },
  };
  assert.equal(lookupFilmPoster(entries, { title: "time bandits" }, 2026), "https://image.tmdb.org/t/p/w342/a.jpg");
  assert.equal(lookupFilmPoster(entries, { title: "Missing" }, 2026), null);
  assert.equal(lookupFilmPoster(entries, { title: "Time Bandits" }, 2025), null);
  assert.equal(lookupFilmPoster(entries, null, 2026), null);
});

test("withFilmPosters: 只给命中的影片追加 poster，不改原 store", () => {
  const store = {
    slug: "demo-2026",
    edition: { year: 2026 },
    films: [
      { id: "f1", title: "Time Bandits" },
      { id: "f2", title: "No Poster" },
    ],
  };
  const entries = { [posterKey("Time Bandits", 2026)]: { found: true, poster: "p.jpg" } };
  const out = withFilmPosters(store, entries);
  assert.equal(out.films[0].poster, "p.jpg");
  assert.equal("poster" in out.films[1], false);
  assert.equal("poster" in store.films[0], false, "原 store 不被修改");
  assert.equal(out.slug, store.slug);
});

test("withFilmPosters: 同步合并 tmdbId / titleEn / year，供本周卡片打开影片详情", () => {
  const store = {
    slug: "demo-2026",
    edition: { year: 2026 },
    films: [
      { id: "f1", title: "Time Bandits", director: "Terry Gilliam" },
      { id: "f2", title: "The Guns" },
    ],
  };
  const entries = {
    [posterKey("Time Bandits", 2026)]: {
      found: true,
      poster: "https://image.tmdb.org/t/p/w342/tb.jpg",
      tmdbId: 185,
      titleEn: "Time Bandits",
      year: "1981",
    },
  };
  const meta = lookupFilmMeta(entries, { title: "Time Bandits" }, 2026);
  assert.equal(meta.tmdbId, 185);
  assert.equal(meta.year, "1981");
  assert.equal(lookupFilmMeta(entries, { title: "The Guns" }, 2026), null);
  const out = withFilmPosters(store, entries);
  assert.equal(out.films[0].tmdbId, 185);
  assert.equal(out.films[0].year, "1981");
  assert.equal("titleEn" in out.films[0], false, "titleEn 与片名相同则不重复写入");
  assert.equal("tmdbId" in out.films[1], false);
});
