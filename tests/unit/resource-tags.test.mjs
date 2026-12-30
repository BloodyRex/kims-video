import test from "node:test";
import assert from "node:assert/strict";
import { formatSize, resourceTagList } from "../../src/utils/resourceTags.js";

const baseItem = {
  res: 2160,
  source: "remux",
  hdr: "dv",
  audio: { atmos: true, truehd: true, dtshd: false, dts: false, ddp: false, ac3: false, aac: false },
  subs: "zh",
  rawDisc: false,
  sizeBytes: 64 * 1024 ** 3,
  seasons: [],
};

test("resourceTagList: 4K / REMUX / 杜比视界 / 全景声 / 中文字幕", () => {
  const labels = resourceTagList(baseItem, true).map((t) => t.label);
  assert.deepEqual(labels, ["4K", "REMUX", "杜比视界", "全景声", "中文字幕"]);
});

test("resourceTagList: 空字段不出标签（不推断）", () => {
  const labels = resourceTagList({ res: 1080, source: "other", hdr: null, audio: {}, subs: null, rawDisc: false, seasons: [] }, true).map((t) => t.label);
  assert.deepEqual(labels, ["1080P"]);
});

test("resourceTagList: 原盘标记 + 仅英文字幕 + 季标", () => {
  const labels = resourceTagList(
    { res: 2160, source: "bluray", hdr: "hdr", audio: { dtshd: true }, subs: "en", rawDisc: true, seasons: [2], seasonLabel: "S2" },
    true
  ).map((t) => t.label);
  assert.deepEqual(labels, ["4K", "BluRay", "HDR", "DTS-HD", "英文字幕", "原盘镜像", "S2"]);
});

test("formatSize: GB / MB", () => {
  assert.equal(formatSize(64 * 1024 ** 3), "64.0 GB");
  assert.equal(formatSize(4.26 * 1024 ** 3), "4.26 GB");
  assert.equal(formatSize(500 * 1024 ** 2), "500 MB");
  assert.equal(formatSize(0), "");
});
