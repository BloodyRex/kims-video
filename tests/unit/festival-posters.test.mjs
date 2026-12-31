import test from "node:test";
import assert from "node:assert/strict";
import { normFilmTitle, posterKey, lookupFilmPoster, withFilmPosters } from "../../scripts/festivals/posters.mjs";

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
