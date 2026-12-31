import test from "node:test";
import assert from "node:assert/strict";
import {
  DOUBAN_MAX_ITEMS,
  isValidDoubanUid,
  doubanWishUrl,
  parseDoubanWishHtml,
} from "../../scripts/douban-wish.mjs";
import {
  parseDoubanLink,
  parseWishText,
  parseWishInput,
  normalizeTitleKey,
  pickBestSuggestion,
  scoreSuggestion,
  buildQueryVariants,
  queryLangFor,
  findBestMatch,
  readAllDoubanWish,
  stripSeasonSuffix,
  buildFavoriteEntry,
  mapLimit,
  doubanLinkId,
  doubanLinkUrl,
  doubanStatusLabel,
  upsertSavedLink,
  removeSavedLink,
  MAX_WISH_ITEMS,
  MAX_SAVED_LINKS,
} from "../../src/utils/doubanWish.js";
import worker from "../../workers/resources.js";

const WISH_HTML = `<!DOCTYPE html><html><head><title>阿北想看的影视</title></head><body>
<h1>阿北想看的影视(23)</h1>
<div class="grid-view">
  <div class="item comment-item" data-cid="1">
    <div class="pic"><a title="暴裂无声" href="https://movie.douban.com/subject/26647117/" class="nbg"><img alt="暴裂无声" src="https://img2.doubanio.com/a.jpg"></a></div>
    <div class="info"><ul>
      <li class="title"><a href="https://movie.douban.com/subject/26647117/"><em>暴裂无声</em> / 恶人 / 寻山</a></li>
      <li class="intro">2017-07-27(FIRST青年影展) / 2018-04-04(中国大陆) / 宋洋</li>
    </ul></div>
  </div>
  <div class="item comment-item" data-cid="2">
    <div class="pic"><a title="Ready Player One" href="https://movie.douban.com/subject/4920389/" class="nbg"><img alt="Ready Player One" src="https://img3.doubanio.com/b.jpg"></a></div>
    <div class="info"><ul>
      <li class="title"><a href="https://movie.douban.com/subject/4920389/"><em>头号玩家 / Ready Player One</em> / 玩家一号</a></li>
      <li class="intro">2018-03-30(中国大陆) / 泰伊·谢里丹</li>
    </ul></div>
  </div>
  <div class="item comment-item" data-cid="3">
    <div class="pic"><a title="相对宇宙 第一季" href="https://movie.douban.com/subject/26474254/" class="nbg"><img alt="相对宇宙 第一季" src="https://img2.doubanio.com/c.jpg"></a></div>
    <div class="info"><ul>
      <li class="title"><a href="https://movie.douban.com/subject/26474254/"><em>相对宇宙 第一季 / Counterpart Season 1</em></a></li>
      <li class="intro">2017-12-10(美国) / J·K·西蒙斯</li>
    </ul></div>
  </div>
</div>
<div class="paginator"><span class="thispage" data-total-page="2">1</span></div>
</body></html>`;

const BASE = "https://api.bloodyrex.xyz";

/* ── 豆瓣 HTML 解析 ─────────────────────────────────────────────── */

test("parseDoubanWishHtml extracts titles, years, covers, total and page count", () => {
  const r = parseDoubanWishHtml(WISH_HTML);
  assert.equal(r.blocked, false);
  assert.equal(r.total, 23);
  assert.equal(r.totalPages, 2);
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.items[0], {
    doubanId: "26647117",
    title: "暴裂无声",
    year: 2017,
    cover: "https://img2.doubanio.com/a.jpg",
    altTitles: ["恶人", "寻山"],
  });
  assert.equal(r.items[1].title, "头号玩家");
  assert.equal(r.items[1].year, 2018);
  // 原名 / 别名都保留，封面 <a title> 也作为别名补入
  assert.deepEqual(r.items[1].altTitles, ["Ready Player One", "玩家一号"]);
  assert.equal(r.items[2].title, "相对宇宙 第一季");
  assert.deepEqual(r.items[2].altTitles, ["Counterpart Season 1"]);
});

test("parseDoubanWishHtml keeps original title and strips region tags from aliases", () => {
  const html = WISH_HTML
    .replace(/title="暴裂无声"/, 'title="Kingsman: The Secret Service"')
    .replace(
      "<em>暴裂无声</em> / 恶人 / 寻山",
      "<em>王牌特工：特工学院 / Kingsman: The Secret Service</em> / 皇家特工：间谍密令(港) / 金牌特务(台)"
    );
  const r = parseDoubanWishHtml(html);
  assert.equal(r.items[0].title, "王牌特工：特工学院");
  assert.deepEqual(r.items[0].altTitles, ["Kingsman: The Secret Service", "皇家特工：间谍密令", "金牌特务"]);
});

test("parseDoubanWishHtml dedupes repeated subject blocks", () => {
  const dupBlock = `<div class="item comment-item" data-cid="4">
    <div class="pic"><a title="暴裂无声" href="https://movie.douban.com/subject/26647117/" class="nbg"><img alt="暴裂无声" src="https://img2.doubanio.com/a.jpg"></a></div>
    <div class="info"><ul><li class="title"><a href="https://movie.douban.com/subject/26647117/"><em>暴裂无声</em></a></li></ul></div>
  </div>`;
  const doubled = WISH_HTML.replace('<div class="paginator">', `${dupBlock}<div class="paginator">`);
  const r = parseDoubanWishHtml(doubled);
  assert.equal(r.items.length, 3);
  assert.equal(r.items.filter((x) => x.doubanId === "26647117").length, 1);
});

test("parseDoubanWishHtml flags captcha / blocked pages", () => {
  const r = parseDoubanWishHtml("<html><body><h1>检测到有异常请求</h1><p>请完成安全验证 captcha</p></body></html>");
  assert.equal(r.blocked, true);
  assert.equal(r.items.length, 0);
});

test("parseDoubanWishHtml treats an empty wishlist as empty, not blocked", () => {
  const r = parseDoubanWishHtml("<html><body><h1>某人想看的影视(0)</h1><div class='grid-view'></div><p>还没有想看</p></body></html>");
  assert.equal(r.empty, true);
  assert.equal(r.total, 0);
  assert.equal(r.items.length, 0);
  assert.equal(r.blocked, false);
});

test("isValidDoubanUid / doubanWishUrl validate and encode inputs", () => {
  assert.equal(isValidDoubanUid("ahbei"), true);
  assert.equal(isValidDoubanUid("1234567"), true);
  assert.equal(isValidDoubanUid("a_b-c.d"), true);
  assert.equal(isValidDoubanUid(""), false);
  assert.equal(isValidDoubanUid("../evil"), false);
  assert.equal(isValidDoubanUid("a b"), false);
  assert.equal(isValidDoubanUid("x".repeat(65)), false);
  const u = doubanWishUrl("ahbei", "wish", 30);
  assert.ok(u.startsWith("https://movie.douban.com/people/ahbei/wish?"));
  assert.ok(u.includes("start=30"));
  assert.ok(u.includes("mode=grid"));
  assert.ok(doubanWishUrl("ahbei", "collect", 0).includes("/collect?"));
  assert.ok(doubanWishUrl("ahbei", "bogus", 0).includes("/wish?"));
});

/* ── 前端输入识别 ───────────────────────────────────────────────── */

test("parseDoubanLink recognises web / mobile / scheme-less wish links", () => {
  assert.deepEqual(parseDoubanLink("https://movie.douban.com/people/ahbei/wish"), { uid: "ahbei", status: "wish" });
  assert.deepEqual(parseDoubanLink("movie.douban.com/people/1234567/collect?start=15"), { uid: "1234567", status: "collect" });
  assert.deepEqual(parseDoubanLink("https://m.douban.com/movie/people/abc_1/do"), { uid: "abc_1", status: "do" });
  assert.deepEqual(parseDoubanLink("分享给你：https://movie.douban.com/people/ahbei/wish?sort=time 快看"), { uid: "ahbei", status: "wish" });
  assert.deepEqual(parseDoubanLink("https://movie.douban.com/people/ahbei/"), { uid: "ahbei", status: "wish" });
  assert.equal(parseDoubanLink("沙丘 2021"), null);
});

test("parseWishText parses one-per-line lists with years, bullets and duplicates", () => {
  const rows = parseWishText(
    [
      "1. 沙丘 (2021)",
      "- 头号玩家 2018",
      "《暴裂无声》",
      "银翼杀手2049",
      "1917 (2019)",
      "沙丘 2021",
      "  ",
      "https://movie.douban.com/people/x/wish",
      "相对宇宙 第一季 / Counterpart Season 1",
    ].join("\n")
  );
  assert.deepEqual(rows, [
    { title: "沙丘", year: 2021 },
    { title: "头号玩家", year: 2018 },
    { title: "暴裂无声", year: null },
    { title: "银翼杀手2049", year: null },
    { title: "1917", year: 2019 },
    { title: "相对宇宙 第一季", year: null, altTitles: ["Counterpart Season 1"] },
  ]);
});

test("parseWishText caps at MAX_WISH_ITEMS", () => {
  const many = Array.from({ length: MAX_WISH_ITEMS + 20 }, (_, i) => `片名${i}`).join("\n");
  assert.equal(parseWishText(many).length, MAX_WISH_ITEMS);
  assert.equal(MAX_WISH_ITEMS, DOUBAN_MAX_ITEMS);
});

test("parseWishInput prefers links, falls back to text, returns null when empty", () => {
  assert.equal(parseWishInput("https://movie.douban.com/people/ahbei/wish").kind, "link");
  assert.equal(parseWishInput("沙丘 2021\n头号玩家").kind, "text");
  assert.equal(parseWishInput("   "), null);
  assert.equal(parseWishInput("https://example.com/foo"), null);
});

/* ── TMDB 匹配与收藏条目 ────────────────────────────────────────── */

const SUGGESTIONS = [
  { title: "沙丘3", year: "2026", tmdbId: 1170608, originalTitle: "Dune: Part Three", type: "电影" },
  { title: "沙丘", year: "2021", tmdbId: 438631, originalTitle: "Dune", type: "电影" },
  { title: "沙丘", year: "1984", tmdbId: 841, originalTitle: "Dune", type: "电影" },
  { title: "甄嬛传", year: "2011", tmdbId: 50878, originalTitle: "甄嬛传", type: "剧集" },
];

test("pickBestSuggestion prefers exact title + matching year", () => {
  assert.equal(pickBestSuggestion({ title: "沙丘", year: 2021 }, SUGGESTIONS).tmdbId, 438631);
  assert.equal(pickBestSuggestion({ title: "沙丘", year: 1984 }, SUGGESTIONS).tmdbId, 841);
  assert.equal(pickBestSuggestion({ title: "甄嬛传", year: 2011 }, SUGGESTIONS).tmdbId, 50878);
  // 英文原名也能命中
  assert.equal(pickBestSuggestion({ title: "Dune", year: 2021 }, SUGGESTIONS).tmdbId, 438631);
});

test("pickBestSuggestion rejects unrelated or badly mismatched titles", () => {
  assert.equal(pickBestSuggestion({ title: "完全无关的片子", year: 2021 }, SUGGESTIONS), null);
  assert.equal(pickBestSuggestion({ title: "沙丘", year: 2001 }, SUGGESTIONS), null);
  assert.equal(pickBestSuggestion({ title: "沙丘", year: 2021 }, []), null);
  assert.equal(normalizeTitleKey("沙丘：第二部"), normalizeTitleKey("沙丘 第二部"));
});

test("buildQueryVariants tries base title and Douban aliases, stripping season suffixes", () => {
  assert.equal(stripSeasonSuffix("相对宇宙 第一季"), "相对宇宙");
  assert.equal(stripSeasonSuffix("House of Cards Season 3"), "House of Cards");
  assert.equal(stripSeasonSuffix("沙丘"), "沙丘");
  const v = buildQueryVariants({ title: "真探 第一季", altTitles: ["True Detective Season 1", "刑警双雄(港)"] });
  assert.deepEqual(v, ["真探 第一季", "真探", "True Detective Season 1", "True Detective", "刑警双雄"]);
  assert.equal(queryLangFor("真探"), "zh");
  assert.equal(queryLangFor("True Detective"), "en");
});

test("scoreSuggestion tolerates season-year gaps for TV entries and prefers TV over movies", () => {
  const entry = { title: "纸牌屋 第三季", year: 2015 };
  const tv = { title: "纸牌屋", year: "2013", tmdbId: 1421, originalTitle: "House of Cards", type: "剧集" };
  const movie = { title: "纸牌屋", year: "2015", tmdbId: 99, originalTitle: "House of Cards", type: "电影" };
  assert.ok(scoreSuggestion(entry, tv) > scoreSuggestion(entry, movie));
  assert.equal(pickBestSuggestion(entry, [movie, tv]).tmdbId, 1421);
  // 非季条目仍按年份严格过滤（差 5 年视为同名不同片）
  assert.equal(pickBestSuggestion({ title: "纸牌屋", year: 2018 }, [tv]), null);
});

test("findBestMatch falls back through aliases and stops at an exact hit", async () => {
  const calls = [];
  const entry = { title: "相对宇宙 第一季", year: 2017, altTitles: ["Counterpart Season 1", "相对世界"] };
  const reply = {
    "相对宇宙 第一季": [],
    "相对宇宙": [{ title: "相对宇宙", year: "2017", tmdbId: 69567, originalTitle: "Counterpart", type: "剧集" }],
    "Counterpart Season 1": [{ title: "相对宇宙", year: "2017", tmdbId: 69567, originalTitle: "Counterpart", type: "剧集" }],
  };
  const best = await findBestMatch(entry, async (q, lang) => {
    calls.push(`${q}|${lang}`);
    return reply[q] || [];
  });
  assert.equal(best.tmdbId, 69567);
  assert.deepEqual(calls, ["相对宇宙 第一季|zh", "相对宇宙|zh"]);
});

test("findBestMatch uses en-US queries for original titles and survives search errors", async () => {
  const calls = [];
  const entry = { title: "黑镜：圣诞特别篇", year: 2014, altTitles: ["Black Mirror: White Christmas"] };
  const best = await findBestMatch(entry, async (q, lang) => {
    calls.push(`${q}|${lang}`);
    if (lang === "zh") throw new Error("boom");
    return [{ title: "Black Mirror: White Christmas", year: "2014", tmdbId: 374430, originalTitle: "Black Mirror: White Christmas", type: "Movie" }];
  });
  assert.equal(best.tmdbId, 374430);
  assert.ok(calls.includes("Black Mirror: White Christmas|en"));
});

test("saved Douban links upsert / dedupe / cap and remove", () => {
  let list = [];
  for (let i = 0; i < MAX_SAVED_LINKS + 2; i += 1) {
    list = upsertSavedLink(list, { uid: `user${i}`, status: "wish" }, 1000 + i);
  }
  assert.equal(list.length, MAX_SAVED_LINKS);
  assert.equal(list[0].uid, `user${MAX_SAVED_LINKS + 1}`);
  // 重复保存同一链接只更新、不新增
  list = upsertSavedLink(list, { uid: "user3", status: "wish" }, 9999);
  assert.equal(list.length, MAX_SAVED_LINKS);
  assert.equal(list[0].uid, "user3");
  assert.equal(list.filter((x) => x.uid === "user3").length, 1);
  // 同一 uid 不同片单类型互不覆盖
  list = upsertSavedLink(list, { uid: "user3", status: "collect" }, 10000);
  assert.equal(list.filter((x) => x.uid === "user3").length, 2);
  list = removeSavedLink(list, doubanLinkId({ uid: "user3", status: "collect" }));
  assert.equal(list.filter((x) => x.uid === "user3" && x.status === "collect").length, 0);
  assert.equal(doubanLinkUrl({ uid: "ahbei", status: "wish" }), "https://movie.douban.com/people/ahbei/wish");
  assert.equal(doubanStatusLabel("collect", true), "看过");
  assert.equal(doubanStatusLabel("do", false), "Watching");
  assert.equal(doubanStatusLabel("wish", true), "想看");
  assert.equal(upsertSavedLink([], { uid: "" }).length, 0);
});

test("buildFavoriteEntry builds a personalStore-compatible favorite", () => {
  const suggestion = SUGGESTIONS[3];
  const entry = buildFavoriteEntry({
    suggestion,
    detail: { title: "甄嬛传", originalTitle: "甄嬛传", year: "2011", poster: "https://image.tmdb.org/t/p/w342/x.jpg", type: "剧集" },
    entry: { title: "甄嬛传", year: 2011 },
  });
  assert.deepEqual(entry, {
    id: "tmdb:50878",
    type: "tv",
    title: "甄嬛传",
    year: "2011",
    poster: "https://image.tmdb.org/t/p/w342/x.jpg",
    source: "kims-video",
    tmdbId: 50878,
  });
  const noDetail = buildFavoriteEntry({ suggestion: SUGGESTIONS[1], detail: null, entry: { title: "沙丘", year: 2021 } });
  assert.equal(noDetail.id, "tmdb:438631");
  assert.equal(noDetail.type, "movie");
  assert.equal(noDetail.title, "沙丘");
  assert.equal(noDetail.poster, undefined);
  assert.equal(buildFavoriteEntry({ suggestion: null, detail: null, entry: { title: "x" } }), null);
});

test("mapLimit keeps order and respects the concurrency limit", async () => {
  let active = 0;
  let peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5 + (n % 3)));
    active -= 1;
    if (n === 4) throw new Error("boom");
    return n * 10;
  });
  assert.deepEqual(out, [10, 20, 30, null, 50, 60, 70]);
  assert.ok(peak <= 3, `peak concurrency ${peak}`);
});

/* ── Worker 端点 /resources/douban/wish ─────────────────────────── */

function installDoubanFetch(reply) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return reply(String(url), options);
  };
  return calls;
}

function freshCache() {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const v = store.get(req.url);
        return v ? new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } }) : undefined;
      },
      async put(req, res) {
        try {
          store.set(req.url, await res.json());
        } catch (_) {}
      },
    },
  };
}

function makeCtx() {
  const pending = [];
  return { pending, waitUntil(p) { pending.push(Promise.resolve(p)); } };
}

test("GET /resources/douban/wish returns parsed items and caches the response", async () => {
  freshCache();
  const calls = installDoubanFetch(() => new Response(WISH_HTML, { status: 200, headers: { "Content-Type": "text/html" } }));
  const ctx = makeCtx();
  const res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&status=wish&pages=2`), {}, ctx);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.uid, "ahbei");
  assert.equal(body.total, 23);
  assert.equal(body.items.length, 3);
  assert.equal(body.pages, 2);
  assert.equal(calls.length, 2, "two pages fetched");
  assert.ok(calls[0].url.includes("/people/ahbei/wish?start=0"));
  assert.ok(calls[1].url.includes("start=15"));
  assert.ok(calls[0].options.headers["User-Agent"].includes("Mozilla"));
  assert.equal(calls[0].options.redirect, "manual");
  await Promise.all(ctx.pending);

  // 第二次命中 Cache API，不再请求豆瓣
  const res2 = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&status=wish&pages=2`), {}, makeCtx());
  assert.equal(res2.status, 200);
  assert.equal((await res2.json()).items.length, 3);
  assert.equal(calls.length, 2, "cached response should not hit Douban again");
});

test("GET /resources/douban/wish maps Douban blocks, login redirects and 404s", async () => {
  freshCache();
  installDoubanFetch(() => new Response("forbidden", { status: 403 }));
  let res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei`), {}, makeCtx());
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, "blocked");

  freshCache();
  installDoubanFetch(() => new Response(null, { status: 302, headers: { Location: "https://accounts.douban.com/passport/login" } }));
  res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei`), {}, makeCtx());
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "not_public");

  freshCache();
  installDoubanFetch(() => new Response("<html><h1>检测到有异常请求</h1> 安全验证 captcha</html>", { status: 200 }));
  res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei`), {}, makeCtx());
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, "blocked");

  freshCache();
  installDoubanFetch(() => new Response("not found", { status: 404 }));
  res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei`), {}, makeCtx());
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "not_found");
});

test("GET /resources/douban/wish retries the first page once after a transient timeout", async () => {
  freshCache();
  let n = 0;
  const calls = installDoubanFetch(() => {
    n += 1;
    if (n === 1) throw new Error("The operation was aborted due to timeout");
    return new Response(WISH_HTML, { status: 200 });
  });
  const res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&pages=1`), {}, makeCtx());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.items.length, 3);
  assert.equal(calls.length, 2);
});

test("GET /resources/douban/wish validates uid and status before fetching", async () => {
  freshCache();
  const calls = installDoubanFetch(() => new Response(WISH_HTML));
  let res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=../evil`), {}, makeCtx());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "bad_uid");
  res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&status=follow`), {}, makeCtx());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "bad_status");
  assert.equal(calls.length, 0);
});

/* ── 完整片单：start 游标分页与前端循环读取 ─────────────────────── */

function wishPageHtml(start, count, total, totalPages) {
  const blocks = Array.from({ length: count }, (_, i) => {
    const id = 100000 + start + i;
    const title = `测试片${start + i + 1}`;
    return `<div class="item comment-item" data-cid="${id}">
    <div class="pic"><a title="${title}" href="https://movie.douban.com/subject/${id}/" class="nbg"><img alt="${title}" src="https://img2.doubanio.com/${id}.jpg"></a></div>
    <div class="info"><ul><li class="title"><a href="https://movie.douban.com/subject/${id}/"><em>${title}</em></a></li>
    <li class="intro">2020-01-01 / 演员</li></ul></div>
  </div>`;
  }).join("");
  return `<!DOCTYPE html><html><body><h1>某人想看的影视(${total})</h1><div class="grid-view">${blocks}</div>
<div class="paginator"><span class="thispage" data-total-page="${totalPages}">1</span></div></body></html>`;
}

test("GET /resources/douban/wish walks the whole list with the start cursor and returns nextStart", async () => {
  freshCache();
  const TOTAL = 40;
  const calls = installDoubanFetch((url) => {
    const start = Number((url.match(/[?&]start=(\d+)/) || [])[1] || 0);
    const count = Math.max(0, Math.min(15, TOTAL - start));
    return new Response(wishPageHtml(start, count, TOTAL, 3), { status: 200 });
  });
  const ctx = makeCtx();
  // 第一段：start=0&pages=2 → 30 条，nextStart=30
  let res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&status=wish&start=0&pages=2`), {}, ctx);
  let body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.start, 0);
  assert.equal(body.items.length, 30);
  assert.equal(body.total, TOTAL);
  assert.equal(body.nextStart, 30);
  assert.equal(body.pages, 2);
  await Promise.all(ctx.pending);

  // 第二段：start=30 → 剩 10 条，nextStart=null（且不会多抓第 4 页）
  res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&status=wish&start=30&pages=2`), {}, makeCtx());
  body = await res.json();
  assert.equal(body.start, 30);
  assert.equal(body.items.length, 10);
  assert.equal(body.nextStart, null);
  assert.equal(calls.length, 3, "second segment fetches only the remaining page");
  assert.ok(calls[2].url.includes("start=30"));
  assert.equal(body.items[0].title, "测试片31");
  assert.equal(body.items[9].title, "测试片40");

  // 不同 start 各自缓存，互不复用
  res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&status=wish&start=0&pages=2`), {}, makeCtx());
  assert.equal((await res.json()).items.length, 30);
  assert.equal(calls.length, 3, "start=0 segment is served from cache");
});

test("GET /resources/douban/wish clamps start to page boundaries and total cap", async () => {
  freshCache();
  const calls = installDoubanFetch(() => new Response(wishPageHtml(15, 15, 40, 3), { status: 200 }));
  const res = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&start=22&pages=1`), {}, makeCtx());
  const body = await res.json();
  assert.equal(body.start, 15);
  assert.ok(calls[0].url.includes("start=15"), "start is snapped down to a 15-item page boundary");
  // 超出上限的 start 回落到 0
  const calls2 = installDoubanFetch(() => new Response(wishPageHtml(0, 15, 40, 3), { status: 200 }));
  const res2 = await worker.fetch(new Request(`${BASE}/resources/douban/wish?uid=ahbei&start=99999&pages=1`), {}, makeCtx());
  assert.equal((await res2.json()).start, 0);
  assert.equal(calls2.length, 1);
});

test("readAllDoubanWish follows nextStart, dedupes and reports progress", async () => {
  const pages = {
    0: { items: [{ doubanId: "1", title: "A", year: 2000 }, { doubanId: "2", title: "B", year: 2001 }], total: 5, nextStart: 2, totalPages: 3 },
    2: { items: [{ doubanId: "2", title: "B", year: 2001 }, { doubanId: "3", title: "C", year: 2002 }], total: 5, nextStart: 4, totalPages: 3 },
    4: { items: [{ doubanId: "4", title: "D", year: 2003 }], total: 5, nextStart: null, totalPages: 3 },
  };
  const seenStarts = [];
  const progress = [];
  const out = await readAllDoubanWish(
    async (start) => {
      seenStarts.push(start);
      return pages[start];
    },
    { onProgress: (p) => progress.push(p) }
  );
  assert.deepEqual(seenStarts, [0, 2, 4]);
  assert.deepEqual(out.items.map((x) => x.title), ["A", "B", "C", "D"]);
  assert.equal(out.total, 5);
  assert.equal(out.truncated, false);
  assert.deepEqual(progress, [
    { done: 2, total: 5 },
    { done: 3, total: 5 },
    { done: 4, total: 5 },
  ]);
});

test("readAllDoubanWish stops at maxItems, keeps partial results on later-page failure and throws on first-page failure", async () => {
  const truncated = await readAllDoubanWish(
    async (start) => ({
      items: [{ doubanId: String(start + 1), title: `T${start + 1}` }, { doubanId: String(start + 2), title: `T${start + 2}` }],
      total: 100,
      nextStart: start + 2,
    }),
    { maxItems: 3 }
  );
  assert.equal(truncated.items.length, 3);
  assert.equal(truncated.truncated, true);

  let round = 0;
  const partial = await readAllDoubanWish(async (start) => {
    round += 1;
    if (round === 1) return { items: [{ doubanId: "1", title: "A" }], total: 10, nextStart: 1 };
    throw new Error("blocked");
  });
  assert.deepEqual(partial.items.map((x) => x.title), ["A"]);

  await assert.rejects(
    () => readAllDoubanWish(async () => { throw new Error("blocked"); }),
    /blocked/
  );
  // nextStart 不前进时结束，避免死循环
  let n = 0;
  const stuck = await readAllDoubanWish(async () => {
    n += 1;
    return { items: [{ doubanId: "1", title: "A" }], total: 10, nextStart: 0 };
  });
  assert.equal(n, 1);
  assert.equal(stuck.items.length, 1);
});
