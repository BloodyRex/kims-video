import test from "node:test";
import assert from "node:assert/strict";
import { detailKindOfTypeLabel, typeQuerySuffix, titlesLikelySame } from "../../src/utils/mediaType.js";

test("detailKindOfTypeLabel: 中文/英文类型标签 → movie/tv", () => {
  assert.equal(detailKindOfTypeLabel("剧集"), "tv");
  assert.equal(detailKindOfTypeLabel("电视剧"), "tv");
  assert.equal(detailKindOfTypeLabel("电影"), "movie");
  assert.equal(detailKindOfTypeLabel("短片"), "movie");
  assert.equal(detailKindOfTypeLabel("TV Series"), "tv");
  assert.equal(detailKindOfTypeLabel("Movie"), "movie");
  assert.equal(detailKindOfTypeLabel(""), "movie");
  assert.equal(detailKindOfTypeLabel(null), "movie");
});

test("typeQuerySuffix: 只有 tv 带 &type=tv", () => {
  assert.equal(typeQuerySuffix("tv"), "&type=tv");
  assert.equal(typeQuerySuffix("movie"), "");
});

test("titlesLikelySame: 同片/省略副标题算同一部，不同片不算", () => {
  assert.equal(titlesLikelySame("无敌少侠", "无敌少侠"), true);
  assert.equal(titlesLikelySame("无敌少侠", "The Music Box Kid"), false);
  assert.equal(titlesLikelySame("利刃出鞘2：抽丝剥茧", "利刃出鞘2"), true);
  assert.equal(titlesLikelySame("鬼作秀万圣特别集", "鬼作秀万圣特别集"), true);
  assert.equal(titlesLikelySame("", "x"), false);
  assert.equal(titlesLikelySame("零异频道", "干涉"), false);
});
