import test from "node:test";
import assert from "node:assert/strict";
import { mergeGroupOpen } from "../../src/utils/favPrefs.js";
import { FAV_GROUPS, groupFavorites, sortFavoritesByTime, favoriteTimeKey } from "../../src/utils/favoriteGroups.js";

test("mergeGroupOpen: 无保存记录时 6 个分类默认全部展开", () => {
  const m = mergeGroupOpen(null);
  assert.equal(Object.keys(m).length, FAV_GROUPS.length);
  for (const g of FAV_GROUPS) assert.equal(m[g.key], true);
});

test("mergeGroupOpen: 保存的折叠状态优先，缺失/非法值回退默认展开", () => {
  const m = mergeGroupOpen({ "want-movie": false, "like-tv": false, "want-tv": "nope", bogus: false });
  assert.equal(m["want-movie"], false);
  assert.equal(m["like-tv"], false);
  assert.equal(m["want-tv"], true);
  assert.equal(m["like-movie"], true);
  assert.equal("bogus" in m, false);
});

test("sortFavoritesByTime: 按上映时间倒序（对齐电影墙），无日期沉底按收藏时间倒序", () => {
  const list = [
    { id: "a", releaseDate: "2026-05-01", addedAt: 1 },
    { id: "b", releaseDate: "2026-12-01", addedAt: 2 },
    { id: "c", addedAt: 3 }, // 无日期 → 沉底
    { id: "d", year: "2026", addedAt: 4 }, // 只有年份 → 2026-01-01
    { id: "e", releaseDate: "2027-01-10", addedAt: 5 },
    { id: "f", addedAt: 9 }, // 无日期，收藏更晚 → 排在 c 前
  ];
  assert.deepEqual(sortFavoritesByTime(list).map((x) => x.id), ["e", "b", "a", "d", "f", "c"]);
  assert.equal(favoriteTimeKey({ year: "2026" }), "2026-01-01");
  assert.equal(favoriteTimeKey({ latestAirDate: "2026-12-29" }), "2026-12-29");
  assert.equal(favoriteTimeKey({}), "");
});

test("groupFavorites: 组内按时间倒序，不改动入参顺序", () => {
  const favs = [
    { id: "1", type: "movie", status: "like", releaseDate: "2025-01-01", addedAt: 10 },
    { id: "2", type: "movie", status: "like", releaseDate: "2026-08-01", addedAt: 20 },
    { id: "3", type: "movie", status: "want", year: "2024", addedAt: 30 },
    { id: "4", type: "album", status: "want", addedAt: 40 },
  ];
  const before = favs.map((f) => f.id);
  const g = groupFavorites(favs);
  assert.deepEqual(g["like-movie"].map((f) => f.id), ["2", "1"]);
  assert.deepEqual(g["want-movie"].map((f) => f.id), ["3"]);
  assert.deepEqual(g["want-music"].map((f) => f.id), ["4"]);
  assert.deepEqual(favs.map((f) => f.id), before);
});
