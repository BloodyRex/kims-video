import test from "node:test";
import assert from "node:assert/strict";
import { formatSize, resourceTagList, diskLabel } from "../../src/utils/resourceTags.js";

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

test("diskLabel: 网盘/链接类型中英文名，未识别返回空串", () => {
  assert.equal(diskLabel("quark", true), "夸克网盘");
  assert.equal(diskLabel("quark", false), "Quark");
  assert.equal(diskLabel("baidu", true), "百度网盘");
  assert.equal(diskLabel("115", true), "115 网盘");
  assert.equal(diskLabel("aliyun", true), "阿里云盘");
  assert.equal(diskLabel("magnet", true), "磁力链接");
  assert.equal(diskLabel("ed2k", true), "电驴链接");
  assert.equal(diskLabel("unknown-disk", true), "");
  assert.equal(diskLabel("", true), "");
});

test("resourceTagList: 网盘类型 + 来源标识（PanSou / Cue）顺序与文案", () => {
  const item = { disk: "quark", res: 2160, source: "remux", audio: {}, seasons: [], provider: "pansou" };
  assert.deepEqual(
    resourceTagList(item, true).map((t) => t.label),
    ["夸克网盘", "4K", "REMUX", "PanSou"]
  );
  const cueItem = { disk: "magnet", res: 1080, source: "webdl", audio: {}, seasons: [], provider: "cue" };
  assert.deepEqual(
    resourceTagList(cueItem, false).map((t) => t.label),
    ["Magnet", "1080P", "WEB-DL", "Cue"]
  );
  // 没有 provider 的旧缓存条目不显示来源标签
  assert.deepEqual(resourceTagList({ res: 1080, audio: {} }, true).map((t) => t.label), ["1080P"]);
});

test("resourceTagList: stale 旧缓存结果带「上次结果」标签", () => {
  const labels = resourceTagList({ disk: "quark", res: 2160, audio: {}, provider: "pansou", stale: true }, true).map((t) => t.label);
  assert.deepEqual(labels, ["夸克网盘", "4K", "PanSou", "上次结果"]);
  const en = resourceTagList({ provider: "cue", stale: true, audio: {} }, false).map((t) => t.label);
  assert.deepEqual(en, ["Cue", "Stale"]);
});

test("resourceTagList: 链接有效性标签（已验证 / 未确认；unchecked 不显示）", () => {
  const base = { disk: "quark", res: 2160, audio: {}, seasons: [], provider: "pansou" };
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "ok" }, true).map((t) => t.label),
    ["夸克网盘", "已验证", "4K", "PanSou"]
  );
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "unknown" }, false).map((t) => t.label),
    ["Quark", "Unverified", "4K", "PanSou"]
  );
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "unchecked" }, true).map((t) => t.label),
    ["夸克网盘", "4K", "PanSou"]
  );
  // 旧缓存条目（没有 linkState 字段）不显示有效性标签
  assert.deepEqual(resourceTagList(base, true).map((t) => t.label), ["夸克网盘", "4K", "PanSou"]);
  // 失效（bad）由 Worker 剔除，不产生标签；未确认 + 上次结果 同时存在
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "bad" }, true).map((t) => t.key),
    ["disk", "res", "provider"]
  );
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "unknown", stale: true }, true).map((t) => t.label),
    ["夸克网盘", "未确认", "4K", "PanSou", "上次结果"]
  );
});

test("resourceTagList: 链接有效性标签（已验证 / 未确认；unchecked 不显示）", () => {
  const base = { disk: "quark", res: 2160, audio: {}, seasons: [], provider: "pansou" };
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "ok" }, true).map((t) => t.label),
    ["夸克网盘", "已验证", "4K", "PanSou"]
  );
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "unknown" }, false).map((t) => t.label),
    ["Quark", "Unverified", "4K", "PanSou"]
  );
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "unchecked" }, true).map((t) => t.label),
    ["夸克网盘", "4K", "PanSou"]
  );
  // 旧缓存条目（没有 linkState 字段）不显示有效性标签
  assert.deepEqual(resourceTagList(base, true).map((t) => t.label), ["夸克网盘", "4K", "PanSou"]);
  // 失效（bad）由 Worker 剔除，不产生标签；未确认 + 上次结果 同时存在
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "bad" }, true).map((t) => t.key),
    ["disk", "res", "provider"]
  );
  assert.deepEqual(
    resourceTagList({ ...base, linkState: "unknown", stale: true }, true).map((t) => t.label),
    ["夸克网盘", "未确认", "4K", "PanSou", "上次结果"]
  );
});
