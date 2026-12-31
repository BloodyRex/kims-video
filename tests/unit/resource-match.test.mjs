import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRelease,
  matchCandidate,
  rankCandidates,
  qualityScore,
  infoHashOf,
  extractSeasons,
  extractReleaseYear,
  extractCandidateTitles,
  buildQueryVariants,
  alternateQueries,
  fallbackQueries,
  normalizeMatchText,
  diskOfUrl,
  normalizeDisk,
  normalizeLink,
  originPenalty,
  isBlockedOrigin,
} from "../../scripts/resource-match.mjs";

const GB = 1024 ** 3;

/* 真实网关返回样本（2026-12-30 实测，原样保留） */
const NAME_DUNE_REMUX =
  "沙丘2[HDR+杜比视界双版本][国英多音轨+简繁英双语特效字幕].Dune.Part.Two.2024.V2.BluRay.Remux.UHD.2160p.Atmos.TrueHD7.1-DreamHD 64.42GB";
const NAME_DUNE_RAW =
  "2200.沙丘2.Dune.Part.Two.2024.UHD.BluRay.2160p.HEVC.Atmos.TrueHD7.1-4KSJ-【DIY简繁双语字幕+BDJ菜单修改】【杜比视界】【蓝光原盘BDMV 78.68 GB 】";
const NAME_BB_S01 =
  "绝命毒师 第一季[全7集][简繁英字幕].Breaking.Bad.S01.2008.NF.WEB-DL.2160p.HEVC.DDP-Xiaomi 35.52GB";
const NAME_GOT_S01_NOYEAR =
  "0356.权力的游戏 第一季4k Game.of.Thrones.S01.2160p.BluRay.HEVC.TrueHD.7.1.[4ksj.com]";
const NAME_GOOD_FRIENDS =
  "快乐老友记 第二季[全16集][国语配音中文字幕].Friends.S02.2023.2160p.WEB-DL.H265.AAC-LelveTV 100.71GB";
const NAME_BLOOMING2 =
  "一路繁花2[第01-03集][国语配音中文字幕].The.Blooming.Journey.S02.2025.2160p.WEB-DL.H265.AAC-ColorTV 4.41GB";
const NAME_GRAN_TURISMO =
  "1908.GT赛车：极速狂飙.Gran.Turismo.2023.UHD.Blu-ray.2160p.HEVC.Atmos.TrueHD.7.1-[DIY双语字幕][BDJ菜单修改]-4K世界[4ksj.com]";
const NAME_FRIENDS_S07 =
  "[老友记.第七季.全24集]Friends.S07.2000.BluRay.720p.x264.AC3-CMCT[中英字幕16.40G]-18036";
const NAME_1917 = "1917.1917.2019.2160p.BluRay.HEVC.DTS-HD.MA.5.1-XXX";
const NAME_SHOGUN_SINGLE_EP =
  "幕府将军.第一季[HDR杜比视界双版本][第01集][简繁英字幕].2024.2160p.DSNP.WEB-DL.DDP5.1.H265.HDR.DV-ParkTV 7.06GB";
const NAME_SHOGUN_FULL =
  "幕府将军.第一季[全10集][简繁英字幕].Shogun.S01.2024.2160p.DSNP.WEB-DL.DDP5.1.H265.HDR-ParkTV 60.36GB";
const NAME_LONG_SEASON =
  "漫长的季节[全12集][中文字幕].The.Long.Season.2023.WEB-DL.2160p.H265.AAC-Xiaomi 6.27GB";
const NAME_THREE_BODY_DV =
  "三体 第一季[HDR+杜比视界双版本][全8集][国英多音轨+简繁英字幕].2024.2160p.NF.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-LelveTV 34.36GB";
const NAME_ENSUBBED = "流浪地球2.The.Wandering.Earth.II.2023.CHINESE.ENSUBBED.2160p.WEBRip.AAC2.0.x265-HHWEB 6.84GB";

const item = (name, extra = {}) => ({ name, title: extra.title || name, year: extra.year ?? null, resolution: extra.resolution ?? 0, size: 0, magnet: extra.magnet || "", ref: "ref", ...extra });

const movieTarget = (title, titleEn, year) => ({ mediaType: "movie", title, originalTitle: titleEn, titles: [title, titleEn].filter(Boolean), year });
const tvTarget = (title, titleEn, year, season) => ({ mediaType: "tv", title, originalTitle: titleEn, titles: [title, titleEn].filter(Boolean), year, season });

/* ── 解析 ─────────────────────────────────────────────────────────── */

test("parseRelease: 4K REMUX + 杜比视界 + 全景声 + 简繁字幕 + 体积", () => {
  const c = parseRelease(item(NAME_DUNE_REMUX));
  assert.equal(c.res, 2160);
  assert.equal(c.source, "remux");
  assert.equal(c.hdr, "dv");
  assert.equal(c.audio.atmos, true);
  assert.equal(c.audio.truehd, true);
  assert.equal(c.subs, "zh");
  assert.equal(c.rawDisc, false);
  assert.equal(c.year, 2024);
  assert.equal(Math.round(c.sizeBytes / GB), 64);
});

test("parseRelease: 蓝光原盘 BDMV 标记 + 体积写在括号内", () => {
  const c = parseRelease(item(NAME_DUNE_RAW));
  assert.equal(c.rawDisc, true);
  assert.equal(c.source, "bluray");
  assert.equal(c.hdr, "dv");
  assert.equal(c.res, 2160);
  assert.ok(c.sizeBytes / GB > 78 && c.sizeBytes / GB < 79);
  assert.ok(c.titles.some((t) => normalizeMatchText(t) === "沙丘2"));
});

test("parseRelease: 剧集整季包（S01 + 全7集 + 中文字幕）", () => {
  const c = parseRelease(item(NAME_BB_S01));
  assert.equal(c.res, 2160);
  assert.equal(c.source, "webdl");
  assert.equal(c.hdr, null);
  assert.deepEqual(c.seasons, [1]);
  assert.equal(c.fullPack, true);
  assert.equal(c.singleEpisode, false);
  assert.equal(c.seriesShape, true);
  assert.equal(c.episodes, 7);
  assert.equal(c.subs, "zh");
  assert.equal(c.year, 2008);
});

test("parseRelease: 名字里没有年份的 4ksj 资源 → year=null, 季数仍可识别", () => {
  const c = parseRelease(item(NAME_GOT_S01_NOYEAR, { year: null }));
  assert.equal(c.year, null);
  assert.deepEqual(c.seasons, [1]);
  assert.equal(c.res, 2160);
  assert.equal(c.audio.truehd, true);
  assert.equal(c.audio.atmos, false);
});

test("parseRelease: ENSUBBED 只算英文字幕（不算中字）", () => {
  const c = parseRelease(item(NAME_ENSUBBED));
  assert.equal(c.subs, "en");
  assert.equal(c.source, "webrip");
  assert.equal(c.res, 2160);
});

test("extractReleaseYear: 片名里的年份数字不当年份（1917 / Blade Runner 2049）", () => {
  assert.equal(extractReleaseYear(item(NAME_1917, { year: null })), 2019);
  assert.equal(extractReleaseYear(item("Blade.Runner.2049.2017.2160p.BluRay.x265-GRP", { year: null })), 2017);
  assert.equal(extractReleaseYear(item("2001太空漫游.1968.2160p.BluRay.x265-GRP", { year: null })), 1968);
});

test("extractSeasons: S01 / 第一季 / 全3季", () => {
  assert.deepEqual(extractSeasons("Show.S02.2020.2160p.WEB-DL"), [2]);
  assert.deepEqual(extractSeasons("某剧 第三季[全10集]"), [3]);
  assert.deepEqual(extractSeasons("某某 全3季合集"), [1, 2, 3]);
  assert.deepEqual(extractSeasons("沙丘2[国英多音轨].Dune.Part.Two.2024.2160p"), []);
});

test("infoHashOf: hex40 与 base32 都能转成 hex", () => {
  assert.equal(infoHashOf("magnet:?xt=urn:btih:A75B82AD8477187109F80E7D3FEE845923B78D7C"), "a75b82ad8477187109f80e7d3fee845923b78d7c");
  const b32 = "MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U";
  const hex = infoHashOf(`magnet:?xt=urn:btih:${b32}`);
  assert.match(hex, /^[0-9a-f]{40}$/);
  assert.equal(infoHashOf("not-a-magnet"), "");
});

test("extractCandidateTitles: 括号/编号/技术标记清理", () => {
  const ts = extractCandidateTitles({ name: NAME_DUNE_RAW, title: "2200 沙丘2 Dune Part Two" });
  assert.ok(ts.some((t) => normalizeMatchText(t) === "沙丘2"));
  assert.ok(ts.every((t) => !/(2160p|BDMV|4ksj)/i.test(t)));
});

/* ── 匹配闸门 ─────────────────────────────────────────────────────── */

test("match: 电影 沙丘2 2024 命中（精确标题 + 精确年份，tier 5）", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  const c = parseRelease(item(NAME_DUNE_REMUX));
  const m = matchCandidate(t, c);
  assert.equal(m.ok, true);
  assert.equal(m.tier, 5);
});

test("match: 电影 沙丘2 拒绝 1984 版（标题/年份闸门）", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  const c = parseRelease(item("1017.沙丘4k Dune.1984.2160p.BluRay.HEVC.DTS-HD.MA.5.1-TASTED[4ksj.com]"));
  const m = matchCandidate(t, c);
  assert.equal(m.ok, false);
  assert.ok(["title", "year"].includes(m.reason), `unexpected reason ${m.reason}`);
});

test("match: 拒绝「快乐老友记」冒充 Friends（老友记 1994 S1）", () => {
  const t = tvTarget("老友记", "Friends", 1994, 1);
  const c = parseRelease(item(NAME_GOOD_FRIENDS, { year: 2023 }));
  assert.equal(matchCandidate(t, c).ok, false);
});

test("match: 拒绝「一路繁花2」冒充《繁花》", () => {
  const t = tvTarget("繁花", "Blossoms Shanghai", 2023, 1);
  const c = parseRelease(item(NAME_BLOOMING2, { year: 2025 }));
  assert.equal(matchCandidate(t, c).ok, false);
});

test("match: 拒绝「GT赛车：极速狂飙」冒充《狂飙》", () => {
  const t = tvTarget("狂飙", "The Knockout", 2023, 1);
  const c = parseRelease(item(NAME_GRAN_TURISMO, { year: 2023 }));
  assert.equal(matchCandidate(t, c).ok, false);
  const m2 = movieTarget("狂飙", "The Knockout", 2023);
  assert.equal(matchCandidate(m2, c).ok, false);
});

test("match: 老友记 S07 2000 命中 S7（剧集允许候选年份晚于首播年）", () => {
  const t = tvTarget("老友记", "Friends", 1994, 7);
  const c = parseRelease(item(NAME_FRIENDS_S07, { year: 2000 }));
  const m = matchCandidate(t, c);
  assert.equal(m.ok, true);
  assert.equal(m.seasonMatched, true);
  assert.equal(m.tier, 4);
});

test("match: 剧集候选年份早于首播年 → 淘汰", () => {
  const t = tvTarget("老友记", "Friends", 1994, 1);
  const c = parseRelease(item("老友记 第一季[全24集][中文字幕].Friends.1988.1080p.WEB-DL", { year: 1988 }));
  assert.equal(matchCandidate(t, c).ok, false);
  assert.equal(matchCandidate(t, c).reason, "year");
});

test("match: 中文名冲突闸门（英文名对上但中文名是另一部 → 拒）", () => {
  const t = tvTarget("老友记", "Friends", 1994, 2);
  const c = parseRelease(item(NAME_GOOD_FRIENDS, { year: 2023 }));
  const m = matchCandidate(t, c);
  assert.equal(m.ok, false);
  assert.ok(["cjk-mismatch", "title", "season"].includes(m.reason));
});

test("match: 中文名带噪词不误杀（某片 国语中字 仍算同一部）", () => {
  const t = movieTarget("流浪地球2", "The Wandering Earth II", 2023);
  const c = parseRelease(item("流浪地球2 国语中字.The.Wandering.Earth.II.2023.2160p.WEB-DL.x265-GRP"));
  assert.equal(matchCandidate(t, c).ok, true);
});

test("match: 当前季没有资源时，其它季候选标记 otherSeason", () => {
  const t = tvTarget("怪奇物语", "Stranger Things", 2016, 5);
  const c = parseRelease(item("怪奇物语 第一季[全8集][简繁英字幕].Stranger.Things.S01.2016.NF.WEB-DL.2160p.HEVC.HDR.DDP-Xiaomi 54.39GB"));
  const m = matchCandidate(t, c);
  assert.equal(m.ok, false);
  assert.equal(m.reason, "season");
  assert.equal(m.otherSeason, true);
});

test("match: 剧集单集散集被拒（幕府将军 第01集）", () => {
  const t = tvTarget("幕府将军", "Shogun", 2024, 1);
  assert.equal(matchCandidate(t, parseRelease(item(NAME_SHOGUN_SINGLE_EP))).ok, false);
});

test("match: 剧集整季包通过（幕府将军 全10集）", () => {
  const t = tvTarget("幕府将军", "Shogun", 2024, 1);
  const m = matchCandidate(t, parseRelease(item(NAME_SHOGUN_FULL)));
  assert.equal(m.ok, true);
  assert.equal(m.tier, 5);
});

test("match: 没有 Sxx 标记但有「全12集」的国产剧可通过（漫长的季节）", () => {
  const t = tvTarget("漫长的季节", "The Long Season", 2023, 1);
  const m = matchCandidate(t, parseRelease(item(NAME_LONG_SEASON)));
  assert.equal(m.ok, true);
});

test("match: 电影目标拒绝整季包名字", () => {
  const t = movieTarget("权力的游戏", "Game of Thrones", 2011);
  assert.equal(matchCandidate(t, parseRelease(item(NAME_GOT_S01_NOYEAR))).reason, "series-name");
});

test("match: 三体 第一季 2024（NF 版）命中", () => {
  const t = tvTarget("三体", "3 Body Problem", 2024, 1);
  const m = matchCandidate(t, parseRelease(item(NAME_THREE_BODY_DV)));
  assert.equal(m.ok, true);
  assert.equal(m.tier, 5);
});

test("match: 数字片名 1917 (2019) 命中", () => {
  const t = movieTarget("1917", "1917", 2019);
  const m = matchCandidate(t, parseRelease(item(NAME_1917, { year: null })));
  assert.equal(m.ok, true);
});

/* ── 排序 ─────────────────────────────────────────────────────────── */

test("rankCandidates: 匹配档位主导，同档内按画质排序，同 info_hash 去重", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  const items = [
    item(NAME_DUNE_RAW, { magnet: "magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
    item(NAME_DUNE_REMUX, { magnet: "magnet:?xt=urn:btih:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" }),
    item(NAME_DUNE_REMUX, { magnet: "magnet:?xt=urn:btih:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" }), // 重复
    item("1017.沙丘4k Dune.1984.2160p.BluRay.HEVC.DTS-HD.MA.5.1-TASTED[4ksj.com]", { magnet: "magnet:?xt=urn:btih:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC" }),
  ];
  const r = rankCandidates(t, items);
  assert.equal(r.items.length, 2, "重复 info_hash 应合并、1984 版应被拒");
  assert.ok(r.items[0].name.includes("Remux"), "REMUX + 杜比视界 + 全景声 + 中字应排第一");
  assert.equal(r.items[0].source, "remux");
  assert.equal(r.items[1].rawDisc, true);
  assert.equal(r.stats.raw, 4);
  assert.equal(r.stats.matched, 2);
});

test("qualityScore: RAW 原盘扣分、中文字幕加分、仅英文字幕扣分", () => {
  const base = item("某片 Some.Movie.2024.2160p.BluRay.x265.DTS-HD.MA.5.1-GRP", {});
  const withZh = parseRelease(item("某片[中文字幕].Some.Movie.2024.2160p.BluRay.x265.DTS-HD.MA.5.1-GRP"));
  const enOnly = parseRelease(item("Some.Movie.2024.2160p.WEBRip.AAC2.0.x265 ENSUBBED"));
  const raw = parseRelease(item("某片 Some.Movie.2024.2160p.BluRay.BDMV 原盘"));
  assert.ok(qualityScore(withZh) > qualityScore(parseRelease(base)));
  assert.ok(qualityScore(enOnly) < qualityScore(parseRelease(base)));
  assert.ok(qualityScore(raw) < qualityScore(parseRelease(item("某片 Some.Movie.2024.2160p.BluRay.x265-GRP"))));
});

test("rankCandidates: 其它季候选单列，不与本季混在一起", () => {
  const t = tvTarget("怪奇物语", "Stranger Things", 2016, 5);
  const items = [
    item("怪奇物语 第一季[全8集][简繁英字幕].Stranger.Things.S01.2016.NF.WEB-DL.2160p.HEVC.HDR.DDP-Xiaomi 54.39GB"),
    item("0179.怪奇物语 第一季.4K.Stranger.Things.S01.2160p.BluRay.HEVC.DD5.1-SUPER[4ksj.com]"),
  ];
  const r = rankCandidates(t, items);
  assert.equal(r.items.length, 0);
  assert.equal(r.otherSeason.length, 2);
  assert.deepEqual(r.otherSeason[0].seasons, [1]);
});

test("rankCandidates: 整季包（全8集）排在分段包（第01-04集）前面", () => {
  const t = tvTarget("怪奇物语", "Stranger Things", 2016, 5);
  const items = [
    item("怪奇物语.第五季[第01-04集][简繁英字幕].Stranger.Things.S05.2016.2160p.NF.WEB-DL.DDP5.1.Atmos.HDR.H.265-ColorTV 30GB", { magnet: "magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
    item("怪奇物语.第五季[全8集][简繁英字幕].Stranger.Things.S05.2016.2160p.NF.WEB-DL.DDP5.1.Atmos.HDR.H.265-ColorTV 60GB", { magnet: "magnet:?xt=urn:btih:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" }),
  ];
  const r = rankCandidates(t, items);
  assert.equal(r.items.length, 2);
  assert.ok(r.items[0].name.includes("[全8集]"), "整季包应排第一");
  const partial = parseRelease(item("怪奇物语.第五季[第01-04集][简繁英字幕].Stranger.Things.S05.2016.2160p.NF.WEB-DL.DDP5.1.Atmos.HDR.H.265-ColorTV 30GB"));
  assert.equal(partial.partialPack, true);
  assert.equal(partial.singleEpisode, false);
});

/* ── 查询词 ───────────────────────────────────────────────────────── */

test("buildQueryVariants: 中文名 + 原名（最多 2 个）", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  t.titles = ["沙丘2", "Dune: Part Two", "沙丘：第二部", "Dune Part Two"];
  assert.deepEqual(buildQueryVariants(t), ["沙丘2", "Dune: Part Two"]);
});

test("alternateQueries: 别名（区名/台名）+ 其它英文别名，去重已用查询", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  t.titles = ["沙丘2", "Dune: Part Two", "沙丘：第二部", "Dune Part Two"];
  assert.deepEqual(alternateQueries(t, ["沙丘2", "Dune: Part Two"]), ["沙丘：第二部", "Dune Part Two"]);
});

test("fallbackQueries: 冒号前半 + 去空格写法 + 剧集第N季", () => {
  const q1 = fallbackQueries(tvTarget("蜘蛛侠：纵横宇宙", "Spider-Man: Across the Spider-Verse", 2023, 0), ["蜘蛛侠：纵横宇宙", "Spider-Man: Across the Spider-Verse"]);
  assert.ok(q1.includes("蜘蛛侠"), JSON.stringify(q1));
  assert.ok(q1.includes("Spider-Man"), JSON.stringify(q1));
  assert.ok(q1.length <= 4);
  const q2 = fallbackQueries(tvTarget("三体", "3 Body Problem", 2024, 1), ["三体", "3 Body Problem"]);
  assert.ok(q2.includes("三体 第一季"), JSON.stringify(q2));
  // "沙丘 2" → "沙丘2"（网关按空格分词，中文+数字带空格会丢主片源）
  const q3 = fallbackQueries(movieTarget("沙丘 2", "", 2024), ["沙丘 2"]);
  assert.ok(q3.includes("沙丘2"), JSON.stringify(q3));
});

test("match: 省略副标题的片源可匹配（利刃出鞘2：抽丝剥茧 → 索引写 利刃出鞘2）", () => {
  const t = movieTarget("利刃出鞘2：抽丝剥茧", "Glass Onion: A Knives Out Mystery", 2022);
  const c = parseRelease(item("利刃出鞘2[杜比视界版本][简繁英字幕].Glass.Onion.A.Knives.Out.Mystery.2022.2160p.NF.WEB-DL.DDP.5.1.Atmos.DV.H.265-GRP 20GB"));
  const m = matchCandidate(t, c);
  assert.equal(m.ok, true);
  assert.equal(m.tier, 3); // 弱标题匹配，靠年份坐实
});

test("match: 短前缀不误配（沙丘 → 沙丘2 需要年份，年份不符仍拒）", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  const c = parseRelease(item("1017.沙丘4k Dune.1984.2160p.BluRay.HEVC.DTS-HD.MA.5.1-TASTED[4ksj.com]"));
  assert.equal(matchCandidate(t, c).ok, false);
});

/* ── PanSou（网盘链接）候选：link / pwd / disk / provider ───────────── */

test("parseRelease: PanSou note（emoji 开头 + 网盘链接 + 提取码）标签与链路字段", () => {
  const c = parseRelease({
    name: "🍿🎬肖申克的救赎The Shawshank Redemption 1994 4K.UHD.BluRay.REMUX.DoVi.P8.HDR.DTS-HD.MA.5.1 54.33GB",
    link: "https://pan.quark.cn/s/a6c298d95541",
    disk: "quark",
    pwd: "ss88",
    provider: "pansou",
    datetime: "2026-12-28T09:36:59Z",
    source: "tg:leoziyuan",
  });
  assert.equal(c.provider, "pansou");
  assert.equal(c.disk, "quark");
  assert.equal(c.pwd, "ss88");
  assert.equal(c.link, "https://pan.quark.cn/s/a6c298d95541");
  assert.equal(c.magnet, "");
  assert.equal(c.res, 2160);
  assert.equal(c.source, "remux");
  assert.equal(c.hdr, "dv");
  assert.ok(Math.abs(c.sizeBytes / 1024 ** 3 - 54.33) < 0.05);
  const m = matchCandidate({ mediaType: "movie", titles: ["肖申克的救赎"], year: 1994 }, c);
  assert.equal(m.ok, true);
  assert.equal(m.tier, 5);
});

test("parseRelease: PanSou note 以 emoji 开头的中文片名也能切出（领衔 emoji 剥离）", () => {
  const c = parseRelease({
    name: "🎬 肖申克的救赎 (1994) ✨4K 💎REMUX 🔶HDR10 60.92 GB",
    link: "https://115cdn.com/s/swfptyp3zrk?password=t58d",
    disk: "115",
    pwd: "t58d",
    provider: "pansou",
  });
  assert.equal(c.disk, "115");
  assert.equal(c.res, 2160);
  assert.ok(c.titles.includes("肖申克的救赎"), `titles=${JSON.stringify(c.titles)}`);
  const m = matchCandidate({ mediaType: "movie", titles: ["肖申克的救赎"], year: 1994 }, c);
  assert.equal(m.ok, true);
});

test("diskOfUrl / normalizeDisk / normalizeLink", () => {
  assert.equal(diskOfUrl("https://pan.quark.cn/s/abc"), "quark");
  assert.equal(diskOfUrl("https://pan.baidu.com/s/1abc?pwd=1234"), "baidu");
  assert.equal(diskOfUrl("https://www.alipan.com/s/xyz"), "aliyun");
  assert.equal(diskOfUrl("https://115cdn.com/s/swf"), "115");
  assert.equal(diskOfUrl("magnet:?xt=urn:btih:" + "a".repeat(40)), "magnet");
  assert.equal(diskOfUrl("ed2k://|file|a.mkv|100|" + "B".repeat(32) + "|/"), "ed2k");
  assert.equal(diskOfUrl("https://example.com/page"), "others");
  assert.equal(normalizeDisk("others", "https://pan.quark.cn/s/abc"), "quark");
  assert.equal(normalizeLink("https://pan.quark.cn/s/abc?pwd=1234"), normalizeLink("https://pan.quark.cn/s/abc"));
  assert.ok(normalizeLink("magnet:?xt=urn:btih:" + "a".repeat(40)).startsWith("ih:"));
  assert.equal(normalizeLink("ed2k://|file|a.mkv|100|" + "B".repeat(32) + "|/"), "ed2k:" + "b".repeat(32));
});

test("rankCandidates: 双来源合并去重（同磁力 / 同网盘链接只留一条）并带 provider 标识", () => {
  const target = { mediaType: "movie", titles: ["沙丘2", "Dune: Part Two"], year: 2024 };
  const ih = "a".repeat(40);
  const shared = {
    name: "沙丘2.Dune.Part.Two.2024.2160p.BluRay.REMUX.DoVi.Atmos.TrueHD7.1-DreamHD 64.36GB",
    magnet: `magnet:?xt=urn:btih:${ih}`,
  };
  const out = rankCandidates(target, [
    { ...shared, provider: "cue" },
    { ...shared, provider: "pansou", link: `magnet:?xt=urn:btih:${ih}`, disk: "magnet" },
    {
      name: "沙丘2 (2024) 4K UHD REMUX 中字",
      link: "https://pan.quark.cn/s/abc?pwd=1111",
      pwd: "1111",
      disk: "quark",
      provider: "pansou",
    },
    {
      name: "沙丘2 (2024) 4K UHD REMUX 中字（换个提取码）",
      link: "https://pan.quark.cn/s/abc?pwd=2222",
      pwd: "2222",
      disk: "quark",
      provider: "pansou",
    },
  ]);
  const all = out.items;
  // 同磁力合并成 1 条，同网盘链接（不同提取码）合并成 1 条
  assert.equal(all.filter((x) => x.magnet).length, 1);
  assert.equal(all.filter((x) => x.link && !x.magnet).length, 1);
  const cloud = all.find((x) => x.link && !x.magnet);
  assert.equal(cloud.disk, "quark");
  assert.ok(cloud.pwd === "1111" || cloud.pwd === "2222");
  assert.equal(cloud.provider, "pansou");
  // 同磁力同一 info_hash 合并后只剩一条（谁留下由并列规则决定：同分同体积时 PanSou 优先）
  assert.ok(["cue", "pansou"].includes(all.find((x) => x.magnet).provider));
  // id 必须唯一
  assert.equal(new Set(all.map((x) => x.id)).size, all.length);
});


/* ── 来源质量反馈闭环（A） ────────────────────────────────────────── */

test("originPenalty: 样本 <3 不降权；失效率 >25% 线性升到 45 上限", () => {
  assert.equal(originPenalty(null), 0);
  assert.equal(originPenalty({}), 0);
  assert.equal(originPenalty({ ok: 0, bad: 2 }), 0, "样本 <3 不降权");
  assert.equal(originPenalty({ ok: 10, bad: 0 }), 0);
  assert.equal(originPenalty({ ok: 3, bad: 1 }), 0, "失效率 25% 不降权");
  assert.equal(originPenalty({ ok: 2, bad: 8 }), 33, "(0.8-0.25)*60=33");
  assert.equal(originPenalty({ ok: 0, bad: 100 }), 45, "上限 45");
  assert.equal(originPenalty({ ok: 1, bad: 9, unknown: 50 }), 39, "unknown 不参与计算");
});

test("isBlockedOrigin: 坏链 ≥8 且失效率 ≥85% 且样本 ≥10 才屏蔽", () => {
  assert.equal(isBlockedOrigin(null), false);
  assert.equal(isBlockedOrigin({ ok: 0, bad: 8 }), false, "样本 8 <10");
  assert.equal(isBlockedOrigin({ ok: 2, bad: 8 }), false, "失效率 80% <85%");
  assert.equal(isBlockedOrigin({ ok: 0, bad: 10 }), true);
  assert.equal(isBlockedOrigin({ ok: 1, bad: 9 }), true);
  assert.equal(isBlockedOrigin({ ok: 3, bad: 10 }), false, "失效率 76.9%");
});

test("rankCandidates originStats: 高失效率来源同档降权（仅用 originStats 时仍跨档比较不受影响）", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  const GOOD = "沙丘2.Dune.Part.Two.2024.BluRay.REMUX.DoVi.Atmos.TrueHD7.1-AAA 64.42GB";
  const BAD = "沙丘2[中文字幕].Dune.Part.Two.2024.BluRay.REMUX.DoVi.Atmos.TrueHD7.1-BBB 64.42GB";
  const items = [
    { ...item(BAD, { magnet: "magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }), source: "plugin:bad" },
    { ...item(GOOD, { magnet: "magnet:?xt=urn:btih:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" }), source: "plugin:good" },
  ];
  // 无来源统计：带中文字幕的 BAD 分更高，排第一
  const plain = rankCandidates(t, items);
  assert.ok(plain.items[0].name.includes("中文字幕"), "默认排序：中字 REMUX 第一");
  // 带来源统计：plugin:bad 8 坏 2 好（失效率 80%，未到屏蔽线）→ 扣 33 分，降到 GOOD 之后
  const withStats = rankCandidates(t, items, { originStats: { "plugin:bad": { ok: 2, bad: 8 } } });
  assert.ok(withStats.items[0].name.includes("AAA"), "降权后无中字 GOOD 排第一");
  assert.ok(withStats.items[1].name.includes("中文字幕"));
  assert.equal(withStats.stats.blocked, 0);
  // 样本不足（2 条）→ 不降权，顺序不变
  const small = rankCandidates(t, items, { originStats: { "plugin:bad": { ok: 0, bad: 2 } } });
  assert.ok(small.items[0].name.includes("中文字幕"));
});

test("rankCandidates originStats: 达阈值来源被屏蔽剔除，并计入 stats.blocked / rejected.origin_blocked", () => {
  const t = movieTarget("沙丘2", "Dune: Part Two", 2024);
  const items = [
    { ...item("沙丘2.Dune.Part.Two.2024.2160p.BluRay.REMUX.DoVi.Atmos.TrueHD7.1-AAA 64.42GB", { magnet: "magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }), source: "plugin:dead" },
    { ...item("沙丘2.Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.H265-ZZZ 12GB", { magnet: "magnet:?xt=urn:btih:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" }), source: "plugin:alive" },
  ];
  const r = rankCandidates(t, items, { originStats: { "plugin:dead": { ok: 0, bad: 10 } } });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].origin, "plugin:alive");
  assert.equal(r.stats.blocked, 1);
  assert.equal(r.stats.rejected.origin_blocked, 1);
  // 其它 origin / 没有 origin 的候选不受影响
  const r2 = rankCandidates(t, items, { originStats: { "plugin:other": { ok: 0, bad: 10 } } });
  assert.equal(r2.items.length, 2);
  assert.equal(r2.stats.blocked, 0);
});
