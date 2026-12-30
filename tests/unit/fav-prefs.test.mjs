import test from "node:test";
import assert from "node:assert/strict";
import { mergeGroupOpen } from "../../src/utils/favPrefs.js";
import { FAV_GROUPS } from "../../src/utils/favoriteGroups.js";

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
